/**
 * Fechas de negocio (vencimientos, inicio de membresías, fechas de pago): días
 * calendario sin hora, en formato "AAAA-MM-DD". Se calculan sin zona horaria para
 * que los cambios de horario de Chile nunca corran un día. "Hoy" siempre es el día
 * en Chile, sin importar la zona horaria del servidor.
 */
export type FechaISO = string & { readonly __marca: 'FechaISO' };

export const ZONA_HORARIA_CHILE = 'America/Santiago';

const MS_POR_DIA = 86_400_000;
const ANIO_MINIMO = 1900;
const ANIO_MAXIMO = 2100;
const FORMATO_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMATO_CHILENO = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/;

const formateadorChile = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA_CHILE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const formateadorHora = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA_HORARIA_CHILE,
  hour: '2-digit',
  hourCycle: 'h23',
});

function dosDigitos(valor: number): string {
  return String(valor).padStart(2, '0');
}

/** Formatea un instante usando sus componentes UTC (la medianoche UTC representa el día). */
function aFechaISO(instante: Date): FechaISO {
  const anio = String(instante.getUTCFullYear()).padStart(4, '0');
  return `${anio}-${dosDigitos(instante.getUTCMonth() + 1)}-${dosDigitos(instante.getUTCDate())}` as FechaISO;
}

function construir(anio: number, mes: number, dia: number): FechaISO | null {
  if (anio < ANIO_MINIMO || anio > ANIO_MAXIMO) return null;
  const instante = new Date(Date.UTC(anio, mes - 1, dia));
  const coincide =
    instante.getUTCFullYear() === anio &&
    instante.getUTCMonth() === mes - 1 &&
    instante.getUTCDate() === dia;
  return coincide ? aFechaISO(instante) : null;
}

function milisegundosUTC(fecha: FechaISO): number {
  const [anio = 0, mes = 0, dia = 0] = fecha.split('-').map(Number);
  return Date.UTC(anio, mes - 1, dia);
}

/** Valida una fecha "AAAA-MM-DD" (entre 1900 y 2100). Devuelve null si no existe. */
export function parsearFechaISO(valor: string): FechaISO | null {
  const partes = FORMATO_ISO.exec(valor);
  if (!partes) return null;
  return construir(Number(partes[1]), Number(partes[2]), Number(partes[3]));
}

/** Lee una fecha escrita como "dd-mm-aaaa" o "dd/mm/aaaa". Devuelve null si no existe. */
export function parsearFechaChilena(texto: string): FechaISO | null {
  const partes = FORMATO_CHILENO.exec(texto.trim());
  if (!partes) return null;
  return construir(Number(partes[4]), Number(partes[3]), Number(partes[1]));
}

/** El día de hoy en Chile. */
export function hoyEnChile(ahora: Date = new Date()): FechaISO {
  const partes = formateadorChile.formatToParts(ahora);
  const valor = (tipo: Intl.DateTimeFormatPartTypes) =>
    Number(partes.find((parte) => parte.type === tipo)?.value);
  const hoy = construir(valor('year'), valor('month'), valor('day'));
  if (hoy === null) throw new RangeError('No se pudo calcular la fecha de hoy en Chile.');
  return hoy;
}

/** La hora del día (0 a 23) en Chile, con su cambio de horario. */
export function horaEnChile(ahora: Date): number {
  return Number(formateadorHora.format(ahora));
}

/** Suma (o resta, con un número negativo) días calendario. */
export function sumarDias(fecha: FechaISO, dias: number): FechaISO {
  if (!Number.isInteger(dias)) throw new RangeError('Los días deben ser un número entero.');
  return aFechaISO(new Date(milisegundosUTC(fecha) + dias * MS_POR_DIA));
}

/**
 * Días calendario entre dos fechas: `fecha − referencia`. Por ejemplo,
 * `diferenciaEnDias(vencimiento, hoy)` es positivo si el vencimiento aún no llega.
 */
export function diferenciaEnDias(fecha: FechaISO, referencia: FechaISO): number {
  return Math.round((milisegundosUTC(fecha) - milisegundosUTC(referencia)) / MS_POR_DIA);
}

/** Fecha para mostrar: "dd-mm-aaaa". */
export function formatearFecha(fecha: FechaISO): string {
  const [anio, mes, dia] = fecha.split('-');
  return `${dia ?? ''}-${mes ?? ''}-${anio ?? ''}`;
}

/** Fecha para una columna `date` de PostgreSQL (Prisma la espera como medianoche UTC). */
export function fechaADate(fecha: FechaISO): Date {
  return new Date(milisegundosUTC(fecha));
}

/** Lee una columna `date` que Prisma entrega como medianoche UTC. */
export function dateAFecha(instante: Date): FechaISO {
  if (Number.isNaN(instante.getTime())) throw new RangeError('La fecha no es válida.');
  const esMedianocheUTC =
    instante.getUTCHours() === 0 &&
    instante.getUTCMinutes() === 0 &&
    instante.getUTCSeconds() === 0 &&
    instante.getUTCMilliseconds() === 0;
  if (!esMedianocheUTC) {
    throw new RangeError('Se esperaba una fecha sin hora (medianoche UTC).');
  }
  return aFechaISO(instante);
}
