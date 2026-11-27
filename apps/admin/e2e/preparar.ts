import { execSync } from 'node:child_process';
import { PASSWORD_SEED_E2E } from './datos';

/**
 * Antes de los E2E: aplica las migraciones pendientes y carga el seed en la base de
 * tests. No la resetea: el seed solo reemplaza sus propios datos y cada test crea datos
 * únicos, así que los tests pueden repetirse.
 */
export default function preparar(): void {
  const url = process.env.TEST_DATABASE_MIGRATION_URL;
  if (url === undefined || url === '')
    throw new Error('Falta TEST_DATABASE_MIGRATION_URL (ver .env.example).');
  const base = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!base.includes('test')) {
    throw new Error(`Por seguridad, los E2E solo corren contra una base de tests (es "${base}").`);
  }

  const env = { ...process.env, DATABASE_MIGRATION_URL: url, SEED_PASSWORD: PASSWORD_SEED_E2E };
  execSync('pnpm --filter @corexa/api db:migrate', { env, stdio: 'pipe' });
  execSync('pnpm --filter @corexa/api db:seed', { env, stdio: 'pipe' });
}
