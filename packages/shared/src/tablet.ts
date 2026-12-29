/** Reglas de la tablet de entrada que se comparten y se prueban sin navegador (diseño 2026-12-29). */
import { horaEnChile } from './fechas.js';

/** Sin los caracteres que se confunden: 0 y O; 1, I y L. */
export const ALFABETO_ACTIVACION = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const LARGO_ACTIVACION = 8;
export const MINUTOS_ACTIVACION = 10;
/** Distinto del QR del socio (`CXA1:`): uno nunca se toma por el otro. */
export const PREFIJO_ACTIVACION = 'CXT1:';
export const HORAS_ENTRE_RECARGAS = 12;

const FORMATO_ACTIVACION = new RegExp(`^[${ALFABETO_ACTIVACION}]{${LARGO_ACTIVACION}}$`);
/** De las 03:00 a las 04:59 de Chile el gimnasio está cerrado. */
const HORAS_DE_RECARGA: ReadonlySet<number> = new Set([3, 4]);
const MS_POR_HORA = 3_600_000;

/** El código como va a la base, aceptando guion, espacios y minúsculas; o null. */
export function normalizarCodigoActivacion(texto: string): string | null {
  const codigo = texto.replaceAll(/[\s-]/g, '').toUpperCase();
  return FORMATO_ACTIVACION.test(codigo) ? codigo : null;
}

/** En dos mitades, para leerlo y escribirlo: `K7QM-4XNP`. */
export function formatearCodigoActivacion(codigo: string): string {
  const mitad = LARGO_ACTIVACION / 2;
  return `${codigo.slice(0, mitad)}-${codigo.slice(mitad)}`;
}

/** El texto del QR de activación. */
export const contenidoActivacion = (codigo: string): string => `${PREFIJO_ACTIVACION}${codigo}`;

/** El código de un QR de activación, o null si es otra cosa. */
export function codigoDeActivacion(texto: string): string | null {
  if (!texto.startsWith(PREFIJO_ACTIVACION)) return null;
  return normalizarCodigoActivacion(texto.slice(PREFIJO_ACTIVACION.length));
}

/**
 * A pantalla completa no hay botón para recargar: la página se recarga sola cuando lleva 12 horas
 * o más abierta, de madrugada o al volver a la vista.
 */
export function tocaRecargar(p: { cargadaEn: Date; ahora: Date; volvio: boolean }): boolean {
  const horasAbierta = (p.ahora.getTime() - p.cargadaEn.getTime()) / MS_POR_HORA;
  if (horasAbierta < HORAS_ENTRE_RECARGAS) return false;
  return p.volvio || HORAS_DE_RECARGA.has(horaEnChile(p.ahora));
}
