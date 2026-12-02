import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  esquemaAjustesPlataforma,
  esquemaCrearPlanComercial,
  esquemaDatosSuscripcion,
  esquemaDetalleGimnasioPlataforma,
  esquemaEditarAjustes,
  esquemaEditarPlanComercial,
  esquemaMotivo,
  esquemaPagoSuscripcion,
  esquemaParamId,
  esquemaPlanComercial,
  esquemaRegistrarPagoSuscripcion,
  esquemaResumenPlataforma,
  esquemaSinCuerpo,
  esquemaSuscripcion,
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
  bloquear,
  exigirSuscripcion,
  gimnasioNoEncontrado,
  leerSuscripcion,
  sinSuscripcion,
} from './comun.js';
import { registrarPagoSuscripcion } from './pagos.js';
import {
  aAvisoPendiente,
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
const paramsAviso = z.strictObject({ id: z.uuid(), avisoId: z.uuid() });
const CLAVE_DATOS_TRANSFERENCIA = 'datos_transferencia';
const respuestaSuscripcion = z.object({ suscripcion: esquemaSuscripcion });
const respuestaPago = z.object({
  pago: esquemaPagoSuscripcion,
  suscripcion: esquemaSuscripcion,
});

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

/** Cierra el acceso del gimnasio y sus sesiones: es lo que hace efectiva una suspensión. */
async function cerrarAcceso(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.gimnasio.update({ where: { id: gimnasioId }, data: { activo: false } });
  await tx.$queryRaw`SELECT revocar_sesiones_del_gimnasio('desactivacion'::motivo_revocacion)`;
}

type FilaAviso = Parameters<typeof aAvisoPendiente>[0];
const aAvisoPendienteOpcional = (fila: FilaAviso | undefined) =>
  fila === undefined ? null : aAvisoPendiente(fila);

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
            avisos: await tx.avisoPagoSuscripcion.findMany({ where: { estado: 'pendiente' } }),
          }),
        );
        const avisoDe = new Map(datos.avisos.map((a) => [a.gimnasioId, a] as const));
        const porGimnasio = new Map(datos.suscripciones.map((s) => [s.gimnasioId, s] as const));
        const filas = ordenarFilas(
          datos.gimnasios.map((gimnasio) =>
            construirFila(
              aGimnasio(gimnasio),
              porGimnasio.get(gimnasio.id) ?? null,
              datos.uso.get(gimnasio.id) ?? USO_VACIO,
              hoy,
              aAvisoPendienteOpcional(avisoDe.get(gimnasio.id)),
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
              aviso: await tx.avisoPagoSuscripcion.findFirst({
                where: { gimnasioId: id, estado: 'pendiente' },
              }),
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
            aAvisoPendienteOpcional(datos.aviso ?? undefined),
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
        const resultado = await enContexto(prisma, contextoSuperadmin(identidad, id), (tx) =>
          registrarPagoSuscripcion(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            datos: request.body,
          }),
        );
        if (resultado.suscripcion === null) throw sinSuscripcion();
        return reply.status(resultado.repetido ? 200 : 201).send({
          pago: aPagoSuscripcion(resultado.pago),
          suscripcion: aSuscripcion(resultado.suscripcion, hoyEnChile()),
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

    // --- Aviso "ya transferí" de un gimnasio ------------------------------------------

    app.post(
      '/gimnasios/:id/suscripcion/avisos/:avisoId/confirmar',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: paramsAviso,
          body: esquemaRegistrarPagoSuscripcion,
          response: { 200: respuestaPago, 201: respuestaPago },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id, avisoId } = request.params;
        const resultado = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            // Bloquea antes de leer: dos confirmaciones a la vez no pueden registrar dos pagos.
            await bloquear(tx, id);
            const aviso = await tx.avisoPagoSuscripcion.findFirst({
              where: { id: avisoId, gimnasioId: id },
            });
            if (aviso === null) throw noEncontrado('No encontramos ese aviso.');
            if (aviso.estado !== 'pendiente') throw conflicto('Ese aviso ya fue resuelto.');
            const registrado = await registrarPagoSuscripcion(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              datos: request.body,
              origen: `aviso:${avisoId}`,
            });
            await tx.avisoPagoSuscripcion.update({
              where: { id: avisoId },
              data: {
                estado: 'confirmado',
                resueltoPorId: identidad.usuarioId,
                resueltoEn: new Date(),
                pagoId: registrado.pago.id,
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.AVISO_PAGO_CONFIRMAR,
              entidad: 'aviso_pago_suscripcion',
              entidadId: avisoId,
              datos: { pagoId: registrado.pago.id, montoAvisado: aviso.monto },
            });
            return registrado;
          },
        );
        if (resultado.suscripcion === null) throw sinSuscripcion();
        return reply.status(resultado.repetido ? 200 : 201).send({
          pago: aPagoSuscripcion(resultado.pago),
          suscripcion: aSuscripcion(resultado.suscripcion, hoyEnChile()),
        });
      },
    );

    app.post(
      '/gimnasios/:id/suscripcion/avisos/:avisoId/rechazar',
      { preHandler: soloSuperadmin, schema: { params: paramsAviso, body: esquemaMotivo } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id, avisoId } = request.params;
        await enContexto(prisma, contextoSuperadmin(identidad, id), async (tx) => {
          await bloquear(tx, id);
          const aviso = await tx.avisoPagoSuscripcion.findFirst({
            where: { id: avisoId, gimnasioId: id },
          });
          if (aviso === null) throw noEncontrado('No encontramos ese aviso.');
          if (aviso.estado !== 'pendiente') throw conflicto('Ese aviso ya fue resuelto.');
          await tx.avisoPagoSuscripcion.update({
            where: { id: avisoId },
            data: {
              estado: 'rechazado',
              resueltoPorId: identidad.usuarioId,
              resueltoEn: new Date(),
              motivoRechazo: request.body.motivo,
            },
          });
          await registrarAuditoria(tx, {
            gimnasioId: id,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.AVISO_PAGO_RECHAZAR,
            entidad: 'aviso_pago_suscripcion',
            entidadId: avisoId,
            datos: { motivo: request.body.motivo, monto: aviso.monto },
          });
        });
        return reply.status(204).send();
      },
    );

    // --- Datos para transferir --------------------------------------------------------

    app.get(
      '/ajustes',
      { preHandler: soloSuperadmin, schema: { response: { 200: esquemaAjustesPlataforma } } },
      async (request) => {
        const ajuste = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          (tx) => tx.ajustePlataforma.findUnique({ where: { clave: CLAVE_DATOS_TRANSFERENCIA } }),
        );
        return { datosTransferencia: ajuste?.valor ?? null };
      },
    );

    app.put(
      '/ajustes',
      {
        preHandler: soloSuperadmin,
        schema: { body: esquemaEditarAjustes, response: { 200: esquemaAjustesPlataforma } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const valor = request.body.datosTransferencia;
        await enContexto(prisma, contextoSuperadmin(identidad, null), async (tx) => {
          await tx.ajustePlataforma.upsert({
            where: { clave: CLAVE_DATOS_TRANSFERENCIA },
            create: {
              clave: CLAVE_DATOS_TRANSFERENCIA,
              valor,
              actualizadoPorId: identidad.usuarioId,
            },
            update: { valor, actualizadoEn: new Date(), actualizadoPorId: identidad.usuarioId },
          });
          // Sin el texto: son los datos bancarios; la auditoría solo deja constancia del cambio.
          await registrarAuditoria(tx, {
            gimnasioId: null,
            usuarioId: identidad.usuarioId,
            accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR,
            entidad: 'ajuste_plataforma',
            entidadId: null,
            datos: { clave: CLAVE_DATOS_TRANSFERENCIA, largo: valor.length },
          });
        });
        return { datosTransferencia: valor };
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
