import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CLAVE_DATOS_PROVEEDOR,
  CODIGOS_ERROR,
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
  esquemaConfirmarSolicitudPlan,
  esquemaCobrosAutomaticosVivos,
  esquemaRegistrarPagoSuscripcion,
  esquemaResumenPlataforma,
  esquemaSinCuerpo,
  esquemaSuscripcion,
  esFuncionPlan,
  fechaOpcional,
  hoyEnChile,
  type AjustesPlataforma,
  type PlanComercial,
  type ProblemaWhatsapp,
  type TipoAvisoCorexa,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, ErrorApp, noEncontrado } from '../../lib/errores.js';
import { identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { cadaUnoEnSerie, enSerie } from '../../lib/serie.js';
import { registrarAuditoria, type EventoAuditoria } from '../auditoria/registrar.js';
import {
  ajusteDeAvisos,
  ajusteDeCorreo,
  AJUSTES_SIN_FILA,
  avisosDeAjuste,
  CLAVE_AVISOS_VENCIMIENTO,
  CLAVE_CORREO_ALERTAS,
  correoDeAjuste,
  leerAjustesAvisos,
} from '../avisos-corexa/ajustes.js';
import { correosDeMuestra } from '../avisos-corexa/textos.js';
import { aGimnasio, contextoSuperadmin } from '../gimnasios/rutas.js';
import { SIN_CUENTAS_ELIMINADAS } from '../usuarios/mapeo.js';
import { codigoDeEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { aSolicitudPlan } from '../suscripcion/oferta-pro.js';
import {
  bloquear,
  CLAVE_DIA_COBRO,
  diaCobroDeAjuste,
  exigirSuscripcion,
  gimnasioNoEncontrado,
  leerSuscripcion,
  sinSuscripcion,
} from './comun.js';
import {
  cancelarSiPierdeElCobroAutomatico,
  contarCobrosAutomaticosDelPlan,
  contarCobrosAutomaticosVivos,
  tocadasEn,
} from '../cobro-automatico/cancelacion.js';
import { exigirSinCobrosAutomaticosParaCerrar } from '../cobro-automatico/bloqueos.js';
import { guardarSuscripcion } from './guardar-suscripcion.js';
import { registrarPagoSuscripcion } from './pagos.js';
import { confirmarSolicitudPlan, rechazarSolicitudPlan } from './solicitudes-plan.js';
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
const paramsSolicitudPlan = z.strictObject({ id: z.uuid(), solicitudId: z.uuid() });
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
  funciones: string[];
  _count: { suscripciones: number };
}): PlanComercial {
  const { _count, funciones, ...resto } = fila;
  return { ...resto, funciones: funciones.filter(esFuncionPlan), gimnasios: _count.suscripciones };
}

/** Cierra el acceso del gimnasio y sus sesiones: es lo que hace efectiva una suspensión. */
async function cerrarAcceso(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.gimnasio.update({ where: { id: gimnasioId }, data: { activo: false } });
  await tx.$queryRaw`SELECT revocar_sesiones_del_gimnasio('desactivacion'::motivo_revocacion)`;
}

type FilaAviso = Parameters<typeof aAvisoPendiente>[0];
const aAvisoPendienteOpcional = (fila: FilaAviso | undefined) =>
  fila === undefined ? null : aAvisoPendiente(fila);

type FilaSolicitudPlan = Parameters<typeof aSolicitudPlan>[0] & {
  planPedido: Parameters<typeof aSolicitudPlan>[1];
};
const aSolicitudPlanOpcional = (fila: FilaSolicitudPlan | null | undefined) =>
  fila === null || fila === undefined ? null : aSolicitudPlan(fila, fila.planPedido);
/** El último aviso de vencimiento enviado, como lo muestra la ficha. */
function aUltimoAviso(fila: { tipo: string; enviadoEn: Date | null } | null) {
  if (!fila?.enviadoEn) return null;
  // La base solo admite esos tipos.
  return { tipo: fila.tipo as TipoAvisoCorexa, enviadoEn: fila.enviadoEn.toISOString() };
}
/**
 * El WhatsApp como lo ve el superadmin: nunca el número, los identificadores ni la clave, que ni
 * siquiera se leen.
 */
async function leerWhatsapp(tx: ClienteTx, gimnasioId: string) {
  const cuenta = await tx.cuentaWhatsapp.findUnique({
    where: { gimnasioId },
    select: { conectadaEn: true, desconectadaEn: true, encendida: true, problema: true },
  });
  const conectado =
    cuenta !== null && cuenta.conectadaEn !== null && cuenta.desconectadaEn === null;
  return {
    conectado,
    encendido: conectado && cuenta.encendida,
    // La base solo guarda esos códigos.
    problema: conectado ? (cuenta.problema as ProblemaWhatsapp | null) : null,
  };
}
/** Para pedir la solicitud de plan con el nombre y el precio del plan que pidió. */
const INCLUIR_PLAN_PEDIDO = {
  planPedido: { select: { nombre: true, precioMensual: true } },
} as const;

/** El 409 de quitarle `cobro_automatico` a un plan con cobros en curso, con singular y plural. */
function mensajePlanConCobros(cobros: number, gimnasios: number): string {
  const cuantos =
    cobros === 1
      ? 'Hay 1 cobro automático activo'
      : `Hay ${String(cobros)} cobros automáticos activos`;
  const donde =
    gimnasios === 1
      ? 'en 1 gimnasio con este plan'
      : `en ${String(gimnasios)} gimnasios con este plan`;
  const aEsos = gimnasios === 1 ? 'a ese gimnasio' : 'a esos gimnasios';
  return `${cuantos} ${donde}. Cambia de plan ${aEsos} antes de quitarle la función.`;
}

function aAjustes(filas: { clave: string; valor: string }[]): AjustesPlataforma {
  const valorDe = (clave: string) => filas.find((f) => f.clave === clave)?.valor ?? null;
  return {
    datosTransferencia: valorDe(CLAVE_DATOS_TRANSFERENCIA),
    datosProveedor: valorDe(CLAVE_DATOS_PROVEEDOR),
    diaCobro: diaCobroDeAjuste(valorDe(CLAVE_DIA_COBRO)),
    avisosVencimiento: avisosDeAjuste(valorDe(CLAVE_AVISOS_VENCIMIENTO)),
    correoAlertas: correoDeAjuste(valorDe(CLAVE_CORREO_ALERTAS)),
  };
}

/**
 * Lo que la auditoría anota al cambiar un ajuste. El día de cobro y el interruptor no son
 * sensibles: se deja el valor. De los textos (datos bancarios o personales) solo queda
 * constancia del cambio, y del correo para alertas ni su largo.
 */
function datosDeAuditoria(
  clave: string,
  anterior: string | undefined,
  valor: string,
): NonNullable<EventoAuditoria['datos']> {
  switch (clave) {
    case CLAVE_DIA_COBRO:
      return {
        clave,
        diaCobro: { antes: diaCobroDeAjuste(anterior), despues: diaCobroDeAjuste(valor) },
      };
    case CLAVE_AVISOS_VENCIMIENTO:
      return { clave, antes: avisosDeAjuste(anterior), despues: avisosDeAjuste(valor) };
    case CLAVE_CORREO_ALERTAS:
      return { clave, definido: correoDeAjuste(valor) !== null };
    default:
      return { clave, largo: valor.length };
  }
}

export function rutasPlataforma(
  prisma: ClienteBD,
  { canales, config }: { canales: Canales; config: Pick<Config, 'APP_URL'> },
) {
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
                funciones: creado.funciones,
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
            // Un solo cambio a la vez sobre el plan: la cuenta de cobros vivos y la edición no se pisan.
            await tx.$queryRaw`SELECT id FROM planes_comerciales WHERE id = ${id}::uuid FOR UPDATE`;
            const antes = await tx.planComercial.findUnique({ where: { id } });
            if (antes === null) throw noEncontrado('No encontramos ese plan.');
            // Quitar `cobro_automatico` (o el `cobro_en_linea` del que depende) con cobros en curso los
            // dejaría cobrando sin que el plan lo incluya: primero hay que cambiar de plan a esos
            // gimnasios (eso sí los cancela).
            const nuevas = request.body.funciones;
            const pierde =
              antes.funciones.includes('cobro_automatico') &&
              nuevas !== undefined &&
              (!nuevas.includes('cobro_automatico') || !nuevas.includes('cobro_en_linea'));
            if (pierde) {
              const { cobros, gimnasios } = await contarCobrosAutomaticosDelPlan(tx, id);
              if (cobros > 0) throw conflicto(mensajePlanConCobros(cobros, gimnasios));
            }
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
                funciones: { antes: antes.funciones, despues: editado.funciones },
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
            solicitudesPlan: await tx.solicitudPlan.findMany({
              where: { estado: 'pendiente' },
              include: INCLUIR_PLAN_PEDIDO,
            }),
          }),
        );
        const solicitudDe = new Map(datos.solicitudesPlan.map((s) => [s.gimnasioId, s] as const));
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
              aSolicitudPlanOpcional(solicitudDe.get(gimnasio.id)),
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
                where: {
                  gimnasioId: id,
                  rol: 'admin',
                  soporteDeId: null,
                  ...SIN_CUENTAS_ELIMINADAS,
                },
                orderBy: { id: 'asc' },
                select: { nombre: true, email: true, ultimoLogin: true },
              }),
              solicitudPlan: await tx.solicitudPlan.findFirst({
                where: { gimnasioId: id, estado: 'pendiente' },
                include: INCLUIR_PLAN_PEDIDO,
              }),
              pagos: await tx.pagoSuscripcion.findMany({
                where: { gimnasioId: id },
                orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
                include: { planAnterior: { select: { nombre: true, funciones: true } } },
              }),
              referidos: await tx.suscripcion.findMany({
                where: { referidoPorId: id },
                select: { gimnasio: { select: { id: true, nombre: true } } },
              }),
              ultimoAviso: await tx.avisoCorexa.findFirst({
                where: { gimnasioId: id, estado: 'enviado' },
                orderBy: [{ enviadoEn: 'desc' }, { id: 'desc' }],
                select: { tipo: true, enviadoEn: true },
              }),
              whatsapp: await leerWhatsapp(tx, id),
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
            aSolicitudPlanOpcional(datos.solicitudPlan),
          ),
          administrador: {
            nombre: datos.admin?.nombre ?? '',
            email: datos.admin?.email ?? '',
            ultimoLogin: datos.admin?.ultimoLogin?.toISOString() ?? null,
          },
          pagos: datos.pagos.map(aPagoSuscripcion),
          referidos: datos.referidos.map((r) => r.gimnasio),
          ultimoAviso: aUltimoAviso(datos.ultimoAviso),
          whatsapp: datos.whatsapp,
        };
      },
    );

    // Cuántos cobros automáticos se cancelarían si el gimnasio pasa a un plan sin la función.
    app.get(
      '/gimnasios/:id/cobros-automaticos',
      {
        preHandler: soloSuperadmin,
        schema: { params: esquemaParamId, response: { 200: esquemaCobrosAutomaticosVivos } },
      },
      async (request) => {
        const { id } = request.params;
        const vivos = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), id),
          async (tx) => {
            if ((await tx.gimnasio.findUnique({ where: { id } })) === null) {
              throw gimnasioNoEncontrado();
            }
            return contarCobrosAutomaticosVivos(tx);
          },
        );
        return { vivos };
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
        let tocadas: string[] = [];
        const suscripcion = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const guardada = await guardarSuscripcion(tx, {
              gimnasioId: id,
              usuarioId: identidad.usuarioId,
              datos,
            });
            tocadas = tocadasEn(tx);
            return guardada;
          },
        );
        // Bajar de plan puede cancelar cientos: aquí solo las primeras, la tarea termina el resto.
        app.sincronizarSuscripciones(id, tocadas);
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
        let tocadas: string[] = [];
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
            // El pago que trajo el Pro (el cambio de plan o la mensualidad de una vencida) guardó el
            // plan y el precio de antes: se devuelven en la misma transacción.
            const devuelve =
              pago.planAnteriorId !== null && pago.precioAnterior !== null
                ? { planId: pago.planAnteriorId, precio: pago.precioAnterior }
                : null;
            await tx.suscripcion.update({
              where: { gimnasioId: id },
              data: {
                vigenteHasta: pago.vencimientoAnterior,
                // Un pago no cambia un día de cobro que ya existía: solo lo fija cuando no había
                // (nulo). Se devuelve únicamente en ese caso, para no deshacer un cambio posterior.
                ...(pago.diaCobroAnterior === null ? { diaCobro: null } : {}),
                ...(devuelve === null
                  ? {}
                  : {
                      planId: devuelve.planId,
                      precioMensual: devuelve.precio,
                      motivoPrecio: null,
                    }),
              },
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
                ...(devuelve === null
                  ? {}
                  : {
                      plan: { antes: actual.planId, despues: devuelve.planId },
                      precioMensual: { antes: actual.precioMensual, despues: devuelve.precio },
                    }),
              },
            });
            // Devolver un plan sin `cobro_automatico` deja de cobrarle a los socios.
            if (devuelve !== null) await cancelarSiPierdeElCobroAutomatico(tx);
            tocadas = tocadasEn(tx);
            return leerSuscripcion(tx, id);
          },
        );
        app.sincronizarSuscripciones(id, tocadas);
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

    // --- Solicitud de plan Pro de un gimnasio ------------------------------------------

    app.post(
      '/gimnasios/:id/solicitudes-plan/:solicitudId/confirmar',
      {
        preHandler: soloSuperadmin,
        schema: {
          params: paramsSolicitudPlan,
          body: esquemaConfirmarSolicitudPlan,
          response: { 200: respuestaSuscripcion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id, solicitudId } = request.params;
        let tocadas: string[] = [];
        const resultado = await enContexto(
          prisma,
          contextoSuperadmin(identidad, id),
          async (tx) => {
            const confirmada = await confirmarSolicitudPlan(tx, {
              gimnasioId: id,
              solicitudId,
              usuarioId: identidad.usuarioId,
              datos: request.body,
            });
            tocadas = tocadasEn(tx);
            return confirmada;
          },
        );
        app.sincronizarSuscripciones(id, tocadas);
        if (resultado.suscripcion === null) throw sinSuscripcion();
        return { suscripcion: aSuscripcion(resultado.suscripcion, hoyEnChile()) };
      },
    );

    app.post(
      '/gimnasios/:id/solicitudes-plan/:solicitudId/rechazar',
      { preHandler: soloSuperadmin, schema: { params: paramsSolicitudPlan, body: esquemaMotivo } },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { id, solicitudId } = request.params;
        await enContexto(prisma, contextoSuperadmin(identidad, id), (tx) =>
          rechazarSolicitudPlan(tx, {
            gimnasioId: id,
            solicitudId,
            usuarioId: identidad.usuarioId,
            motivo: request.body.motivo,
          }),
        );
        return reply.status(204).send();
      },
    );

    // --- Datos para transferir y avisos ----------------------------------------------

    app.get(
      '/ajustes',
      { preHandler: soloSuperadmin, schema: { response: { 200: esquemaAjustesPlataforma } } },
      async (request) => {
        const ajustes = await enContexto(
          prisma,
          contextoSuperadmin(identidadDe(request), null),
          (tx) => tx.ajustePlataforma.findMany(),
        );
        return aAjustes(ajustes);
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
        const { avisosVencimiento, correoAlertas } = request.body;
        const cambios = [
          { clave: CLAVE_DATOS_TRANSFERENCIA, valor: request.body.datosTransferencia },
          { clave: CLAVE_DATOS_PROVEEDOR, valor: request.body.datosProveedor },
          { clave: CLAVE_DIA_COBRO, valor: request.body.diaCobro?.toString() },
          {
            clave: CLAVE_AVISOS_VENCIMIENTO,
            valor: avisosVencimiento === undefined ? undefined : ajusteDeAvisos(avisosVencimiento),
          },
          {
            clave: CLAVE_CORREO_ALERTAS,
            valor: correoAlertas === undefined ? undefined : ajusteDeCorreo(correoAlertas),
          },
        ].filter((c): c is { clave: string; valor: string } => c.valor !== undefined);
        const ajustes = await enContexto(
          prisma,
          contextoSuperadmin(identidad, null),
          async (tx) => {
            await cadaUnoEnSerie(cambios, async ({ clave, valor }) => {
              const anterior = await tx.ajustePlataforma.findUnique({ where: { clave } });
              // Lo que no cambió no se guarda: la auditoría solo anota cambios reales.
              if ((anterior?.valor ?? AJUSTES_SIN_FILA[clave]) === valor) return;
              await tx.ajustePlataforma.upsert({
                where: { clave },
                create: { clave, valor, actualizadoPorId: identidad.usuarioId },
                update: { valor, actualizadoEn: new Date(), actualizadoPorId: identidad.usuarioId },
              });
              await registrarAuditoria(tx, {
                gimnasioId: null,
                usuarioId: identidad.usuarioId,
                accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR,
                entidad: 'ajuste_plataforma',
                entidadId: null,
                datos: datosDeAuditoria(clave, anterior?.valor, valor),
              });
            });
            return tx.ajustePlataforma.findMany();
          },
        );
        // El correo para alertas pudo cambiar: la API lo tiene en memoria.
        await app.alertasCorexa.recargar();
        return aAjustes(ajustes);
      },
    );

    app.post('/avisos/muestra', { preHandler: soloSuperadmin }, async (request, reply) => {
      const identidad = identidadDe(request);
      const { correoAlertas } = await leerAjustesAvisos(prisma);
      if (correoAlertas === null || !canales.correoPermitido(correoAlertas)) {
        throw conflicto('Guarda primero el correo para alertas.');
      }
      await enContexto(prisma, contextoSuperadmin(identidad, null), (tx) =>
        registrarAuditoria(tx, {
          gimnasioId: null,
          usuarioId: identidad.usuarioId,
          accion: ACCIONES_AUDITORIA.AVISOS_COREXA_MUESTRA,
          entidad: 'ajuste_plataforma',
          entidadId: null,
        }),
      );
      const muestras = correosDeMuestra(hoyEnChile(), config.APP_URL);
      let enviados = 0;
      await enSerie(muestras, async (correo) => {
        const resultado = await canales.correo.enviarCorreo({
          ...correo,
          destino: correoAlertas,
          claveIdempotencia: `muestra-corexa-${randomUUID()}`,
        });
        if (resultado.ok) {
          enviados += 1;
        } else {
          // El 503 no queda en los registros: sin esto no se sabe por qué no salió.
          request.log.error({ error: codigoDeEnvio(resultado) }, 'no se pudo enviar la muestra');
        }
        return resultado.ok;
      });
      if (enviados < muestras.length) {
        throw new ErrorApp(
          503,
          CODIGOS_ERROR.ERROR_INTERNO,
          'No pudimos enviar la muestra. Revisa el correo e intenta de nuevo.',
        );
      }
      return reply.status(204).send();
    });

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
            // Un gimnasio inactivo deja sin registrar los cargos de sus socios (ver el archivo).
            await exigirSinCobrosAutomaticosParaCerrar(tx);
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
            await exigirSinCobrosAutomaticosParaCerrar(tx);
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
