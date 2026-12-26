import { CODIGOS_ERROR } from '@corexa/shared';
import { conflicto, ErrorApp } from '../../lib/errores.js';
import { ErrorProveedorWhatsapp } from './errores.js';
import type { NumeroWhatsapp, ProveedorWhatsapp } from './proveedor.js';

/**
 * Lo que se habla con Meta al conectar un número, siempre fuera de toda transacción. Cada falla
 * sale como un mensaje que dice qué hacer, sin el texto de Meta.
 */

/** Códigos del registro de un número que el administrador puede resolver. */
const REGISTRO: ReadonlyMap<number, string> = new Map([
  [
    133005,
    'Ese número tiene un PIN de verificación en dos pasos que no conocemos. Desactívala en el administrador de WhatsApp de Meta y vuelve a conectar.',
  ],
  [133008, 'Meta recibió demasiados intentos de PIN. Espera un rato y vuelve a conectar.'],
  [133009, 'Meta recibió demasiados intentos de PIN. Espera un rato y vuelve a conectar.'],
  [133015, 'Meta todavía está borrando ese número. Espera unos minutos y vuelve a conectar.'],
  [133016, 'Meta bloqueó el registro de ese número por demasiados intentos. Espera 72 horas.'],
]);

export function errorDeMeta(error: unknown): unknown {
  if (!(error instanceof ErrorProveedorWhatsapp)) return error;
  const conocido = error.codigo === null ? undefined : REGISTRO.get(error.codigo);
  if (conocido !== undefined) return conflicto(conocido);
  if (error.tipo === 'dudoso' || error.tipo === 'ritmo') {
    return new ErrorApp(
      502,
      CODIGOS_ERROR.ERROR_INTERNO,
      'Meta no respondió. Intenta de nuevo en unos minutos.',
    );
  }
  return new ErrorApp(
    400,
    CODIGOS_ERROR.SOLICITUD_INVALIDA,
    'Meta no aceptó la conexión de WhatsApp. Vuelve a intentarlo.',
  );
}

export async function conMeta<T>(llamada: () => Promise<T>): Promise<T> {
  try {
    return await llamada();
  } catch (error) {
    throw errorDeMeta(error);
  }
}

/**
 * Canjea el código y busca el número elegido en la cuenta. Rechaza, antes de registrar nada, el
 * que no es de esa cuenta y el que está en WhatsApp Business del celular.
 */
export async function leerNumeroElegido(
  proveedor: ProveedorWhatsapp,
  p: { code: string; wabaId: string; phoneNumberId: string },
): Promise<{ token: string; numero: NumeroWhatsapp }> {
  const token = await conMeta(() => proveedor.canjearCodigo(p.code));
  const numeros = await conMeta(() => proveedor.numerosDeLaCuenta(token, p.wabaId));
  const numero = numeros.find(({ id }) => id === p.phoneNumberId);
  if (numero === undefined) {
    throw new ErrorApp(
      400,
      CODIGOS_ERROR.SOLICITUD_INVALIDA,
      'Ese número no es de esa cuenta de WhatsApp. Vuelve a intentarlo.',
    );
  }
  // Solo se pregunta por el elegido: otro de la cuenta no debe impedir la conexión.
  if (await conMeta(() => proveedor.estaEnAppDelCelular(token, numero.id))) {
    throw conflicto(
      'Ese número ya se usa en WhatsApp Business del celular. Conecta un número que sea solo para los avisos.',
    );
  }
  return { token, numero };
}

/** Registra el número y pide los avisos de entrega de su cuenta. */
export async function activarNumero(
  proveedor: ProveedorWhatsapp,
  p: { token: string; wabaId: string; phoneNumberId: string; pin: string },
): Promise<void> {
  await conMeta(() => proveedor.registrarNumero(p.token, p.phoneNumberId, p.pin));
  await conMeta(() => proveedor.suscribir(p.token, p.wabaId));
}
