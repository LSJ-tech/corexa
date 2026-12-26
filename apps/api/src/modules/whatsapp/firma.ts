import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Lo que demuestra que un aviso viene de Meta. */

const FIRMA = /^sha256=([0-9a-f]{64})$/i;

/** `X-Hub-Signature-256`: HMAC-SHA256 de los bytes recibidos con el secreto de la aplicación. */
export function verificarFirmaMeta(cabecera: unknown, cuerpo: Buffer, secreto: string): boolean {
  if (typeof cabecera !== 'string') return false;
  const firma = FIRMA.exec(cabecera)?.[1];
  if (firma === undefined) return false;
  const esperada = createHmac('sha256', secreto).update(cuerpo).digest();
  return timingSafeEqual(esperada, Buffer.from(firma, 'hex'));
}

/** En tiempo constante: se comparan los resúmenes, que siempre miden lo mismo. */
export function mismaClave(recibida: unknown, esperada: string): boolean {
  if (typeof recibida !== 'string') return false;
  const resumen = (valor: string) => createHash('sha256').update(valor).digest();
  return timingSafeEqual(resumen(recibida), resumen(esperada));
}
