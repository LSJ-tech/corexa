/**
 * Seed de desarrollo: `pnpm db:seed`. Nunca corre en producción ni contra una base
 * remota (salvo que se autorice explícitamente con SEED_PERMITIR_HOST_REMOTO=si).
 */
import { hoyEnChile } from '@corexa/shared';
import { conectarBD } from '../../src/lib/db/index.js';
import { GIMNASIOS, SUPERADMIN } from './datos.js';
import { sembrar } from './sembrar.js';

const HOSTS_LOCALES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LARGO_MINIMO_SEED_PASSWORD = 12;

function leerConfiguracion(): { url: string; password: string } {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El seed nunca se ejecuta en producción (NODE_ENV=production).');
  }
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('Falta DATABASE_MIGRATION_URL (ver .env.example).');

  const host = new URL(url).hostname;
  if (!HOSTS_LOCALES.has(host) && process.env.SEED_PERMITIR_HOST_REMOTO !== 'si') {
    throw new Error(
      `El seed solo corre contra una base local y "${host}" no lo es. ` +
        'Si de verdad es una base de pruebas, define SEED_PERMITIR_HOST_REMOTO=si.',
    );
  }

  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < LARGO_MINIMO_SEED_PASSWORD) {
    throw new Error(
      `Define SEED_PASSWORD en .env (mínimo ${LARGO_MINIMO_SEED_PASSWORD} caracteres): es la contraseña de los usuarios del seed.`,
    );
  }
  return { url, password };
}

async function main(): Promise<void> {
  const { url, password } = leerConfiguracion();
  const conexion = conectarBD({ url, maxConexiones: 2 });
  try {
    const hoy = hoyEnChile();
    const resumen = await sembrar(conexion.prisma, { password, hoy });

    console.log(
      `Seed listo (hoy en Chile: ${hoy}). Contraseña de todos los usuarios: SEED_PASSWORD.`,
    );
    console.log(`  superadmin: ${SUPERADMIN.email}`);
    for (const gimnasio of GIMNASIOS) {
      console.log(
        `  ${gimnasio.nombre}: ${gimnasio.admin.email} (admin), ${gimnasio.staff.email} (staff)`,
      );
    }
    console.table(resumen.map((r) => ({ gimnasio: r.nombre, socios: r.socios, ...r.porEstado })));
  } finally {
    await conexion.cerrar();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
