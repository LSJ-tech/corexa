import {
  ACCIONES_AUDITORIA,
  esquemaAccesoReenviado,
  esquemaCrearUsuario,
  esquemaEditarUsuario,
  esquemaParamId,
  esquemaUsuario,
  esquemaUsuarioCreado,
  type EnvioBienvenida,
  type Rol,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import type { Config } from '../../config/env.js';
import { generarPasswordTemporal, hashearPassword } from '../../lib/password.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';
import { crearEnlaceInvitacion } from '../auth/recuperacion.js';
import { enviarBienvenida } from '../gimnasios/bienvenida.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { aUsuario, SELECCION_USUARIO } from './mapeo.js';

const MENSAJE_EMAIL_REPETIDO = 'Ya existe un usuario con ese correo.';

/**
 * Usuarios del gimnasio: el administrador crea (como administrador, staff o entrenador),
 * lista, edita y desactiva. Cada usuario nuevo recibe un correo con un botón para crear su
 * propia contraseña. Desactivar a alguien revoca sus sesiones al instante. El acceso de
 * soporte del superadmin y la propia cuenta no se editan desde aquí.
 */
export function rutasUsuarios(prisma: ClienteBD, canales: Canales, config: Config) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloAdmin = requierePermiso('usuarios.gestionar');

    /** Correo con el botón para que el usuario cree su contraseña. Nunca lanza. */
    async function enviarAcceso(
      identidad: ReturnType<typeof identidadDe>,
      usuario: { id: string; nombre: string; email: string; rol: Rol },
      envio?: string,
    ): Promise<EnvioBienvenida> {
      try {
        const gimnasio = await enContexto(prisma, contextoDe(identidad), (tx) =>
          tx.gimnasio.findFirst({ select: { nombre: true } }),
        );
        return await enviarBienvenida(canales, config, {
          usuarioId: usuario.id,
          nombre: usuario.nombre,
          email: usuario.email,
          rol: usuario.rol,
          gimnasio: gimnasio?.nombre ?? 'tu gimnasio',
          crearEnlace: () => crearEnlaceInvitacion(prisma, config.APP_URL, usuario.email),
          envio,
        });
      } catch {
        return 'fallido';
      }
    }

    app.get(
      '/',
      {
        preHandler: soloAdmin,
        schema: { response: { 200: z.object({ usuarios: z.array(esquemaUsuario) }) } },
      },
      async (request) => {
        const usuarios = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          tx.usuario.findMany({
            select: SELECCION_USUARIO,
            orderBy: [{ rol: 'asc' }, { nombre: 'asc' }],
          }),
        );
        return { usuarios: usuarios.map(aUsuario) };
      },
    );

    app.post(
      '/',
      {
        preHandler: soloAdmin,
        schema: { body: esquemaCrearUsuario, response: { 201: esquemaUsuarioCreado } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const { rol, ...datos } = request.body;
        const passwordTemporal = generarPasswordTemporal();
        const passwordHash = await hashearPassword(passwordTemporal);
        try {
          const usuario = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const creado = await tx.usuario.create({
              data: {
                ...datos,
                gimnasioId,
                rol,
                passwordHash,
                debeCambiarPassword: true,
              },
              select: SELECCION_USUARIO,
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.USUARIO_CREAR,
              entidad: 'usuario',
              entidadId: creado.id,
              datos: { nombre: creado.nombre, email: creado.email, rol: creado.rol },
            });
            return creado;
          });
          // Después de confirmar: si el correo falla, la cuenta ya existe y la contraseña
          // temporal se muestra igual a quien la creó.
          const correo = await enviarAcceso(identidad, usuario);
          return await reply
            .status(201)
            .send({ usuario: aUsuario(usuario), passwordTemporal, correo });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_EMAIL_REPETIDO);
          throw error;
        }
      },
    );

    app.post(
      '/:id/reenviar-acceso',
      {
        preHandler: soloAdmin,
        schema: { params: esquemaParamId, response: { 200: esquemaAccesoReenviado } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const usuario = await enContexto(prisma, contextoDe(identidad), (tx) =>
          tx.usuario.findUnique({
            where: { id },
            select: SELECCION_USUARIO,
          }),
        );
        if (usuario === null || usuario.soporteDeId !== null) {
          throw noEncontrado('No encontramos ese usuario.');
        }
        if (!usuario.activo) throw conflicto('Ese usuario está desactivado.');
        if (!usuario.debeCambiarPassword) {
          throw conflicto(
            'Ese usuario ya creó su contraseña. Si la olvidó, puede recuperarla al entrar.',
          );
        }
        const correo = await enviarAcceso(identidad, usuario, String(Date.now()));
        return { correo };
      },
    );

    app.patch(
      '/:id',
      {
        preHandler: soloAdmin,
        schema: {
          params: esquemaParamId,
          body: esquemaEditarUsuario,
          response: { 200: z.object({ usuario: esquemaUsuario }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        if (id === identidad.usuarioId && request.body.activo === false) {
          throw conflicto('No puedes desactivar tu propia cuenta.');
        }
        try {
          const usuario = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const actual = await tx.usuario.findUnique({
              where: { id },
              select: SELECCION_USUARIO,
            });
            if (actual === null) throw noEncontrado('No encontramos ese usuario.');
            if (actual.soporteDeId !== null) {
              throw prohibido('El acceso de soporte lo gestiona COREXA.');
            }
            if (id === identidad.usuarioId) {
              throw prohibido('Tu propia cuenta se cambia desde tu perfil.');
            }

            const actualizado = await tx.usuario.update({
              where: { id },
              data: request.body,
              select: SELECCION_USUARIO,
            });
            if (actual.activo && !actualizado.activo) {
              await tx.$queryRaw`SELECT revocar_sesiones_de_usuario(${id}::uuid, 'desactivacion'::motivo_revocacion)`;
            }
            await registrarAuditoria(tx, {
              gimnasioId: identidad.gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.USUARIO_EDITAR,
              entidad: 'usuario',
              entidadId: id,
              datos: cambios(actual, request.body),
            });
            return actualizado;
          });
          return { usuario: aUsuario(usuario) };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_EMAIL_REPETIDO);
          throw error;
        }
      },
    );

    listo();
  };
}
