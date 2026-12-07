import type { EstadoCobranza } from './cobranza.js';
import { diferenciaEnDias, sumarDias, type FechaISO } from './fechas.js';
import { diaDe, sumarMesesConDia } from './periodos.js';

/** Cuántos días atrás se puede registrar un pago (por ejemplo, uno que se anotó tarde). */
export const DIAS_MAXIMOS_PAGO_ATRASADO = 7;

export const MEDIOS_PAGO = ['efectivo', 'transferencia', 'tarjeta', 'link'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

/** Cuánto dura un plan: en meses si `duracionMeses` tiene valor; si no, en días. */
export interface DuracionPlan {
  duracionDias: number;
  duracionMeses?: number | null;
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

/** Tope de periodos que se cuentan: evita un ciclo larguísimo con un vencimiento erróneo. */
const MAXIMO_PERIODOS = 120;

/**
 * Cuántos periodos de un plan por meses ya empezaron sin pagarse. Cada pago cubre un
 * periodo a partir del vencimiento anterior, así que un periodo empezó si su inicio
 * (el vencimiento, y luego uno cada `meses`, con el día de pago) es anterior a hoy. El
 * plan vale hasta el final del día del vencimiento: ese día todavía no debe nada.
 *
 * Un plan por días no acumula: debe un periodo si está vencido y ninguno si no.
 */
export function periodosAdeudados(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  plan: DuracionPlan;
  diaPago: number;
}): number {
  const meses = p.plan.duracionMeses;
  if (!meses) return diferenciaEnDias(p.hoy, p.vencimiento) > 0 ? 1 : 0;
  let adeudados = 0;
  while (
    adeudados < MAXIMO_PERIODOS &&
    diferenciaEnDias(p.hoy, sumarMesesConDia(p.vencimiento, adeudados * meses, p.diaPago)) > 0
  ) {
    adeudados += 1;
  }
  return adeudados;
}

/** Lo que debe una membresía, y lo que cuesta ponerla al día (o renovarla si no debe nada). */
export interface DeudaMembresia {
  /** Periodos que ya empezaron sin pagarse. */
  periodos: number;
  precioPorPeriodo: number;
  /** `max(1, periodos)` por el precio de cada periodo. */
  total: number;
}

/**
 * Un moroso pierde su precio especial: cada periodo cuesta el precio del plan. En los demás
 * estados vale el especial, si lo tiene. Una membresía congelada no debe nada.
 */
export function deudaDeMembresia(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  plan: DuracionPlan;
  diaPago: number;
  estado: EstadoCobranza | null;
  precioPlan: number;
  precioEspecial: number | null;
}): DeudaMembresia {
  const precioPorPeriodo =
    p.estado === 'moroso' ? p.precioPlan : (p.precioEspecial ?? p.precioPlan);
  const periodos = p.estado === 'congelado' ? 0 : periodosAdeudados(p);
  return { periodos, precioPorPeriodo, total: Math.max(1, periodos) * precioPorPeriodo };
}

/** Cómo se llama lo pendiente: "Debe 3 meses", o la renovación si debe uno o ninguno. */
export function etiquetaDeuda(periodos: number): string {
  return periodos > 1 ? `Debe ${periodos} meses` : 'Renovación pendiente';
}

/**
 * Nuevo vencimiento tras un pago de `periodos` periodos (1 si no se indica).
 *
 * Un plan por meses suma los meses al vencimiento actual, con su día de pago, y nunca
 * desde la fecha del pago: así un socio atrasado paga los meses que le faltan, en orden, y
 * un pago parcial lo deja atrasado por el resto. Un plan por días suma su duración al
 * vencimiento si está vigente (incluido el mismo día) y a la fecha del pago si ya venció;
 * no acumula periodos.
 */
export function calcularNuevoVencimiento(p: {
  vencimiento: FechaISO;
  fechaPago: FechaISO;
  plan: DuracionPlan;
  diaPago: number;
  periodos?: number;
}): FechaISO {
  const meses = p.plan.duracionMeses;
  if (meses) return sumarMesesConDia(p.vencimiento, meses * (p.periodos ?? 1), p.diaPago);
  const vigente = diferenciaEnDias(p.fechaPago, p.vencimiento) <= 0;
  return sumarDias(vigente ? p.vencimiento : p.fechaPago, p.plan.duracionDias);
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

/**
 * Lo que resultará al dar un plan que parte en `inicio`, para mostrarlo antes de guardar: con
 * una fecha antigua (la de ingreso al gimnasio, por ejemplo) el socio quedaría debiendo.
 */
export function previsionDeAsignacion(p: { inicio: FechaISO; hoy: FechaISO; plan: DuracionPlan }): {
  vencimiento: FechaISO;
  periodos: number;
} {
  const vencimiento = vencimientoInicial(p.inicio, p.plan);
  const diaPago = diaPagoPara(p.plan, diaDe(p.inicio), vencimiento);
  return {
    vencimiento,
    periodos: periodosAdeudados({ vencimiento, hoy: p.hoy, plan: p.plan, diaPago }),
  };
}
