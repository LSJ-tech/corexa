import {
  ACCIONES_AUDITORIA,
  esquemaCambioEstado,
  esquemaCrearGimnasio,
  esquemaGimnasio,
  esquemaGimnasioCreado,
  esquemaParamId,
  type Gimnasio,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ContextoBD,
} from '../../lib/db/index.js';
import type { Config } from '../../config/env.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { generarPasswordTemporal, hashearPassword } from '../../lib/password.js';
import { identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { aUsuario, SELECCION_USUARIO } from '../usuarios/mapeo.js';
import { enviarBienvenida } from './bienvenida.js';

/**
 * Gestión de gimnasios: solo el superadmin. Cada operación usa el contexto explícito de
 * superadmin (ver migración gestion_sprint_1b) y, cuando actúa sobre un gimnasio, ese
 * gimnasio como contexto. Todo queda auditado con el gimnasio afectado.
 */
function contextoSuperadmin(identidad: Identidad, gimnasioId: string | null): ContextoBD {
  return { usuarioId: identidad.usuarioId, gimnasioId, superadmin: true };
}

function aGimnasio(fila: {
  id: string;
  nombre: string;
  telefono: string;
  rut: string | null;
  activo: boolean;
  diasAviso: number;
  diasGracia: number;
  creadoEn: Date;
}): Gimnasio {
  return { ...fila, creadoEn: fila.creadoEn.toISOString() };
}

export function rutasGimnasios(prisma: ClienteBD, canales: Canales, config: Config) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloSuperadmin = requierePermiso('gimnasios.gestionar');

    app.get(
      '/',
      {
        preHandler: soloSuperadmin,
        schema: { response: { 200: z.object({ gimnasios: z.array(esquemaGimnasio) }) } },
      },
      async (request) => {
        const gimnasios = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          (tx) => tx.gimnasio.findMany({ orderBy: { nombre: 'asc' } }),
        );
        return { gimnasios: gimnasios.map(aGimnasio) };
      },
    );

    app.post(
      '/',
      {
        preHandler: soloSuperadmin,
        schema: { body: esquemaCrearGimnasio, response: { 201: esquemaGimnasioCreado } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const datos = request.body;
        const passwordTemporal = generarPasswordTemporal();
        const passwordHash = await hashearPassword(passwordTemporal);
        // El id se reserva antes para poder fijar el gimnasio nuevo como contexto.
        const [reserva] = await prisma.$queryRaw<{ id: string }[]>`SELECT uuidv7()::text AS id`;
        if (!reserva) throw new Error('No se pudo reservar el id del gimnasio.');

        try {
          const creado = await enContexto(
            prisma,
            contextoSuperadmin(identidad, reserva.id),
            async (tx) => {
              const gimnasio = await tx.gimnasio.create({
                data: {
                  id: reserva.id,
                  nombre: datos.nombre,
                  telefono: datos.telefono,
                  rut: datos.rut,
                },
              });
              const admin = await tx.usuario.create({
                data: {
                  gimnasioId: gimnasio.id,
                  rol: 'admin',
                  nombre: datos.admin.nombre,
                  email: datos.admin.email,
                  passwordHash,
                  debeCambiarPassword: true,
                },
                select: SELECCION_USUARIO,
              });
              await registrarAuditoria(tx, {
                gimnasioId: gimnasio.id,
                usuarioId: identidad.usuarioId,
                accion: ACCIONES_AUDITORIA.GIMNASIO_CREAR,
                entidad: 'gimnasio',
                entidadId: gimnasio.id,
                datos: { nombre: gimnasio.nombre, admin: admin.email },
              });
              return { gimnasio: aGimnasio(gimnasio), admin: aUsuario(admin) };
            },
          );
          // Después de confirmar: si el correo falla, el gimnasio ya existe y la contraseña
          // se muestra igual al superadmin.
          const correo = await enviarBienvenida(canales, config, {
            usuarioId: creado.admin.id,
            nombre: creado.admin.nombre,
            email: creado.admin.email,
            gimnasio: creado.gimnasio.nombre,
            passwordTemporal,
          });
          return await reply.status(201).send({ ...creado, passwordTemporal, correo });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un usuario con ese correo.');
          throw error;
        }
      },
    );

    app.patch(
      '/:id/estado',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaCambioEstado,
          response: { 200: z.object({ gimnasio: esquemaGimnasio }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const gimnasio = await enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
          const actual = await tx.gimnasio.findUnique({ where: { id } });
          if (actual === null) throw noEncontrado('No encontramos ese gimnasio.');
          const actualizado = await tx.gimnasio.update({
            where: { id },
            data: { activo: request.body.activo },
          });
          if (!request.body.activo) {
            await tx.$queryRaw`SELECT revocar_sesiones_del_gimnasio('desactivacion'::motivo_revocacion)`;
          }
          await registrarAuditoria(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.GIMNASIO_CAMBIAR_ESTADO,
            entidad: 'gimnasio',
            entidadId: id,
            datos: { activo: { antes: actual.activo, despues: actualizado.activo } },
          });
          return actualizado;
        });
        return { gimnasio: aGimnasio(gimnasio) };
      },
    );

    app.delete(
      '/:id',
      { preHandler: soloSuperadmin, schema: { params: esquemaParamId } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        await enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
          const actual = await tx.gimnasio.findUnique({ where: { id } });
          const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
            SELECT eliminar_gimnasio_vacio() AS resultado`;
          if (actual === null || fila?.resultado === 'no_existe') {
            throw noEncontrado('No encontramos ese gimnasio.');
          }
          if (fila?.resultado !== 'eliminado') {
            throw conflicto(
              'Este gimnasio tiene socios, así que no se puede eliminar. Puedes desactivarlo.',
            );
          }
          await registrarAuditoria(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.GIMNASIO_ELIMINAR,
            entidad: 'gimnasio',
            entidadId: id,
            datos: { nombre: actual.nombre },
          });
        });
        return reply.status(204).send();
      },
    );

    listo();
  };
}
