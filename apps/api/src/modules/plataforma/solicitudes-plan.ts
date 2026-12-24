import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type DatosConfirmarSolicitudPlan,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { cancelarSiPierdeElCobroAutomatico } from '../cobro-automatico/cancelacion.js';
import { bloquear, leerSuscripcion, sinSuscripcion } from './comun.js';
import { registrarPagoSuscripcion } from './pagos.js';

/**
 * Confirmar o rechazar la solicitud de un gimnasio para pasar al plan Pro. Las dos corren en la
 * transacción del superadmin, con el gimnasio de la solicitud como contexto, y bloquean su
 * suscripción antes de leer: dos resoluciones a la vez no pueden registrar dos pagos.
 */

const solicitudYaResuelta = () => conflicto('Esa solicitud ya fue resuelta.');

const CAMBIO_LA_SUSCRIPCION =
  'La suscripción de este gimnasio cambió desde que pidió el Pro. Recházala para que lo pida de nuevo.';

async function solicitudPendiente(tx: ClienteTx, gimnasioId: string, solicitudId: string) {
  await bloquear(tx, gimnasioId);
  const solicitud = await tx.solicitudPlan.findFirst({ where: { id: solicitudId, gimnasioId } });
  if (solicitud === null) throw noEncontrado('No encontramos esa solicitud.');
  if (solicitud.estado !== 'pendiente') throw solicitudYaResuelta();
  return solicitud;
}

const igualFecha = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();

export async function confirmarSolicitudPlan(
  tx: ClienteTx,
  opciones: {
    gimnasioId: string;
    solicitudId: string;
    usuarioId: string;
    datos: DatosConfirmarSolicitudPlan;
  },
) {
  const { gimnasioId, solicitudId, usuarioId, datos } = opciones;
  const solicitud = await solicitudPendiente(tx, gimnasioId, solicitudId);
  const actual = await leerSuscripcion(tx, gimnasioId);
  if (actual === null) throw sinSuscripcion();
  if (actual.canceladaEn !== null || actual.suspendidaEn !== null) {
    throw conflicto('La suscripción está suspendida o cancelada. Reactívala antes de confirmar.');
  }
  // Lo que se calculó al pedir ya no vale si la suscripción se movió desde entonces.
  if (
    actual.planId !== solicitud.planAnteriorId ||
    actual.precioMensual !== solicitud.precioAnterior ||
    !igualFecha(actual.vigenteHasta, solicitud.vigenteHastaAlPedir)
  ) {
    throw conflicto(CAMBIO_LA_SUSCRIPCION);
  }
  const plan = await tx.planComercial.findUnique({ where: { id: solicitud.planPedidoId } });
  if (plan === null || !plan.activo || !plan.funciones.includes('cobro_en_linea')) {
    throw conflicto(
      'El plan que pidió ya no está disponible. Recházala para que lo pida de nuevo.',
    );
  }
  const conDescuento = datos.precioMensual !== plan.precioMensual;
  if (conDescuento && datos.motivoPrecio === null) {
    throw errorDeValidacion([
      {
        campo: 'motivoPrecio',
        mensaje: 'Indica por qué este gimnasio paga un precio distinto al del plan.',
      },
    ]);
  }
  if (solicitud.tipo === 'sin_cobro' && datos.monto > 0) {
    throw errorDeValidacion([{ campo: 'monto', mensaje: 'Este cambio de plan no lleva pago.' }]);
  }

  await tx.suscripcion.update({
    where: { gimnasioId },
    data: {
      planId: plan.id,
      precioMensual: datos.precioMensual,
      motivoPrecio: conDescuento ? datos.motivoPrecio : null,
    },
  });

  const fechaPago = solicitud.fechaPago === null ? hoyEnChile() : dateAFecha(solicitud.fechaPago);
  let pagoId: string | null = null;
  if (datos.monto > 0 && solicitud.tipo === 'mensualidad') {
    // Vencida o sin pagos: una mensualidad normal, que extiende la vigencia.
    const registrado = await registrarPagoSuscripcion(tx, {
      gimnasioId,
      usuarioId,
      datos: {
        meses: 1,
        monto: datos.monto,
        fechaPago,
        referencia: solicitud.referencia,
        documento: datos.documento,
      },
      origen: `solicitud_plan:${solicitud.id}`,
      planAnterior: { planId: actual.planId, precio: actual.precioMensual },
    });
    pagoId = registrado.pago.id;
  } else if (datos.monto > 0) {
    // La diferencia por lo que le queda pagado: un ingreso que no mueve la vigencia.
    if (actual.vigenteHasta === null) throw conflicto(CAMBIO_LA_SUSCRIPCION);
    const pago = await tx.pagoSuscripcion.create({
      data: {
        gimnasioId,
        tipo: 'cambio_plan',
        monto: datos.monto,
        meses: 0,
        fechaPago: fechaADate(fechaPago),
        referencia: solicitud.referencia,
        documento: datos.documento,
        vencimientoAnterior: actual.vigenteHasta,
        diaCobroAnterior: actual.diaCobro,
        vigenteHasta: actual.vigenteHasta,
        registradoPorId: usuarioId,
        planAnteriorId: actual.planId,
        precioAnterior: actual.precioMensual,
      },
    });
    pagoId = pago.id;
  }

  await tx.solicitudPlan.update({
    where: { id: solicitud.id },
    data: { estado: 'confirmada', resueltoPorId: usuarioId, resueltoEn: new Date(), pagoId },
  });
  const despues = await leerSuscripcion(tx, gimnasioId);
  // Un plan sin `cobro_automatico` deja de cobrarle a los socios.
  await cancelarSiPierdeElCobroAutomatico(tx);
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.SOLICITUD_PLAN_CONFIRMAR,
    entidad: 'solicitud_plan',
    entidadId: solicitud.id,
    datos: {
      plan: { antes: actual.plan.nombre, despues: plan.nombre },
      precioMensual: { antes: actual.precioMensual, despues: datos.precioMensual },
      tipo: solicitud.tipo,
      montoPedido: solicitud.monto,
      monto: datos.monto,
      pagoId,
      vigenteHasta: {
        antes: fechaOpcional(actual.vigenteHasta),
        despues: fechaOpcional(despues?.vigenteHasta ?? null),
      },
    },
  });
  return { pagoId, suscripcion: despues };
}

export async function rechazarSolicitudPlan(
  tx: ClienteTx,
  opciones: { gimnasioId: string; solicitudId: string; usuarioId: string; motivo: string },
) {
  const { gimnasioId, solicitudId, usuarioId, motivo } = opciones;
  const solicitud = await solicitudPendiente(tx, gimnasioId, solicitudId);
  await tx.solicitudPlan.update({
    where: { id: solicitud.id },
    data: {
      estado: 'rechazada',
      resueltoPorId: usuarioId,
      resueltoEn: new Date(),
      motivoRechazo: motivo,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.SOLICITUD_PLAN_RECHAZAR,
    entidad: 'solicitud_plan',
    entidadId: solicitud.id,
    datos: { motivo, tipo: solicitud.tipo, monto: solicitud.monto },
  });
}
