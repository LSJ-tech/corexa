/**
 * Arranque en Render: crea el superadmin inicial si la base no tiene ninguno.
 * Variables: DATABASE_MIGRATION_URL (rol dueño), SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD_INICIAL y
 * SUPERADMIN_NOMBRE (opcional). Si ya hay un superadmin, no usa ni exige las demás.
 */
import { conectarBD } from '../../src/lib/db/index.js';
import { crearSuperadminInicial } from '../../src/modules/usuarios/superadmin-inicial.js';

async function main(): Promise<void> {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('Falta la variable de entorno DATABASE_MIGRATION_URL.');

  const bd = conectarBD({ url, maxConexiones: 1 });
  try {
    const resultado = await bd.prisma.$transaction((tx) =>
      crearSuperadminInicial(tx, {
        email: process.env.SUPERADMIN_EMAIL ?? '',
        nombre: process.env.SUPERADMIN_NOMBRE || 'Superadmin',
        password: process.env.SUPERADMIN_PASSWORD_INICIAL ?? '',
      }),
    );
    // Sin el correo ni la clave: los logs de Render no deben tenerlos.
    console.log(
      resultado === 'creado'
        ? 'Superadmin inicial: creado (debe cambiar la contraseña al entrar).'
        : 'Superadmin inicial: ya existía, sin cambios.',
    );
  } finally {
    await bd.cerrar();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
