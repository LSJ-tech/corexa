import {
  ACCIONES_AUDITORIA,
  cobroDeSuscripcion,
  esquemaPesos,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type DatosRegistrarPagoSuscripcion,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { diaCobroDeLaPlataforma, exigirSuscripcion, leerSuscripcion } from './comun.js';

/**
 * Registra un pago de la suscripción y extiende su vencimiento hasta un día de cobro (el de la
 * suscripción, o el de la plataforma si aún no tiene), todo en la transacción en
 * curso (con el gimnasio de su contexto). Lo usan el registro directo y la confirmación de un
 * aviso de transferencia, así las dos formas aplican exactamente las mismas reglas.
 * Si llega una `claveEnvio` ya usada, devuelve ese pago sin registrar otro.
 * Un pago en línea (`enLinea`) no lo registra ninguna persona y lleva `usuarioId` nulo.
 */
export async function registrarPagoSuscripcion(
  tx: ClienteTx,
  opciones: ({ usuarioId: string; enLinea?: false } | { usuarioId: null; enLinea: true }) & {
    gimnasioId: string;
    datos: DatosRegistrarPagoSuscripcion;
    /** Información extra para la auditoría (por ejemplo, de qué aviso viene). */
    origen?: string;
    /** El plan y el precio de antes, si este pago los cambia (el paso a Pro de una suscripción vencida). */
    planAnterior?: { planId: string; precio: number };
  },
) {
  const { gimnasioId, usuarioId, datos } = opciones;
  if (datos.fechaPago > hoyEnChile()) {
    throw errorDeValidacion([
      { campo: 'fechaPago', mensaje: 'La fecha del pago no puede ser futura.' },
    ]);
  }
  const suscripcion = await exigirSuscripcion(tx, gimnasioId);
  if (suscripcion.canceladaEn !== null) {
    throw conflicto('La suscripción está cancelada. Reactívala antes de registrar pagos.');
  }
  if (datos.claveEnvio !== undefined) {
    const repetido = await tx.pagoSuscripcion.findUnique({
      where: { gimnasioId_claveEnvio: { gimnasioId, claveEnvio: datos.claveEnvio } },
    });
    if (repetido !== null) return { pago: repetido, suscripcion, repetido: true };
  }
  // Un pago nunca cambia el día de cobro: si la suscripción aún no tenía, queda el que se usó.
  const diaCobro = suscripcion.diaCobro ?? (await diaCobroDeLaPlataforma(tx));
  const cobro = cobroDeSuscripcion({
    vigenteHasta: fechaOpcional(suscripcion.vigenteHasta),
    pruebaHasta: fechaOpcional(suscripcion.pruebaHasta),
    inicio: fechaOpcional(suscripcion.inicio),
    diaCobro,
    fechaPago: datos.fechaPago,
    meses: datos.meses,
    precio: suscripcion.precioMensual,
  });
  const monto = datos.monto ?? cobro.monto;
  if (!esquemaPesos.safeParse(monto).success) {
    throw errorDeValidacion([{ campo: 'monto', mensaje: 'El monto es demasiado grande.' }]);
  }
  const pago = await tx.pagoSuscripcion.create({
    data: {
      gimnasioId,
      monto,
      meses: datos.meses,
      fechaPago: fechaADate(datos.fechaPago),
      referencia: datos.referencia,
      documento: datos.documento,
      vencimientoAnterior: suscripcion.vigenteHasta,
      diaCobroAnterior: suscripcion.diaCobro,
      vigenteHasta: fechaADate(cobro.vigenteHasta),
      registradoPorId: usuarioId,
      enLinea: opciones.enLinea === true,
      claveEnvio: datos.claveEnvio ?? null,
      planAnteriorId: opciones.planAnterior?.planId ?? null,
      precioAnterior: opciones.planAnterior?.precio ?? null,
    },
  });
  await tx.suscripcion.update({
    where: { gimnasioId },
    data: { vigenteHasta: fechaADate(cobro.vigenteHasta), diaCobro },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_REGISTRAR,
    entidad: 'pago_suscripcion',
    entidadId: pago.id,
    datos: {
      monto,
      meses: datos.meses,
      fechaPago: datos.fechaPago,
      vigenteHasta: cobro.vigenteHasta,
      vencimientoAnterior: cobro.vencimientoAnterior,
      ...(opciones.origen === undefined ? {} : { origen: opciones.origen }),
    },
  });
  return { pago, suscripcion: await leerSuscripcion(tx, gimnasioId), repetido: false };
}
