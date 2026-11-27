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

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;
