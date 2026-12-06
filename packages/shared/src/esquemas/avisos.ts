import { z } from 'zod';

/**
 * Avisos al celular (diseño 2026-12-05, etapa 2). El navegador entrega la dirección de un
 * servicio de push y el servidor le hace una petición HTTPS: por eso solo se aceptan los
 * servicios conocidos (defensa contra SSRF), nunca una dirección cualquiera.
 */

/** Servicios de push de los navegadores. Un host que empieza con "." acepta sus subdominios. */
export const HOSTS_PUSH = [
  'fcm.googleapis.com',
  '.push.apple.com',
  'updates.push.services.mozilla.com',
  '.notify.windows.com',
] as const;

function hostPermitido(host: string): boolean {
  return HOSTS_PUSH.some((permitido) =>
    permitido.startsWith('.') ? host.endsWith(permitido) : host === permitido,
  );
}

/** HTTPS, sin credenciales ni puerto, y de un servicio de push conocido. */
export function esEndpointDePush(valor: string): boolean {
  if (!URL.canParse(valor)) return false;
  const url = new URL(valor);
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    hostPermitido(url.hostname)
  );
}

const base64url = (largoMinimo: number, largoMaximo: number) =>
  z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${String(largoMinimo)},${String(largoMaximo)}}$`), {
    error: 'Clave de aviso inválida.',
  });

/** Lo que entrega `PushManager.subscribe()` en el navegador, más un nombre opcional del aparato. */
export const esquemaSuscripcionPush = z.strictObject({
  endpoint: z
    .url({ error: 'Dirección de aviso inválida.' })
    .max(2048)
    .refine(esEndpointDePush, { error: 'Este navegador no es compatible con los avisos.' }),
  claves: z.strictObject({
    p256dh: base64url(80, 100),
    auth: base64url(16, 32),
  }),
  aparato: z.string().trim().max(80).optional(),
});
export type SuscripcionPush = z.infer<typeof esquemaSuscripcionPush>;

/** La baja no valida el servicio: debe poder dar de baja cualquier aparato propio. */
export const esquemaBajaPush = z.strictObject({ endpoint: z.string().max(2048) });
export type BajaPush = z.infer<typeof esquemaBajaPush>;

/** La clave pública VAPID la entrega la API; sin ella (avisos apagados) el panel no ofrece activarlos. */
export const esquemaClavePush = z.object({
  disponible: z.boolean(),
  clave: z.string().nullable(),
});
export type ClavePush = z.infer<typeof esquemaClavePush>;

/**
 * Texto fijo del aviso de una solicitud nueva. Nunca lleva nombre, monto, RUT ni motivo: el
 * aviso se ve con el celular bloqueado.
 */
export const AVISO_SOLICITUD = {
  titulo: 'COREXA Gym',
  cuerpo: 'Hay una solicitud por aprobar',
  ruta: '/solicitudes',
  etiqueta: 'solicitudes',
} as const;
