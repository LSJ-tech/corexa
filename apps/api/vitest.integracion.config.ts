import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Localmente las URL de la base de tests vienen del .env de la raíz; en el CI, del entorno.
const archivoEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);

/**
 * Tests de integración contra PostgreSQL real. Antes de correr, la base de tests se
 * borra y se recrea aplicando todas las migraciones desde cero.
 */
export default defineConfig({
  test: {
    include: ['tests/integracion/**/*.test.ts'],
    globalSetup: ['tests/setup/base-de-test.ts'],
    // Los archivos comparten la base de tests: corren uno tras otro.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
