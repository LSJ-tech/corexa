import { diferenciaEnDias, sumarDias, type FechaISO } from './fechas.js';

/** Cuántos días atrás se puede registrar un pago (por ejemplo, uno que se anotó tarde). */
export const DIAS_MAXIMOS_PAGO_ATRASADO = 7;

export const MEDIOS_PAGO = ['efectivo', 'transferencia', 'tarjeta', 'link'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

/**
 * Nuevo vencimiento tras un pago. Si el socio paga con el plan vigente (incluido el
 * mismo día del vencimiento), la duración se suma al vencimiento actual y no pierde
 * días; si ya estaba vencido, se cuenta desde la fecha de pago.
 */
export function calcularNuevoVencimiento(p: {
  vencimiento: FechaISO;
  fechaPago: FechaISO;
  duracionDias: number;
}): FechaISO {
  const base = diferenciaEnDias(p.fechaPago, p.vencimiento) <= 0 ? p.vencimiento : p.fechaPago;
  return sumarDias(base, p.duracionDias);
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
