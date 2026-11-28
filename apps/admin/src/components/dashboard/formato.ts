import { formatearPesos, type FechaISO } from '@corexa/shared';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function aUtc(fecha: string): Date {
  return new Date(`${fecha}T00:00:00Z`);
}

/** "Nov" para "2026-11-01". */
export function mesCorto(fecha: string): string {
  return MESES[aUtc(fecha).getUTCMonth()] ?? '';
}

/** "noviembre" para "2026-11-27". */
export function nombreDeMes(fecha: string): string {
  return aUtc(fecha).toLocaleDateString('es-CL', { month: 'long', timeZone: 'UTC' });
}

/** "viernes, 27 de noviembre". */
export function fechaLarga(fecha: FechaISO | string): string {
  return aUtc(fecha).toLocaleDateString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

/** Montos cortos para el gráfico: "$3,8M", "$350k". */
export function pesosCortos(monto: number): string {
  if (monto >= 1_000_000) return `$${(monto / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (monto >= 10_000) return `$${Math.round(monto / 1000)}k`;
  return formatearPesos(monto);
}
