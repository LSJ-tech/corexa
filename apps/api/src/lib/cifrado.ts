import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Cifrado simétrico de credenciales guardadas en la base (los tokens de Mercado Pago de cada
 * gimnasio). AES-256-GCM con IV aleatorio de 12 bytes; el resultado es
 * `v1.<iv>.<tag>.<datos>` en base64url. Los errores nunca incluyen el texto ni la clave.
 */
const VERSION = 'v1';
const LARGO_CLAVE = 32;
const LARGO_IV = 12;
const LARGO_TAG = 16;

function leerClave(claveBase64: string): Buffer {
  const clave = Buffer.from(claveBase64, 'base64');
  if (clave.length !== LARGO_CLAVE) {
    throw new Error('La clave de cifrado debe medir 32 bytes en base64');
  }
  return clave;
}

export function cifrar(texto: string, claveBase64: string): string {
  const clave = leerClave(claveBase64);
  const iv = randomBytes(LARGO_IV);
  const cifrador = createCipheriv('aes-256-gcm', clave, iv);
  const datos = Buffer.concat([cifrador.update(texto, 'utf8'), cifrador.final()]);
  return [VERSION, iv, cifrador.getAuthTag(), datos].map(codificar).join('.');
}

export function descifrar(cifrado: string, claveBase64: string): string {
  const clave = leerClave(claveBase64);
  const partes = cifrado.split('.');
  if (partes.length !== 4 || partes[0] !== VERSION) {
    throw new Error('El dato cifrado no tiene un formato válido');
  }
  const iv = Buffer.from(partes[1] ?? '', 'base64url');
  const tag = Buffer.from(partes[2] ?? '', 'base64url');
  const datos = Buffer.from(partes[3] ?? '', 'base64url');
  if (iv.length !== LARGO_IV || tag.length !== LARGO_TAG) {
    throw new Error('El dato cifrado no tiene un formato válido');
  }
  try {
    const descifrador = createDecipheriv('aes-256-gcm', clave, iv);
    descifrador.setAuthTag(tag);
    return Buffer.concat([descifrador.update(datos), descifrador.final()]).toString('utf8');
  } catch {
    // El mensaje de Node no revela nada útil y no debe arrastrar datos.
    throw new Error('No se pudo descifrar: dato alterado o clave distinta');
  }
}

function codificar(parte: string | Buffer): string {
  return typeof parte === 'string' ? parte : parte.toString('base64url');
}
