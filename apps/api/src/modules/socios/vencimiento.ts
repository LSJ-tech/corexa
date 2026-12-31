import {
  dateAFecha,
  esquemaAjustarVencimiento,
  esquemaHistorialVencimientos,
  esquemaIngresosDelTramo,
  esquemaParamId,
  esquemaSocioDetalle,
  esquemaTramoDeIngresos,
  hoyEnChile,
  type AjusteDeVencimiento,
  type TipoAjusteVencimiento,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { pendientesDeVencimiento } from '../solicitudes/servicio.js';
import { ajustarVencimiento, ingresosDelTramo } from './ajustes-vencimiento.js';
import { conContexto } from './congelar.js';
import { detalleExistente } from './detalle.js';

/** Los cambios que muestra la ficha. */
const MAXIMO_HISTORIAL = 20;

async function exigirSocio(tx: ClienteTx, socioId: string): Promise<void> {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
}

/** Los vencimientos movidos sin un pago, en todas sus membresías, del más nuevo al más antiguo. */
async function historialDeVencimientos(
  tx: ClienteTx,
  socioId: string,
): Promise<AjusteDeVencimiento[]> {
  await exigirSocio(tx, socioId);
  const persona = { select: { nombre: true } } as const;
  const filas = await tx.ajusteVencimiento.findMany({
    where: { membresia: { socioId } },
    include: { solicitadoPor: persona, registradoPor: persona },
    orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
    take: MAXIMO_HISTORIAL,
  });
  return filas.map((fila) => ({
    id: fila.id,
    // La base solo admite estos tipos (CHECK).
    tipo: fila.tipo as TipoAjusteVencimiento,
    creadoEn: fila.creadoEn.toISOString(),
    vencimientoAnterior: dateAFecha(fila.vencimientoAnterior),
    vencimientoNuevo: dateAFecha(fila.vencimientoNuevo),
    desde: fila.desde === null ? null : dateAFecha(fila.desde),
    hasta: fila.hasta === null ? null : dateAFecha(fila.hasta),
    ingresos: fila.ingresos,
    motivo: fila.motivo,
    solicitadoPor: fila.solicitadoPor?.nombre ?? null,
    registradoPor: fila.registradoPor.nombre,
  }));
}

/** Mover un vencimiento sin un pago (solo admin) y ver lo que se ha movido. */
export function rutasVencimiento(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permisoDeVer = requierePermiso('socios.gestionar');

    app.put(
      '/:id/vencimiento',
      {
        preHandler: requierePermiso('membresias.ajustar_vencimiento'),
        schema: {
          params: esquemaParamId,
          body: esquemaAjustarVencimiento,
          response: { 200: z.object({ socio: esquemaSocioDetalle }) },
        },
      },
      async (request) =>
        conContexto(app, prisma, identidadDe(request), async (tx, quien) => {
          const { id } = request.params;
          await ajustarVencimiento(tx, {
            ...quien,
            ...request.body,
            socioId: id,
            hoy: hoyEnChile(),
          });
          return { socio: await detalleExistente(tx, id) };
        }),
    );

    app.get(
      '/:id/vencimientos',
      {
        preHandler: permisoDeVer,
        schema: { params: esquemaParamId, response: { 200: esquemaHistorialVencimientos } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), async (tx) => {
          const { id } = request.params;
          // El historial primero: responde 404 si el socio no está.
          const ajustes = await historialDeVencimientos(tx, id);
          return { ajustes, pendientes: await pendientesDeVencimiento(tx, id, new Date()) };
        }),
    );

    app.get(
      '/:id/vencimientos/ingresos',
      {
        preHandler: permisoDeVer,
        schema: {
          params: esquemaParamId,
          querystring: esquemaTramoDeIngresos,
          response: { 200: esquemaIngresosDelTramo },
        },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), async (tx) => {
          const { id } = request.params;
          await exigirSocio(tx, id);
          return { ingresos: await ingresosDelTramo(tx, { socioId: id, ...request.query }) };
        }),
    );

    listo();
  };
}
