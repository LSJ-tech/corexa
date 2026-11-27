import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * Borra y recrea la base de tests aplicando todas las migraciones desde cero, con el
 * rol de migraciones. Así cada corrida prueba también que las migraciones funcionan
 * sobre una base vacía.
 */
export default function prepararBaseDeTest(): void {
  const url = process.env.TEST_DATABASE_MIGRATION_URL;
  if (!url) {
    throw new Error('Falta TEST_DATABASE_MIGRATION_URL (ver .env.example).');
  }
  // Protección: nunca resetear una base que no sea de tests.
  const base = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!base.includes('test')) {
    throw new Error(
      `Por seguridad, la base de tests debe tener "test" en su nombre (es "${base}").`,
    );
  }

  const require = createRequire(import.meta.url);
  const cliPrisma = require.resolve('prisma/build/index.js');
  execFileSync(process.execPath, [cliPrisma, 'migrate', 'reset', '--force'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, DATABASE_MIGRATION_URL: url },
    stdio: 'pipe',
  });
}
