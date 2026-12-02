import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  esquemaCrearPlanComercial,
  esquemaDatosSuscripcion,
  esquemaDetalleGimnasioPlataforma,
  esquemaEditarPlanComercial,
  esquemaMotivo,
  esquemaPagoSuscripcion,
  esquemaParamId,
  esquemaPesos,
  esquemaPlanComercial,
  esquemaRegistrarPagoSuscripcion,
  esquemaResumenPlataforma,
  esquemaSinCuerpo,
  esquemaSuscripcion,
  extenderSuscripcion,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type PlanComercial,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { aGimnasio, contextoSuperadmin } from '../gimnasios/rutas.js';
import {
  aPagoSuscripcion,
  aSuscripcion,
  calcularTotales,
  construirFila,
  INCLUIR_SUSCRIPCION,
  ordenarFilas,
  USO_VACIO,
  usoDeLosGimnasios,
} from './mapeo.js';

/**
 * La parte comercial de la plataforma: planes, suscripciones de los gimnasios y los pagos
 * que le transfieren. Solo el superadmin. Cada operación usa su contexto explícito (con el
 * gimnasio fijado cuando actúa sobre uno) y queda auditada. No toca datos de los socios:
 * lo único que ve del uso de un gimnasio son cantidades.
 */

const paramsPago = z.strictObject({ id: z.uuid(), pagoId: z.uuid() });
const respuestaSuscripcion = z.object({ suscripcion: esquemaSuscripcion });
const respuestaPago = z.object({
  pago: esquemaPagoSuscripcion,
  suscripcion: esquemaSuscripcion,
});

const gimnasioNoEncontrado = () => noEncontrado('No encontramos ese gimnasio.');
const sinSuscripcion = () => noEncontrado('Este gimnasio todavía no tiene una suscripción.');

function aPlan(fila: {
  id: string;
  nombre: string;
  precioMensual: number;
  topeSocios: number | null;
  activo: boolean;
  _count: { suscripciones: number };
}): PlanComercial {
  const { _count, ...resto } = fila;
  return { ...resto, gimnasios: _count.suscripciones };
}

function leerSuscripcion(tx: ClienteTx, gimnasioId: string) {
  return tx.suscripcion.findUnique({ where: { gimnasioId }, include: INCLUIR_SUSCRIPCION });
}

/** Bloquea la suscripción: dos pagos o cambios a la vez no pueden pisarse. */
async function bloquear(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM suscripciones WHERE gimnasio_id = ${gimnasioId}::uuid FOR UPDATE`;
}

async function exigirSuscripcion(tx: ClienteTx, gimnasioId: string) {
  await bloquear(tx, gimnasioId);
  const suscripcion = await leerSuscripcion(tx, gimnasioId);
  if (suscripcion === null) throw sinSuscripcion();
  return suscripcion;
}

/** Cierra el acceso del gimnasio y sus sesiones: es lo que hace efectiva una suspensión. */
async function cerrarAcceso(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.gimnasio.update({ where: { id: gimnasioId }, data: { activo: false } });
  await tx.$queryRaw`SELECT revocar_sesiones_del_gimnasio('desactivacion'::motivo_revocacion)`;
}

export function rutasPlataforma(prisma: ClienteBD) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloSuperadmin = requierePermiso('plataforma.gestionar');

    // --- Planes comerciales ---------------------------------------------------------

    app.get(
      '/planes',
      {
        preHandler: soloSuperadmin,
        schema: { response: { 200: z.object({ planes: z.array(esquemaPlanComercial) }) } },
      },
      async (request) => {
        const planes = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          (tx) =>
            tx.planComercial.findMany({
              orderBy: [{ activo: 'desc' }, { precioMensual: 'asc' }],
              include: { _count: { select: { suscripciones: true } } },
            }),
        );
        return { planes: planes.map(aPlan) };
      },
    );

    app.post(
      '/planes',
      {
        preHandler: soloSuperadmin,
        schema: {
          body: esquemaCrearPlanComercial,
          response: { 201: z.object({ plan: esquemaPlanComercial }) },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        try {
          const plan = await enContexto(prisma, contextoSuperadmin(identidad, null), async (tx) => {
            const creado = await tx.planComercial.create({
              data: request.body,
              include: { _count: { select: { suscripciones: true } } },
            });
            await registrarAuditoria(tx, {
              gimnasioId: null,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_CREAR,
              entidad: 'plan_comercial',
              entidadId: creado.id,
              datos: {
                nombre: creado.nombre,
                precioMensual: creado.precioMensual,
                topeSocios: creado.topeSocios,
              },
            });
            return creado;
          });
          return await reply.status(201).send({ plan: aPlan(plan) });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un plan con ese nombre.');
          throw error;
        }
      },
    );

    app.patch(
      '/planes/:id',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaEditarPlanComercial,
          response: { 200: z.object({ plan: esquemaPlanComercial }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        try {
          const plan = await enContexto(prisma, contextoSuperadmin(identidad, null), async (tx) => {
            const antes = await tx.planComercial.findUnique({ where: { id } });
            if (antes === null) throw noEncontrado('No encontramos ese plan.');
            const editado = await tx.planComercial.update({
              where: { id },
              data: request.body,
              include: { _count: { select: { suscripciones: true } } },
            });
            await registrarAuditoria(tx, {
              gimnasioId: null,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR,
              entidad: 'plan_comercial',
              entidadId: id,
              datos: {
                nombre: { antes: antes.nombre, despues: editado.nombre },
                precioMensual: { antes: antes.precioMensual, despues: editado.precioMensual },
                topeSocios: { antes: antes.topeSocios, despues: editado.topeSocios },
                activo: { antes: antes.activo, despues: editado.activo },
              },
            });
            return editado;
          });
          return { plan: aPlan(plan) };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto('Ya existe un plan con ese nombre.');
          throw error;
        }
      },
    );

    // --- Panel: todos los gimnasios -------------------------------------------------

    app.get(
      '/resumen',
      { preHandler: soloSuperadmin, schema: { response: { 200: esquemaResumenPlataforma } } },
      async (request) => {
        const hoy = hoyEnChile();
        const datos = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          async (tx) => ({
            gimnasios: await tx.gimnasio.findMany({ orderBy: { nombre: 'asc' } }),
            suscripciones: await tx.suscripcion.findMany({ include: INCLUIR_SUSCRIPCION }),
            planes: await tx.planComercial.findMany({
              orderBy: [{ activo: 'desc' }, { precioMensual: 'asc' }],
              include: { _count: { select: { suscripciones: true } } },
            }),
            uso: await usoDeLosGimnasios(tx),
          }),
        );
        const porGimnasio = new Map(datos.suscripciones.map((s) => [s.gimnasioId, s] as const));
        const filas = ordenarFilas(
          datos.gimnasios.map((gimnasio) =>
            construirFila(
              aGimnasio(gimnasio),
              porGimnasio.get(gimnasio.id) ?? null,
              datos.uso.get(gimnasio.id) ?? USO_VACIO,
              hoy,
            ),
          ),
        );
        return {
          hoy,
          totales: calcularTotales(filas, hoy),
          planes: datos.planes.map(aPlan),
          filas,
        };
      },
    );

    // --- Un gimnasio ----------------------------------------------------------------

    app.get(
      '/gimnasios/:id',
      {
        preHandler: soloSuperadmin,
        schema: { params: esquemaParamId, response: { 200: esquemaDetalleGimnasioPlataforma } },
      },
      async (request) => {
        const { id } = request.params;
        const hoy = hoyEnChile();
        const datos = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), id),
          async (tx) => {
            const gimnasio = await tx.gimnasio.findUnique({ where: { id } });
            if (gimnasio === null) throw gimnasioNoEncontrado();
            return {
              gimnasio,
              suscripcion: await leerSuscripcion(tx, id),
              uso: await usoDeLosGimnasios(tx),
              admin: await tx.usuario.findFirst({
                where: { gimnasioId: id, rol: 'admin', soporteDeId: null },
                orderBy: { id: 'asc' },
                select: { nombre: true, email: true, ultimoLogin: true },
              }),
              pagos: await tx.pagoSuscripcion.findMany({
                where: { gimnasioId: id },
                orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
              }),
              referidos: await tx.suscripcion.findMany({
                where: { referidoPorId: id },
                select: { gimnasio: { select: { id: true, nombre: true } } },
              }),
            };
          },
        );
        return {
          fila: construirFila(
            aGimnasio(datos.gimnasio),
            datos.suscripcion,
            datos.uso.get(id) ?? USO_VACIO,
            hoy,
          ),
          administrador: {
            nombre: datos.admin?.nombre ?? '',
            email: datos.admin?.email ?? '',
            ultimoLogin: datos.admin?.ultimoLogin?.toISOString() ?? null,
          },
          pagos: datos.pagos.map(aPagoSuscripcion),
          referidos: datos.referidos.map((r) => r.gimnasio),
        };
      },
    );

    // --- Suscripción de un gimnasio -------------------------------------------------

    app.put(
      '/gimnasios/:id/suscripcion',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaDatosSuscripcion,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const datos = request.body;
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            if ((await tx.gimnasio.findUnique({ where: { id } })) === null) {
              throw gimnasioNoEncontrado();
            }
            await bloquear(tx, id);
            const actual = await leerSuscripcion(tx, id);
            const plan = await tx.planComercial.findUnique({ where: { id: datos.planId } });
            if (plan === null) throw noEncontrado('No encontramos ese plan.');
            if (!plan.activo && actual?.planId !== plan.id) {
              throw errorDeValidacion([{ campo: 'planId', mensaje: 'Ese plan está desactivado.' }]);
            }
            const precio = datos.precioMensual ?? plan.precioMensual;
            const conDescuento = precio !== plan.precioMensual;
            if (conDescuento && datos.motivoPrecio === null) {
              throw errorDeValidacion([
                {
                  campo: 'motivoPrecio',
                  mensaje: 'Indica por qué este gimnasio paga un precio distinto al del plan.',
                },
              ]);
            }
            if (datos.referidoPorId !== null) {
              if (datos.referidoPorId === id) {
                throw errorDeValidacion([
                  {
                    campo: 'referidoPorId',
                    mensaje: 'Un gimnasio no puede recomendarse a sí mismo.',
                  },
                ]);
              }
              if ((await tx.gimnasio.findUnique({ where: { id: datos.referidoPorId } })) === null) {
                throw errorDeValidacion([
                  { campo: 'referidoPorId', mensaje: 'No encontramos ese gimnasio.' },
                ]);
              }
            }
            if (actual?.canceladaEn) {
              throw conflicto('La suscripción está cancelada. Reactívala antes de cambiarla.');
            }
            const campos = {
              planId: plan.id,
              precioMensual: precio,
              motivoPrecio: conDescuento ? datos.motivoPrecio : null,
              pruebaHasta: datos.pruebaHasta === null ? null : fechaADate(datos.pruebaHasta),
              referidoPorId: datos.referidoPorId,
              notas: datos.notas,
            };
            if (actual === null) {
              await tx.suscripcion.create({ data: { gimnasioId: id, ...campos } });
            } else {
              await tx.suscripcion.update({ where: { gimnasioId: id }, data: campos });
            }
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_EDITAR,
              entidad: 'suscripcion',
              entidadId: id,
              datos: {
                plan: { antes: actual?.plan.nombre ?? null, despues: plan.nombre },
                precioMensual: { antes: actual?.precioMensual ?? null, despues: precio },
                pruebaHasta: {
                  antes: fechaOpcional(actual?.pruebaHasta ?? null),
                  despues: datos.pruebaHasta,
                },
                referidoPorId: {
                  antes: actual?.referidoPorId ?? null,
                  despues: datos.referidoPorId,
                },
              },
            });
            return leerSuscripcion(tx, id);
          },
        );
        if (suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(suscripcion, hoyEnChile()) };
      },
    );

    app.post(
      '/gimnasios/:id/suscripcion/pagos',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaRegistrarPagoSuscripcion,
          response: { 200: respuestaPago, 201: respuestaPago },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const datos = request.body;
        const hoy = hoyEnChile();
        if (datos.fechaPago > hoy) {
          throw errorDeValidacion([
            { campo: 'fechaPago', mensaje: 'La fecha del pago no puede ser futura.' },
          ]);
        }
        const resultado = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const suscripcion = await exigirSuscripcion(tx, id);
            if (suscripcion.canceladaEn !== null) {
              throw conflicto(
                'La suscripción está cancelada. Reactívala antes de registrar pagos.',
              );
            }
            if (datos.claveEnvio !== undefined) {
              const repetido = await tx.pagoSuscripcion.findUnique({
                where: { gimnasioId_claveEnvio: { gimnasioId: id, claveEnvio: datos.claveEnvio } },
              });
              if (repetido !== null) return { pago: repetido, suscripcion, repetido: true };
            }
            const monto = datos.monto ?? datos.meses * suscripcion.precioMensual;
            if (!esquemaPesos.safeParse(monto).success) {
              throw errorDeValidacion([
                { campo: 'monto', mensaje: 'El monto es demasiado grande.' },
              ]);
            }
            const extension = extenderSuscripcion({
              vigenteHasta: fechaOpcional(suscripcion.vigenteHasta),
              pruebaHasta: fechaOpcional(suscripcion.pruebaHasta),
              diaCobro: suscripcion.diaCobro,
              fechaPago: datos.fechaPago,
              meses: datos.meses,
            });
            const pago = await tx.pagoSuscripcion.create({
              data: {
                gimnasioId: id,
                monto,
                meses: datos.meses,
                fechaPago: fechaADate(datos.fechaPago),
                referencia: datos.referencia,
                documento: datos.documento,
                vencimientoAnterior: suscripcion.vigenteHasta,
                diaCobroAnterior: suscripcion.diaCobro,
                vigenteHasta: fechaADate(extension.vigenteHasta),
                registradoPorId: identidad.usuarioId,
                claveEnvio: datos.claveEnvio ?? null,
              },
            });
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: {
                vigenteHasta: fechaADate(extension.vigenteHasta),
                diaCobro: extension.diaCobro,
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_REGISTRAR,
              entidad: 'pago_suscripcion',
              entidadId: pago.id,
              datos: {
                monto,
                meses: datos.meses,
                fechaPago: datos.fechaPago,
                vigenteHasta: extension.vigenteHasta,
                vencimientoAnterior: extension.vencimientoAnterior,
              },
            });
            return { pago, suscripcion: await leerSuscripcion(tx, id), repetido: false };
          },
        );
        if (resultado.suscripcion === null) throw sinSuscripcion();
        return reply.status(resultado.repetido ? 200 : 201).send({
          pago: aPagoSuscripcion(resultado.pago),
          suscripcion: aSuscripcion(resultado.suscripcion, hoy),
        });
      },
    );

    app.post(
      '/gimnasios/:id/suscripcion/pagos/:pagoId/anular',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: paramsPago,
          body: esquemaMotivo,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id, pagoId } = request.params;
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const actual = await exigirSuscripcion(tx, id);
            const pago = await tx.pagoSuscripcion.findFirst({
              where: { id: pagoId, gimnasioId: id },
            });
            if (pago === null) throw noEncontrado('No encontramos ese pago.');
            if (pago.anulado) throw conflicto('Ese pago ya está anulado.');
            const ultimo = await tx.pagoSuscripcion.findFirst({
              where: { gimnasioId: id, anulado: false },
              orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
            });
            if (ultimo?.id !== pago.id) {
              throw conflicto(
                'Solo se puede anular el último pago. Anula primero los posteriores.',
              );
            }
            if (actual.vigenteHasta?.getTime() !== pago.vigenteHasta.getTime()) {
              throw conflicto(
                'La suscripción cambió después de este pago, así que no se puede anular de forma segura.',
              );
            }
            await tx.pagoSuscripcion.update({
              where: { id: pago.id },
              data: {
                anulado: true,
                motivoAnulacion: request.body.motivo,
                anuladoPorId: identidad.usuarioId,
                anuladoEn: new Date(),
              },
            });
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: { vigenteHasta: pago.vencimientoAnterior, diaCobro: pago.diaCobroAnterior },
            });
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_ANULAR,
              entidad: 'pago_suscripcion',
              entidadId: pago.id,
              datos: {
                motivo: request.body.motivo,
                monto: pago.monto,
                vigenteHasta: {
                  antes: dateAFecha(pago.vigenteHasta),
                  despues: fechaOpcional(pago.vencimientoAnterior),
                },
              },
            });
            return leerSuscripcion(tx, id);
          },
        );
        if (suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(suscripcion, hoyEnChile()) };
      },
    );

    // --- Suspender, cancelar y reactivar --------------------------------------------

    app.post(
      '/gimnasios/:id/suscripcion/suspender',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaMotivo,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const actual = await exigirSuscripcion(tx, id);
            if (actual.canceladaEn !== null) throw conflicto('La suscripción está cancelada.');
            if (actual.suspendidaEn !== null) throw conflicto('La suscripción ya está suspendida.');
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: { suspendidaEn: new Date(), motivoSuspension: request.body.motivo },
            });
            await cerrarAcceso(tx, id);
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_SUSPENDER,
              entidad: 'suscripcion',
              entidadId: id,
              datos: { motivo: request.body.motivo },
            });
            return leerSuscripcion(tx, id);
          },
        );
        if (suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(suscripcion, hoyEnChile()) };
      },
    );

    app.post(
      '/gimnasios/:id/suscripcion/cancelar',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaMotivo,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const actual = await exigirSuscripcion(tx, id);
            if (actual.canceladaEn !== null) throw conflicto('La suscripción ya está cancelada.');
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: { canceladaEn: new Date(), motivoCancelacion: request.body.motivo },
            });
            await cerrarAcceso(tx, id);
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_CANCELAR,
              entidad: 'suscripcion',
              entidadId: id,
              datos: { motivo: request.body.motivo },
            });
            return leerSuscripcion(tx, id);
          },
        );
        if (suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(suscripcion, hoyEnChile()) };
      },
    );

    app.post(
      '/gimnasios/:id/suscripcion/reactivar',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: esquemaParamId,
          body: esquemaSinCuerpo,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const actual = await exigirSuscripcion(tx, id);
            if (actual.suspendidaEn === null && actual.canceladaEn === null) {
              throw conflicto('La suscripción no está suspendida ni cancelada.');
            }
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: {
                suspendidaEn: null,
                motivoSuspension: null,
                canceladaEn: null,
                motivoCancelacion: null,
              },
            });
            await tx.gimnasio.update({ where: { id }, data: { activo: true } });
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SUSCRIPCION_REACTIVAR,
              entidad: 'suscripcion',
              entidadId: id,
              datos: {
                estabaSuspendida: actual.suspendidaEn !== null,
                estabaCancelada: actual.canceladaEn !== null,
              },
            });
            return leerSuscripcion(tx, id);
          },
        );
        if (suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(suscripcion, hoyEnChile()) };
      },
    );

    listo();
  };
}
