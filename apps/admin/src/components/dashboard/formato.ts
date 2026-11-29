import { diferenciaEnDias, formatearPesos, type FechaISO } from '@corexa/shared';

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

/** "Viernes, 27 de noviembre". */
export function fechaLarga(fecha: string): string {
  const texto = aUtc(fecha).toLocaleDateString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** "Hoy", "Mañana" o el día corto ("mié, 2 dic"). */
export function cuandoVence(vencimiento: FechaISO, hoy: FechaISO): string {
  const dias = diferenciaEnDias(vencimiento, hoy);
  if (dias === 0) return 'Hoy';
  if (dias === 1) return 'Mañana';
  return aUtc(vencimiento).toLocaleDateString('es-CL', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function plural(cantidad: number, uno: string, varios: string): string {
  return `${cantidad} ${cantidad === 1 ? uno : varios}`;
}

/** Montos cortos para el gráfico: "$3,8M", "$350k". */
export function pesosCortos(monto: number): string {
  if (monto >= 1_000_000) return `$${(monto / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (monto >= 10_000) return `$${Math.round(monto / 1000)}k`;
  return formatearPesos(monto);
}

/** Tope redondo del eje de un gráfico, nunca menor que el valor más alto. */
export function techoDelEje(maximo: number): number {
  if (maximo <= 0) return 1;
  const base = 10 ** Math.floor(Math.log10(maximo));
  const paso = [1, 2, 4, 5, 8, 10].find((n) => n * base >= maximo) ?? 10;
  return paso * base;
}
