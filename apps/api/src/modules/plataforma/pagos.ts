import {
  ACCIONES_AUDITORIA,
  esquemaPesos,
  extenderSuscripcion,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type DatosRegistrarPagoSuscripcion,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { exigirSuscripcion, leerSuscripcion } from './comun.js';

/**
 * Registra un pago de la suscripción y extiende su vencimiento, todo en la transacción en
 * curso (con el gimnasio de su contexto). Lo usan el registro directo y la confirmación de un
 * aviso de transferencia, así las dos formas aplican exactamente las mismas reglas.
 * Si llega una `claveEnvio` ya usada, devuelve ese pago sin registrar otro.
 */
export async function registrarPagoSuscripcion(
  tx: ClienteTx,
  opciones: {
    gimnasioId: string;
    usuarioId: string;
    datos: DatosRegistrarPagoSuscripcion;
    /** Información extra para la auditoría (por ejemplo, de qué aviso viene). */
    origen?: string;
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
  const monto = datos.monto ?? datos.meses * suscripcion.precioMensual;
  if (!esquemaPesos.safeParse(monto).success) {
    throw errorDeValidacion([{ campo: 'monto', mensaje: 'El monto es demasiado grande.' }]);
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
      gimnasioId,
      monto,
      meses: datos.meses,
      fechaPago: fechaADate(datos.fechaPago),
      referencia: datos.referencia,
      documento: datos.documento,
      vencimientoAnterior: suscripcion.vigenteHasta,
      diaCobroAnterior: suscripcion.diaCobro,
      vigenteHasta: fechaADate(extension.vigenteHasta),
      registradoPorId: usuarioId,
      claveEnvio: datos.claveEnvio ?? null,
    },
  });
  await tx.suscripcion.update({
    where: { gimnasioId },
    data: { vigenteHasta: fechaADate(extension.vigenteHasta), diaCobro: extension.diaCobro },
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
      vigenteHasta: extension.vigenteHasta,
      vencimientoAnterior: extension.vencimientoAnterior,
      ...(opciones.origen === undefined ? {} : { origen: opciones.origen }),
    },
  });
  return { pago, suscripcion: await leerSuscripcion(tx, gimnasioId), repetido: false };
}
