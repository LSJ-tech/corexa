import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diferenciaEnDias,
  esquemaCongelar,
  esquemaParamId,
  esquemaSocioDetalle,
  fechaADate,
  hoyEnChile,
  sumarDias,
  diaDe,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { detalleExistente } from './detalle.js';

/** La membresía vigente del socio, bloqueada: un pago a la vez no puede cruzarse. */
async function membresiaBloqueada(tx: ClienteTx, socioId: string) {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  await tx.$queryRaw`
    SELECT 1 FROM membresias
    WHERE socio_id = ${socioId}::uuid AND estado <> 'terminada'
    FOR UPDATE`;
  const membresia = await tx.membresia.findFirst({
    where: { socioId, estado: { not: 'terminada' } },
  });
  if (membresia === null) throw conflicto('Este socio no tiene un plan vigente.');
  return membresia;
}

function conContexto<T>(
  prisma: ClienteBD,
  identidad: Identidad,
  tarea: (tx: ClienteTx, quien: { gimnasioId: string; usuarioId: string }) => Promise<T>,
) {
  const { usuarioId, gimnasioId } = identidad;
  if (gimnasioId === null) throw prohibido();
  return enContexto(prisma, contextoDe(identidad), (tx) => tarea(tx, { gimnasioId, usuarioId }));
}

/** Congelar y reactivar (solo admin). Todo queda auditado con fechas y motivo. */
export function rutasCongelamiento(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('planes.gestionar');
    const response = { 200: z.object({ socio: esquemaSocioDetalle }) };

    app.post(
      '/:id/congelar',
      { preHandler: permiso, schema: { params: esquemaParamId, body: esquemaCongelar, response } },
      async (request) =>
        conContexto(prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          const { desde, motivo } = request.body;
          const membresia = await membresiaBloqueada(tx, id);
          const vencimiento = dateAFecha(membresia.vencimiento);
          if (membresia.estado === 'congelada') {
            throw conflicto('Esta membresía ya está congelada.');
          }
          if (diferenciaEnDias(vencimiento, hoyEnChile()) < 0) {
            throw conflicto('Solo se puede congelar a un socio al día o por vencer.');
          }
          if (
            diferenciaEnDias(desde, hoyEnChile()) > 0 ||
            diferenciaEnDias(desde, dateAFecha(membresia.inicio)) < 0
          ) {
            throw errorDeValidacion([
              { campo: 'desde', mensaje: 'Elige una fecha entre el inicio del plan y hoy.' },
            ]);
          }
          await tx.membresia.update({
            where: { id: membresia.id },
            data: {
              estado: 'congelada',
              congeladaDesde: fechaADate(desde),
              motivoCongelamiento: motivo,
            },
          });
          await registrarAuditoria(tx, {
            ...quien,
            accion: ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR,
            entidad: 'membresia',
            entidadId: membresia.id,
            datos: { socioId: id, desde, motivo },
          });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    app.post(
      '/:id/reactivar',
      { preHandler: permiso, schema: { params: esquemaParamId, response } },
      async (request) =>
        conContexto(prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          const membresia = await membresiaBloqueada(tx, id);
          if (membresia.estado !== 'congelada') {
            throw conflicto('Esta membresía no está congelada.');
          }
          // Sin fecha (datos anteriores a este cambio) no hay días que sumar.
          const dias =
            membresia.congeladaDesde === null
              ? 0
              : Math.max(0, diferenciaEnDias(hoyEnChile(), dateAFecha(membresia.congeladaDesde)));
          const antes = dateAFecha(membresia.vencimiento);
          const despues = sumarDias(antes, dias);
          await tx.membresia.update({
            where: { id: membresia.id },
            data: {
              estado: 'activa',
              vencimiento: fechaADate(despues),
              // Si el vencimiento se corrió, el día de pago es el nuevo.
              ...(dias === 0 ? {} : { diaPago: diaDe(despues) }),
              congeladaDesde: null,
              motivoCongelamiento: null,
            },
          });
          await registrarAuditoria(tx, {
            ...quien,
            accion: ACCIONES_AUDITORIA.MEMBRESIA_REACTIVAR,
            entidad: 'membresia',
            entidadId: membresia.id,
            datos: { socioId: id, dias, vencimiento: { antes, despues } },
          });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    listo();
  };
}
