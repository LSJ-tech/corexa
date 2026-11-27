import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Prisma 7 no lee .env por su cuenta. Las variables ya definidas (por ejemplo, las del CI
// o las que fijan los tests) tienen prioridad sobre el archivo.
const archivoEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(archivoEnv)) process.loadEnvFile(archivoEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Las migraciones siempre usan el rol dueño de las tablas, nunca el de la aplicación.
  datasource: {
    url: process.env.DATABASE_MIGRATION_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
