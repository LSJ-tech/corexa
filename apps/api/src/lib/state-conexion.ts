/**
 * El `state` con que se va a conectar una cuenta externa (Mercado Pago o WhatsApp) y se vuelve:
 * firmado, de un solo uso y atado a su ámbito, para que el de una conexión no sirva en otra.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Cuánto sirve el `state` de una conexión en curso. */
export const MINUTOS_VIGENCIA_STATE = 10;
const MS_POR_MINUTO = 60_000;

const camposState = {
  u: z.uuid(),
  /** Hasta cuándo sirve, en milisegundos desde 1970. */
  e: z.number().int(),
  /** Número al azar de un solo uso: su hash queda en la cuenta que se está conectando. */
  n: z.string().min(16).max(64),
};
/**
 * `ambito` dice qué cuenta se conecta: la de Mercado Pago de un gimnasio o la de la plataforma
 * (sin gimnasio), o el WhatsApp de un gimnasio.
 */
const esquemaCargaState = z.discriminatedUnion('ambito', [
  z.object({ ambito: z.literal('gimnasio'), g: z.uuid(), ...camposState }),
  z.object({ ambito: z.literal('whatsapp'), g: z.uuid(), ...camposState }),
  z.object({ ambito: z.literal('corexa'), ...camposState }),
]);

/** Para quién es la conexión. */
export type DestinoState =
  | { ambito: 'gimnasio'; gimnasioId: string }
  | { ambito: 'whatsapp'; gimnasioId: string }
  | { ambito: 'corexa'; gimnasioId: null };

export type DatosState = DestinoState & { usuarioId: string; nonce: string };

export const hashDeNonce = (nonce: string): string =>
  createHash('sha256').update(nonce).digest('hex');

/** La firma lleva un prefijo propio: la misma clave firma también los tokens de sesión. */
function firmar(carga: string, secreto: string): Buffer {
  return createHmac('sha256', secreto).update(`mp-state.v1.${carga}`).digest();
}

/** `state` firmado, atado al ámbito (y su gimnasio) y al usuario que inicia la conexión. */
export function crearState(
  datos: DestinoState & { usuarioId: string },
  secreto: string,
  ahora: Date,
): { state: string; hash: string; expira: Date } {
  const nonce = randomBytes(24).toString('base64url');
  const expira = new Date(ahora.getTime() + MINUTOS_VIGENCIA_STATE * MS_POR_MINUTO);
  const carga = Buffer.from(
    JSON.stringify({
      ambito: datos.ambito,
      ...(datos.ambito === 'corexa' ? {} : { g: datos.gimnasioId }),
      u: datos.usuarioId,
      e: expira.getTime(),
      n: nonce,
    }),
  ).toString('base64url');
  const firma = firmar(carga, secreto).toString('base64url');
  return { state: `${carga}.${firma}`, hash: hashDeNonce(nonce), expira };
}

/** Los datos del `state` si la firma es válida y no venció; `null` en cualquier otro caso. */
export function leerState(state: string, secreto: string, ahora: Date): DatosState | null {
  const partes = state.split('.');
  if (partes.length !== 2) return null;
  const [carga = '', firma = ''] = partes;
  const esperada = firmar(carga, secreto);
  const recibida = Buffer.from(firma, 'base64url');
  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
  let contenido: unknown;
  try {
    contenido = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const datos = esquemaCargaState.safeParse(contenido);
  if (!datos.success || datos.data.e <= ahora.getTime()) return null;
  const { u: usuarioId, n: nonce } = datos.data;
  if (datos.data.ambito === 'corexa') {
    return { ambito: 'corexa', gimnasioId: null, usuarioId, nonce };
  }
  return { ambito: datos.data.ambito, gimnasioId: datos.data.g, usuarioId, nonce };
}
