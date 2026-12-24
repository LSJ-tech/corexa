import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  esquemaAvisoDelGimnasio,
  esquemaEnviarAvisoPago,
  esquemaMiSuscripcion,
  esquemaPedirPro,
  esFuncionPlan,
  esquemaSolicitudPlan,
  fechaADate,
  hoyEnChile,
  type AvisoDelGimnasio,
  type EstadoSuscripcion,
  type FechaISO,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { rechazarSoporte } from '../cobro-en-linea/cuenta.js';
import { hayPagoEnRevision, puedePagarEnLinea } from '../pago-corexa/cobros.js';
import { contextoDeCorexa } from '../pago-corexa/contexto.js';
import { diaCobroDeLaPlataforma } from '../plataforma/comun.js';
import { aSuscripcion, INCLUIR_SUSCRIPCION, type FilaSuscripcion } from '../plataforma/mapeo.js';
import { aSolicitudPlan, calcularOfertaPro, cobroDeUnMes } from './oferta-pro.js';

/**
 * "Mi suscripción": lo que el administrador de un gimnasio ve de su plan en COREXA y el aviso
 * "ya transferí". Solo lee lo de su gimnasio (RLS lo exige además de la consulta). No ve notas
 * internas, el motivo de su precio, quién lo recomendó ni el motivo de una suspensión.
 * El aviso no cambia nada: el superadmin lo confirma al ver la plata en su banco. Lo mismo la
 * solicitud del plan Pro: la API calcula el monto y el superadmin la confirma después. El pago
 * en línea está en `modules/pago-corexa`; aquí solo se dice si hoy se puede usar.
 */

const CLAVE_DATOS_TRANSFERENCIA = 'datos_transferencia';
const ORDEN_RECIENTE = [{ creadoEn: 'desc' }, { id: 'desc' }] as const;

function aAviso(fila: {
  id: string;
  fechaPago: Date;
  monto: number;
  meses: number;
  referencia: string | null;
  estado: string;
  motivoRechazo: string | null;
  creadoEn: Date;
}): AvisoDelGimnasio {
  return {
    id: fila.id,
    fechaPago: dateAFecha(fila.fechaPago),
    monto: fila.monto,
    meses: fila.meses,
    referencia: fila.referencia,
    estado: fila.estado as AvisoDelGimnasio['estado'],
    motivoRechazo: fila.motivoRechazo,
    creadoEn: fila.creadoEn.toISOString(),
  };
}

/** Lo que cuesta pagar 1 mes hoy y hasta cuándo cubre; nulo si la suscripción está cerrada. */
function proximoPago(
  fila: Pick<
    FilaSuscripcion,
    'vigenteHasta' | 'pruebaHasta' | 'inicio' | 'diaCobro' | 'precioMensual'
  >,
  estado: EstadoSuscripcion,
  hoy: FechaISO,
  diaCobroPlataforma: number,
): { monto: number; cubreHasta: string } | null {
  if (estado === 'cancelada' || estado === 'suspendida') return null;
  const cobro = cobroDeUnMes(fila, hoy, diaCobroPlataforma, fila.precioMensual);
  return { monto: cobro.monto, cubreHasta: cobro.vigenteHasta };
}

/**
 * `cobroDisponible`: el servidor puede cobrar en línea (proveedor encendido y clave de cifrado).
 * Sin él no hay oferta del Pro, la API rechaza pedirlo y no se puede pagar en línea.
 */
export function rutasSuscripcion(prisma: ClienteBD, opciones: { cobroDisponible: boolean }) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const soloAdmin = requierePermiso('suscripcion.ver');

    app.get(
      '/',
      { preHandler: soloAdmin, schema: { response: { 200: esquemaMiSuscripcion } } },
      async (request) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const hoy = hoyEnChile();
        const datos = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const suscripcion = await tx.suscripcion.findUnique({
            where: { gimnasioId },
            include: {
              ...INCLUIR_SUSCRIPCION,
              plan: { select: { ...INCLUIR_SUSCRIPCION.plan.select, funciones: true } },
            },
          });
          const diaCobroPlataforma = await diaCobroDeLaPlataforma(tx);
          const usuario = await tx.usuario.findUnique({
            where: { id: identidad.usuarioId },
            select: { soporteDeId: true },
          });
          return {
            esSoporte: usuario?.soporteDeId !== null,
            suscripcion,
            diaCobroPlataforma,
            pagos: await tx.pagoSuscripcion.findMany({
              where: { gimnasioId, anulado: false },
              orderBy: [...ORDEN_RECIENTE],
              take: 24,
            }),
            avisos: await tx.avisoPagoSuscripcion.findMany({
              where: { gimnasioId },
              orderBy: [...ORDEN_RECIENTE],
              take: 5,
            }),
            ajuste: await tx.ajustePlataforma.findUnique({
              where: { clave: CLAVE_DATOS_TRANSFERENCIA },
            }),
            ofertaPro:
              suscripcion === null
                ? null
                : await calcularOfertaPro(tx, {
                    suscripcion,
                    estado: aSuscripcion(suscripcion, hoy).estado,
                    hoy,
                    diaCobroPlataforma,
                    cobroDisponible: opciones.cobroDisponible,
                  }),
            solicitud: await tx.solicitudPlan.findFirst({
              where: { gimnasioId },
              orderBy: [...ORDEN_RECIENTE],
              include: { planPedido: { select: { nombre: true, precioMensual: true } } },
            }),
          };
        });
        const suscripcion =
          datos.suscripcion === null ? null : aSuscripcion(datos.suscripcion, hoy);
        // La cuenta de COREXA no se lee con la identidad del gimnasio (RLS): va aparte.
        // El pago por revisar se avisa siempre: también al soporte y con los pagos apagados.
        const pagoEnLinea = await enContexto(prisma, contextoDeCorexa(gimnasioId), async (tx) => ({
          puede:
            opciones.cobroDisponible &&
            !datos.esSoporte &&
            (await puedePagarEnLinea(tx, { gimnasioId, hoy })),
          enRevision: await hayPagoEnRevision(tx, gimnasioId),
        }));
        return {
          hoy,
          suscripcion:
            suscripcion === null || datos.suscripcion === null
              ? null
              : {
                  plan: {
                    nombre: suscripcion.plan.nombre,
                    precioMensual: suscripcion.plan.precioMensual,
                    topeSocios: suscripcion.plan.topeSocios,
                    funciones: datos.suscripcion.plan.funciones.filter(esFuncionPlan),
                  },
                  precioMensual: suscripcion.precioMensual,
                  pruebaHasta: suscripcion.pruebaHasta,
                  vigenteHasta: suscripcion.vigenteHasta,
                  estado: suscripcion.estado,
                  diasDeAtraso: suscripcion.diasDeAtraso,
                  proximoPago: proximoPago(
                    datos.suscripcion,
                    suscripcion.estado,
                    hoy,
                    datos.diaCobroPlataforma,
                  ),
                },
          pagos: datos.pagos.map((pago) => ({
            id: pago.id,
            monto: pago.monto,
            meses: pago.meses,
            tipo: pago.tipo === 'cambio_plan' ? ('cambio_plan' as const) : ('mensualidad' as const),
            fechaPago: dateAFecha(pago.fechaPago),
            vigenteHasta: dateAFecha(pago.vigenteHasta),
            enLinea: pago.enLinea,
          })),
          pagoEnLinea,
          ofertaPro: datos.ofertaPro,
          solicitudPlan:
            datos.solicitud === null
              ? null
              : aSolicitudPlan(datos.solicitud, datos.solicitud.planPedido),
          avisos: datos.avisos.map(aAviso),
          datosTransferencia: datos.ajuste?.valor ?? null,
        };
      },
    );

    app.post(
      '/avisos',
      {
        preHandler: soloAdmin,
        schema: {
          body: esquemaEnviarAvisoPago,
          response: { 201: z.object({ aviso: esquemaAvisoDelGimnasio }) },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const datos = request.body;
        if (datos.fechaPago > hoyEnChile()) {
          throw errorDeValidacion([
            { campo: 'fechaPago', mensaje: 'La fecha de la transferencia no puede ser futura.' },
          ]);
        }
        try {
          const aviso = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            if ((await tx.suscripcion.findUnique({ where: { gimnasioId } })) === null) {
              throw conflicto('Tu gimnasio todavía no tiene una suscripción activa en COREXA.');
            }
            const pendiente = await tx.avisoPagoSuscripcion.findFirst({
              where: { gimnasioId, estado: 'pendiente' },
            });
            if (pendiente !== null) throw conflictoPendiente();
            const creado = await tx.avisoPagoSuscripcion.create({
              data: {
                gimnasioId,
                fechaPago: fechaADate(datos.fechaPago),
                monto: datos.monto,
                meses: datos.meses,
                referencia: datos.referencia,
                reportadoPorId: identidad.usuarioId,
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.AVISO_PAGO_ENVIAR,
              entidad: 'aviso_pago_suscripcion',
              entidadId: creado.id,
              datos: { monto: datos.monto, meses: datos.meses, fechaPago: datos.fechaPago },
            });
            return creado;
          });
          return await reply.status(201).send({ aviso: aAviso(aviso) });
        } catch (error) {
          // Dos avisos a la vez: el índice único deja pasar solo uno.
          if (esViolacionDeUnicidad(error)) throw conflictoPendiente();
          throw error;
        }
      },
    );

    app.post(
      '/solicitudes-plan',
      {
        preHandler: soloAdmin,
        schema: {
          body: esquemaPedirPro,
          response: { 201: z.object({ solicitud: esquemaSolicitudPlan }) },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const datos = request.body;
        const hoy = hoyEnChile();
        try {
          const solicitud = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            await rechazarSoporte(tx, identidad.usuarioId);
            const suscripcion = await tx.suscripcion.findUnique({
              where: { gimnasioId },
              include: INCLUIR_SUSCRIPCION,
            });
            if (suscripcion === null) throw proNoDisponible();
            // Sin bloqueo de la suscripción: con el rol del gimnasio `FOR UPDATE` no bloquea nada (la
            // política de cambios es del superadmin). Dos pedidos a la vez los frena el índice único.
            const pendiente = await tx.solicitudPlan.findFirst({
              where: { gimnasioId, estado: 'pendiente' },
            });
            if (pendiente !== null) throw conflictoSolicitudPendiente();
            // El monto sale de aquí, de la base y de la fecha de hoy: nunca del cuerpo del pedido.
            const oferta = await calcularOfertaPro(tx, {
              suscripcion,
              estado: aSuscripcion(suscripcion, hoy).estado,
              hoy,
              diaCobroPlataforma: await diaCobroDeLaPlataforma(tx),
              cobroDisponible: opciones.cobroDisponible,
            });
            if (oferta === null) throw proNoDisponible();
            const { cobro } = oferta;
            // Con monto 0 no hay transferencia: no se guardan sus datos.
            const conTransferencia = cobro.monto > 0;
            if (conTransferencia) validarTransferencia(datos.fechaPago, hoy);
            const creada = await tx.solicitudPlan.create({
              data: {
                gimnasioId,
                planPedidoId: oferta.planId,
                tipo: cobro.tipo,
                monto: cobro.monto,
                meses: cobro.meses,
                dias: cobro.dias,
                fechaPago:
                  conTransferencia && datos.fechaPago !== null ? fechaADate(datos.fechaPago) : null,
                referencia: conTransferencia ? datos.referencia : null,
                planAnteriorId: suscripcion.plan.id,
                precioAnterior: suscripcion.precioMensual,
                vigenteHastaAlPedir: suscripcion.vigenteHasta,
                // De la sesión: la base no ata a quien pide con el gimnasio.
                pedidoPorId: identidad.usuarioId,
              },
            });
            await registrarAuditoria(tx, {
              gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SOLICITUD_PLAN_ENVIAR,
              entidad: 'solicitud_plan',
              entidadId: creada.id,
              datos: {
                planId: oferta.planId,
                tipo: cobro.tipo,
                monto: cobro.monto,
                meses: cobro.meses,
                dias: cobro.dias,
              },
            });
            return aSolicitudPlan(creada, oferta);
          });
          return await reply.status(201).send({ solicitud });
        } catch (error) {
          // Dos pedidos a la vez: el índice único deja pasar solo uno.
          if (esViolacionDeUnicidad(error)) throw conflictoSolicitudPendiente();
          throw error;
        }
      },
    );

    listo();
  };
}

function conflictoSolicitudPendiente() {
  return conflicto('Ya pediste el plan Pro. Estamos confirmando tu pago.');
}

function proNoDisponible() {
  return conflicto('El plan Pro no está disponible para tu gimnasio en este momento.');
}

/** Con monto mayor que 0 hay que decir cuándo se transfirió, y no puede ser en el futuro. */
function validarTransferencia(fechaPago: FechaISO | null, hoy: FechaISO): void {
  if (fechaPago === null) {
    throw errorDeValidacion([
      { campo: 'fechaPago', mensaje: 'Indica la fecha en que hiciste la transferencia.' },
    ]);
  }
  if (fechaPago > hoy) {
    throw errorDeValidacion([
      { campo: 'fechaPago', mensaje: 'La fecha de la transferencia no puede ser futura.' },
    ]);
  }
}

function conflictoPendiente() {
  return conflicto('Ya tienes un aviso de transferencia esperando confirmación.');
}
