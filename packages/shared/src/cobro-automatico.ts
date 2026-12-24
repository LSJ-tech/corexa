import { type FechaISO, sumarDias } from './fechas.js';
import { sumarMesesConDia } from './periodos.js';

/** Cobro automático mensual con Mercado Pago: constantes y reglas que comparten la API y el panel. */

/** Estados de la suscripción de cobro de un socio, tal como los guarda Corexa. */
export const ESTADOS_SUSCRIPCION_COBRO = ['pendiente', 'activa', 'pausada', 'cancelada'] as const;
export type EstadoSuscripcionCobro = (typeof ESTADOS_SUSCRIPCION_COBRO)[number];

/**
 * Por qué se cancela una suscripción de cobro (se guarda en `motivo_cancelacion` y se audita). Textos
 * fijos, sin datos personales.
 * - `socio`, `mercado_pago`, `expirada`, `socio_eliminado`: lo decide el socio, Mercado Pago, el paso
 *   del tiempo o la eliminación de sus datos.
 * - `gimnasio`: el gimnasio apagó el cobro automático o su plan ya no lo incluye.
 * - `congelar`: se congeló la membresía (al reactivar hay que volver a inscribirse).
 * - `reinscribir`: cambió algo que Mercado Pago no puede seguir (el vencimiento, el día de pago, la
 *   duración del plan): hay que volver a inscribirse.
 * - `cambio_plan`, `membresia_terminada`, `socio_inactivo`, `plan_sin_meses`, `monto_minimo`: el
 *   cobro ya no corresponde.
 */
export const MOTIVOS_CANCELACION_COBRO = [
  'socio',
  'mercado_pago',
  'gimnasio',
  'expirada',
  'socio_eliminado',
  'congelar',
  'reinscribir',
  'cambio_plan',
  'membresia_terminada',
  'socio_inactivo',
  'plan_sin_meses',
  'monto_minimo',
] as const;
export type MotivoCancelacionCobro = (typeof MOTIVOS_CANCELACION_COBRO)[number];

/** "cada mes" o "cada N meses": lo que dura el periodo de un cobro automático. */
export function cadaPeriodo(meses: number): string {
  return meses === 1 ? 'cada mes' : `cada ${String(meses)} meses`;
}

/** Días de aviso que lleva una subida de monto antes de regir. Una baja rige de inmediato. */
export const DIAS_AVISO_SUBIDA = 7;

/**
 * Cuántos días **antes** del vencimiento todavía se acepta un cargo como el periodo que vence: un
 * cargo desde `vencimiento - DIAS_HOLGURA_CARGO` en adelante se aplica, y uno más temprano queda
 * "fuera de fecha". (Los cargos tardíos, por un reintento de Mercado Pago, se aceptan por otra
 * regla: mientras el socio deba a lo más un periodo.)
 */
export const DIAS_HOLGURA_CARGO = 3;

/** Mercado Pago rechaza suscripciones por menos de esto (pesos chilenos). */
export const MONTO_MINIMO_SUSCRIPCION = 950;

/**
 * Desde qué cargo rige un monto nuevo que sube: el primer cargo que cae en `proximoCargo` o
 * después (en pasos de `periodoMeses`, con el día de pago del socio) y que está al menos
 * `DIAS_AVISO_SUBIDA` días después del aviso. Cada fecha se calcula desde `proximoCargo`, así el
 * día de pago no se corre al pasar por un mes corto. `proximoCargo` ya debe ser una fecha de cargo
 * alineada al día de pago (la que Mercado Pago tiene como próximo cobro).
 */
export function rigeDesdeSubida(p: {
  aviso: FechaISO;
  proximoCargo: FechaISO;
  periodoMeses: number;
  diaPago: number;
}): FechaISO {
  if (!Number.isInteger(p.periodoMeses) || p.periodoMeses < 1) {
    throw new RangeError('El periodo debe ser un número entero de meses, de 1 en adelante.');
  }
  const minimo = sumarDias(p.aviso, DIAS_AVISO_SUBIDA);
  let cargo = p.proximoCargo;
  let pasos = 0;
  while (cargo < minimo) {
    pasos += 1;
    cargo = sumarMesesConDia(p.proximoCargo, pasos * p.periodoMeses, p.diaPago);
  }
  return cargo;
}
