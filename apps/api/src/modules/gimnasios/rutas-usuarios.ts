import {
  ACCIONES_AUDITORIA,
  esquemaAccesoReenviado,
  esquemaCambiarRol,
  esquemaCrearUsuario,
  esquemaEliminarDatosUsuario,
  esquemaParamId,
  esquemaParamUsuarioDeGimnasio,
  esquemaResultadoEliminarDatosUsuario,
  esquemaUsuario,
  esquemaUsuarioCreado,
  mismoTexto,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import {
  enContexto,
  esViolacionDeUnicidad,
  reintentarBloqueo,
  type ClienteBD,
} from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { aUsuario, exigirCuentaConDatos, SELECCION_USUARIO } from '../usuarios/mapeo.js';
import { altaDeUsuario, enviarAcceso } from '../usuarios/servicio.js';
import { contextoSuperadmin } from './rutas.js';

const MENSAJES_CAMBIO_DE_ROL: Record<string, string> = {
  rol_no_permitido: 'Ese rol no se puede asignar.',
  no_editable: 'El acceso de soporte y el superadmin no cambian de rol.',
  ultimo_admin: 'No se puede quitar el rol de administrador al último administrador activo.',
};

const MENSAJES_ELIMINAR_DATOS: Record<string, string> = {
  no_permitida: 'Esta cuenta no se puede eliminar.',
  ya_eliminada: 'Los datos de esta cuenta ya se eliminaron.',
  activa: 'Desactiva la cuenta antes de eliminar sus datos.',
};

/**
 * Usuarios de un gimnasio desde la página del gimnasio: solo el superadmin. Crear con rol y
 * correo de acceso, reenviar el acceso, asignar el rol a un usuario que ya existe y eliminar
 * sus datos. Cada operación fija el gimnasio de forma explícita y queda auditada con él.
 */
export function rutasUsuariosDeGimnasio(prisma: ClienteBD, canales: Canales, config: Config) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloSuperadmin = requierePermiso('gimnasios.gestionar');

    app.post(
      '/:id/usuarios',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaCrearUsuario,
          response: { 201: esquemaUsuarioCreado },
        },
      },
      async (request, reply) => {
        const { id } = request.params;
        const contexto = contextoSuperadmin(identidadDe(request), id);
        const gimnasio = await enContexto(prisma, contexto, (tx) =>
          tx.gimnasio.findUnique({ where: { id }, select: { activo: true } }),
        );
        if (gimnasio === null) throw noEncontrado('No encontramos ese gimnasio.');
        if (!gimnasio.activo) throw conflicto('Activa el gimnasio antes de crearle usuarios.');
        try {
          const { usuario, passwordTemporal } = await altaDeUsuario(
            prisma,
            contexto,
            id,
            request.body,
          );
          const correo = await enviarAcceso(prisma, canales, config, contexto, id, usuario);
          return await reply
            .status(201)
            .send({ usuario: aUsuario(usuario), passwordTemporal, correo });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un usuario con ese correo.');
          throw error;
        }
      },
    );

    app.post(
      '/:id/usuarios/:usuarioId/reenviar-acceso',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamUsuarioDeGimnasio,
          response: { 200: esquemaAccesoReenviado },
        },
      },
      async (request) => {
        const { id, usuarioId } = request.params;
        const identidad = identidadDe(request);
        const contexto = contextoSuperadmin(identidad, id);
        const usuario = await enContexto(prisma, contexto, async (tx) => {
          // Bloquea la fila: si a la vez la eliminan, se espera y no se anota su correo.
          await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE`;
          const actual = await tx.usuario.findFirst({
            where: { id: usuarioId, gimnasioId: id, soporteDeId: null },
            select: SELECCION_USUARIO,
          });
          if (actual === null) throw noEncontrado('No encontramos ese usuario.');
          if (!actual.activo) throw conflicto('Ese usuario está desactivado.');
          if (!actual.debeCambiarPassword) {
            throw conflicto(
              'Ese usuario ya creó su contraseña. Si la olvidó, puede recuperarla al entrar.',
            );
          }
          await registrarAuditoria(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.USUARIO_REENVIAR_ACCESO,
            entidad: 'usuario',
            entidadId: usuarioId,
            datos: { email: actual.email },
          });
          return actual;
        });
        const correo = await enviarAcceso(
          prisma,
          canales,
          config,
          contexto,
          id,
          usuario,
          String(Date.now()),
        );
        return { correo };
      },
    );

    app.patch(
      '/:id/usuarios/:usuarioId/rol',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamUsuarioDeGimnasio,
          body: esquemaCambiarRol,
          response: { 200: z.object({ usuario: esquemaUsuario }) },
        },
      },
      async (request) => {
        const { id, usuarioId } = request.params;
        const { rol } = request.body;
        const identidad = identidadDe(request);
        const usuario = await enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
          const antes = await tx.usuario.findFirst({
            where: { id: usuarioId, gimnasioId: id },
            select: { id: true, rol: true, email: true },
          });
          if (antes === null) throw noEncontrado('No encontramos ese usuario.');
          exigirCuentaConDatos(antes);
          const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
            SELECT cambiar_rol_usuario(${usuarioId}::uuid, ${rol}::rol_usuario) AS resultado`;
          const resultado = fila?.resultado;
          if (resultado === 'no_existe') throw noEncontrado('No encontramos ese usuario.');
          if (resultado !== undefined && resultado in MENSAJES_CAMBIO_DE_ROL) {
            throw conflicto(MENSAJES_CAMBIO_DE_ROL[resultado] ?? 'No se pudo cambiar el rol.');
          }
          if (resultado === 'cambiado') {
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.USUARIO_CAMBIAR_ROL,
              entidad: 'usuario',
              entidadId: usuarioId,
              datos: { email: antes.email, rol: { antes: antes.rol, despues: rol } },
            });
          } else if (resultado !== 'sin_cambio') {
            throw new Error('Resultado inesperado al cambiar el rol.');
          }
          const despues = await tx.usuario.findUniqueOrThrow({
            where: { id: usuarioId },
            select: SELECCION_USUARIO,
          });
          // Otra vez, con la fila ya bloqueada: pudieron eliminarle los datos a la vez.
          exigirCuentaConDatos(despues);
          return despues;
        });
        return { usuario: aUsuario(usuario) };
      },
    );

    // No se puede deshacer. La base decide qué se puede borrar: ver eliminar_datos_usuario().
    app.post(
      '/:id/usuarios/:usuarioId/eliminar-datos',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamUsuarioDeGimnasio,
          body: esquemaEliminarDatosUsuario,
          response: { 200: esquemaResultadoEliminarDatosUsuario },
        },
      },
      async (request) => {
        const { id, usuarioId } = request.params;
        const identidad = identidadDe(request);
        return reintentarBloqueo(() =>
          enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
            // Se bloquea antes de leer el nombre: si "Editar datos" cambia a la persona a la vez, se
            // espera y se compara con el nuevo. Gimnasio y luego cuenta, como allá: al revés se
            // trabarían.
            await tx.$queryRaw`SELECT 1 FROM gimnasios WHERE id = ${id}::uuid FOR SHARE`;
            await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE`;
            const actual = await tx.usuario.findFirst({
              where: { id: usuarioId, gimnasioId: id },
              select: { nombre: true },
            });
            const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
              SELECT eliminar_datos_usuario(${usuarioId}::uuid) AS resultado`;
            const resultado = fila?.resultado ?? '';
            if (actual === null || resultado === 'no_existe') {
              throw noEncontrado('No encontramos ese usuario.');
            }
            const mensaje = MENSAJES_ELIMINAR_DATOS[resultado];
            if (mensaje !== undefined) throw conflicto(mensaje);
            if (resultado !== 'borrada' && resultado !== 'solo_nombre') {
              throw new Error('Resultado inesperado al eliminar los datos.');
            }
            // Va al final para que una cuenta que no se puede borrar responda su propio error.
            // Si no coincide, la transacción se deshace entera.
            if (!mismoTexto(request.body.nombre, actual.nombre)) {
              throw conflicto('Escribe el nombre tal como aparece.');
            }
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS,
              entidad: 'usuario',
              entidadId: usuarioId,
              datos: {},
            });
            return { resultado };
          }),
        );
      },
    );

    listo();
  };
}
