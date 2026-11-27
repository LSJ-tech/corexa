import {
  ACCIONES_AUDITORIA,
  esquemaCrearUsuario,
  esquemaEditarUsuario,
  esquemaParamId,
  esquemaUsuario,
  esquemaUsuarioCreado,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import { generarPasswordTemporal, hashearPassword } from '../../lib/password.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';
import { aUsuario, SELECCION_USUARIO } from './mapeo.js';

const MENSAJE_EMAIL_REPETIDO = 'Ya existe un usuario con ese correo.';

/**
 * Usuarios del gimnasio: el admin crea, lista, edita y desactiva usuarios staff.
 * Desactivar a alguien revoca sus sesiones al instante.
 */
export function rutasUsuarios(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloAdmin = requierePermiso('usuarios.gestionar');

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
        const passwordTemporal = generarPasswordTemporal();
        const passwordHash = await hashearPassword(passwordTemporal);
        try {
          const usuario = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            const creado = await tx.usuario.create({
              data: {
                ...request.body,
                gimnasioId,
                rol: 'staff',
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
          return await reply.status(201).send({ usuario: aUsuario(usuario), passwordTemporal });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_EMAIL_REPETIDO);
          throw error;
        }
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
            if (actual.rol !== 'staff') throw prohibido('Solo puedes editar usuarios staff.');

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
