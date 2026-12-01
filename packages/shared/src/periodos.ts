import type { FechaISO } from './fechas.js';

/** Períodos mensuales sobre fechas `AAAA-MM-DD`, calculados en UTC para no correr un día. */

function partes(fecha: FechaISO): [number, number, number] {
  const [anio, mes, dia] = fecha.split('-').map(Number) as [number, number, number];
  return [anio, mes, dia];
}

function aFecha(milisegundos: number): FechaISO {
  return new Date(milisegundos).toISOString().slice(0, 10) as FechaISO;
}

export function primerDiaDelMes(fecha: FechaISO): FechaISO {
  const [anio, mes] = partes(fecha);
  return aFecha(Date.UTC(anio, mes - 1, 1));
}

/** Primer día del mes que está `meses` antes o después del de `fecha`. */
export function sumarMeses(fecha: FechaISO, meses: number): FechaISO {
  const [anio, mes] = partes(fecha);
  return aFecha(Date.UTC(anio, mes - 1 + meses, 1));
}

export function diaDe(fecha: FechaISO): number {
  return partes(fecha)[2];
}

/** El día `dia` de un mes (1 a 12, o fuera de rango); si el mes no lo tiene, su último día. */
export function fechaConDia(anio: number, mes: number, dia: number): FechaISO {
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return aFecha(Date.UTC(anio, mes - 1, Math.min(dia, ultimo)));
}

/** El día `dia` del mes que está `meses` antes o después del de `fecha`. */
export function sumarMesesConDia(fecha: FechaISO, meses: number, dia: number): FechaISO {
  const [anio, mes] = partes(fecha);
  return fechaConDia(anio, mes + meses, dia);
}

/** El mismo número de día del mes anterior; si ese mes no lo tiene, su último día. */
export function mismoDiaDelMesAnterior(fecha: FechaISO): FechaISO {
  const [anio, mes, dia] = partes(fecha);
  const ultimoDelAnterior = new Date(Date.UTC(anio, mes - 1, 0)).getUTCDate();
  return aFecha(Date.UTC(anio, mes - 2, Math.min(dia, ultimoDelAnterior)));
}

/** Variación en % con un decimal, o null si no hay contra qué comparar. */
export function variacionPorcentual(actual: number, anterior: number): number | null {
  if (anterior === 0) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

/** El lunes de la semana de `fecha` (la semana va de lunes a domingo). */
export function lunesDe(fecha: FechaISO): FechaISO {
  const [anio, mes, dia] = partes(fecha);
  const desdeLunes = (new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay() + 6) % 7;
  return aFecha(Date.UTC(anio, mes - 1, dia - desdeLunes));
}

/** Días distintos de la semana de `hoy` en que hubo algún ingreso. */
export function diasVisitadosEnLaSemana(fechas: readonly FechaISO[], hoy: FechaISO): number {
  const lunes = lunesDe(hoy);
  return new Set(fechas.filter((fecha) => fecha >= lunes && fecha <= hoy)).size;
}
