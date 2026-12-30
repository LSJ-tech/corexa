import { agruparMiles } from './internos/miles.js';

/**
 * RUT normalizado: cuerpo sin puntos ni ceros a la izquierda, guion y dígito
 * verificador en mayúscula. Ejemplo: "12345678-5". Es la forma que se guarda.
 */
export type Rut = string & { readonly __marca: 'Rut' };

const CARACTERES_PERMITIDOS = /^[\dkK.\s-]+$/;
const CUERPO_Y_DIGITO = /^(\d{1,9})([\dK])$/;

/** Dígito verificador (módulo 11) de un cuerpo de RUT con solo dígitos. */
export function calcularDigitoVerificador(cuerpo: string): string {
  if (!/^\d+$/.test(cuerpo)) {
    throw new RangeError('El cuerpo del RUT debe tener solo dígitos.');
  }
  let suma = 0;
  let factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo.charAt(i)) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resultado = 11 - (suma % 11);
  if (resultado === 11) return '0';
  if (resultado === 10) return 'K';
  return String(resultado);
}

/**
 * Valida y normaliza un RUT escrito con o sin puntos, espacios o guion, y con "k"
 * minúscula o mayúscula. Devuelve null si el formato o el dígito verificador no son válidos.
 */
export function normalizarRut(valor: string): Rut | null {
  const texto = valor.trim();
  if (!CARACTERES_PERMITIDOS.test(texto)) return null;

  // Si hay guion, solo puede haber uno y debe ir justo antes del dígito verificador.
  const guion = texto.indexOf('-');
  if (guion !== -1 && (guion !== texto.length - 2 || texto.lastIndexOf('-') !== guion)) {
    return null;
  }

  const limpio = texto
    .replaceAll(/[.\s-]/g, '')
    .toUpperCase()
    .replace(/^0+/, '');
  const partes = CUERPO_Y_DIGITO.exec(limpio);
  const cuerpo = partes?.[1];
  const digito = partes?.[2];
  if (cuerpo === undefined || digito === undefined) return null;
  if (calcularDigitoVerificador(cuerpo) !== digito) return null;

  return `${cuerpo}-${digito}` as Rut;
}

export function esRutValido(valor: string): boolean {
  return normalizarRut(valor) !== null;
}

/**
 * Nota para el campo del RUT: con 9 cifras es válido, pero es tan poco común que puede ser una
 * cifra de más. Devuelve undefined en cualquier otro caso.
 */
export function avisoDeRutLargo(valor: string): string | undefined {
  const cuerpo = normalizarRut(valor)?.split('-')[0];
  return cuerpo?.length === 9 ? 'Tiene 9 cifras: revisa que esté bien escrito.' : undefined;
}

/** RUT para mostrar: "12.345.678-5". Si no es un RUT válido, lo devuelve tal como viene. */
export function formatearRut(valor: string): string {
  const rut = normalizarRut(valor);
  if (rut === null) return valor;
  const [cuerpo = '', digito = ''] = rut.split('-');
  return `${agruparMiles(Number(cuerpo))}-${digito}`;
}

/** Compara dos RUT sin depender del formato. Dos RUT inválidos nunca son iguales. */
export function mismoRut(a: string, b: string): boolean {
  const rutA = normalizarRut(a);
  return rutA !== null && rutA === normalizarRut(b);
}
