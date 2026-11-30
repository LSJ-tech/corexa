import { diferenciaEnDias, sumarDias, type FechaISO } from './fechas.js';
import { diaDe, sumarMesesConDia } from './periodos.js';

/** Cuántos días atrás se puede registrar un pago (por ejemplo, uno que se anotó tarde). */
export const DIAS_MAXIMOS_PAGO_ATRASADO = 7;

export const MEDIOS_PAGO = ['efectivo', 'transferencia', 'tarjeta', 'link'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

/** Cuánto dura un plan: en meses si `duracionMeses` tiene valor; si no, en días. */
export interface DuracionPlan {
  duracionDias: number;
  duracionMeses?: number | null | undefined;
}

export function textoDuracion({ duracionDias, duracionMeses }: DuracionPlan): string {
  if (duracionMeses) return duracionMeses === 1 ? '1 mes' : `${duracionMeses} meses`;
  return duracionDias === 1 ? '1 día' : `${duracionDias} días`;
}

/** Vencimiento de una membresía que parte en `inicio`. */
export function vencimientoInicial(inicio: FechaISO, plan: DuracionPlan): FechaISO {
  return plan.duracionMeses
    ? sumarMesesConDia(inicio, plan.duracionMeses, diaDe(inicio))
    : sumarDias(inicio, plan.duracionDias);
}

/**
 * El día de pago que queda guardado en la membresía. En un plan por meses es el elegido
 * (un mes corto no lo cambia); en uno por días, el del vencimiento, para que sirva si
 * después el plan pasa a meses.
 */
export function diaPagoPara(plan: DuracionPlan, elegido: number, vencimiento: FechaISO): number {
  return plan.duracionMeses ? elegido : diaDe(vencimiento);
}

/** La primera fecha con el día de pago que sea posterior a `fecha`. */
function proximoDiaDePago(fecha: FechaISO, dia: number): FechaISO {
  const esteMes = sumarMesesConDia(fecha, 0, dia);
  return diferenciaEnDias(esteMes, fecha) > 0 ? esteMes : sumarMesesConDia(fecha, 1, dia);
}

/**
 * Nuevo vencimiento tras un pago. Con el plan vigente (incluido el mismo día), la
 * duración se suma al vencimiento actual y no pierde días. Con el plan vencido, uno por
 * días cuenta desde la fecha de pago; uno por meses conserva su día de pago: parte en la
 * próxima fecha con ese día, sin acumular los meses no pagados.
 */
export function calcularNuevoVencimiento(p: {
  vencimiento: FechaISO;
  fechaPago: FechaISO;
  plan: DuracionPlan;
  diaPago: number;
}): FechaISO {
  const vigente = diferenciaEnDias(p.fechaPago, p.vencimiento) <= 0;
  const meses = p.plan.duracionMeses;
  if (!meses) return sumarDias(vigente ? p.vencimiento : p.fechaPago, p.plan.duracionDias);
  if (vigente) return sumarMesesConDia(p.vencimiento, meses, p.diaPago);
  return sumarMesesConDia(proximoDiaDePago(p.fechaPago, p.diaPago), meses - 1, p.diaPago);
}

/** Valida la fecha de un pago. Devuelve el mensaje de error, o null si es válida. */
export function validarFechaPago(p: {
  fechaPago: FechaISO;
  hoy: FechaISO;
  ultimoPago: FechaISO | null;
}): string | null {
  const diasDesdeHoy = diferenciaEnDias(p.fechaPago, p.hoy);
  if (diasDesdeHoy > 0) return 'La fecha de pago no puede ser futura.';
  if (diasDesdeHoy < -DIAS_MAXIMOS_PAGO_ATRASADO) {
    return `La fecha de pago no puede ser de hace más de ${DIAS_MAXIMOS_PAGO_ATRASADO} días.`;
  }
  if (p.ultimoPago !== null && diferenciaEnDias(p.fechaPago, p.ultimoPago) < 0) {
    return 'La fecha de pago no puede ser anterior al último pago registrado.';
  }
  return null;
}
