import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';

// Del .env de la raíz se toman solo las variables NEXT_PUBLIC_ (públicas por diseño).
// Los secretos de la API y de la base nunca llegan al proceso del panel.
const archivoEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(archivoEnv)) {
  for (const [clave, valor] of Object.entries(parseEnv(readFileSync(archivoEnv, 'utf8')))) {
    if (clave.startsWith('NEXT_PUBLIC_') && process.env[clave] === undefined)
      process.env[clave] = valor;
  }
}

/**
 * Cabeceras de seguridad del panel. Sin `script-src`: Next.js necesita scripts en línea y una
 * política estricta requiere nonces; lo que sí se cierra es que otro sitio lo muestre dentro de
 * un marco (clickjacking), los formularios hacia otros dominios y los plugins.
 */
const CABECERAS_SEGURIDAD = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** Solo la pantalla de la entrada puede usar la cámara. */
const CABECERA_CAMARA = [
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
];

/**
 * Mi carnet, la baja de correos y la autorización de un adulto: la dirección lleva un código. No se guarda, no aparece
 * en buscadores y no viaja a otros sitios.
 */
const CABECERAS_ENLACE_PERSONAL = [
  { key: 'Cache-Control', value: 'no-store' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

/**
 * El service worker (avisos al celular) nunca se guarda en caché: el navegador debe pedirlo de
 * nuevo para enterarse de una versión nueva.
 */
const CABECERAS_SW = [
  { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
  { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Si dos reglas coinciden, manda la última.
  headers: () =>
    Promise.resolve([
      { source: '/:ruta*', headers: CABECERAS_SEGURIDAD },
      { source: '/tablet', headers: CABECERA_CAMARA },
      { source: '/sw.js', headers: CABECERAS_SW },
      { source: '/carnet/:ruta*', headers: CABECERAS_ENLACE_PERSONAL },
      { source: '/avisos-correo/:ruta*', headers: CABECERAS_ENLACE_PERSONAL },
      { source: '/firmar/:ruta*', headers: CABECERAS_ENLACE_PERSONAL },
    ]),
};

export default config;
