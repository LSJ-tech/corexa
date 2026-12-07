import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de punta a punta: levantan la API contra la base de tests (corexa_test) y el
 * panel en modo desarrollo, y prueban los flujos en un navegador real. Localmente las
 * URL de la base salen del .env de la raíz; en el CI, del entorno.
 */
const archivoEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);

const PUERTO_API = 4100;
const PUERTO_PANEL = 3100;
export const URL_PANEL = `http://localhost:${String(PUERTO_PANEL)}`;
const URL_API = `http://localhost:${String(PUERTO_API)}`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: [['list']],
  globalSetup: './e2e/preparar.ts',
  use: {
    baseURL: URL_PANEL,
    locale: 'es-CL',
    timezoneId: 'America/Santiago',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'] }, testIgnore: /celular/ },
    {
      name: 'celular',
      use: { ...devices['Pixel 7'] },
      testMatch:
        /(celular|sprint-2|sprint-3|cartel|eliminar-datos-socio|solicitudes|solicitudes-planes|avisos|rut-pendiente|importacion-flexible|cambiar-plan)\.spec/,
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @corexa/api exec tsx src/server.ts',
      url: `http://127.0.0.1:${String(PUERTO_API)}/salud`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: String(PUERTO_API),
        LOG_LEVEL: 'warn',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
        JWT_ACCESS_SECRET: 'secreto-solo-para-los-tests-e2e-de-corexa',
        CORS_ORIGINS: URL_PANEL,
        // Un reintento del CI no puede quedar sin intentos de login o recuperación. La API
        // solo acepta esta variable con NODE_ENV=test.
        FACTOR_LIMITES_AUTH: '10',
        // Nunca se envía nada real, aunque el .env local diga otra cosa.
        CORREO_MODO: 'fake',
        WHATSAPP_MODO: 'fake',
      },
    },
    {
      command: `pnpm exec next dev --port ${String(PUERTO_PANEL)}`,
      url: `${URL_PANEL}/login`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { NEXT_PUBLIC_API_URL: URL_API, NEXT_TELEMETRY_DISABLED: '1' },
    },
  ],
});
