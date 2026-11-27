/**
 * Arranque en Render, antes de las migraciones: con el usuario dueño de la base (el que crea
 * Render), crea o actualiza el grupo `corexa_aplicacion` y el rol `corexa_app`, sujeto a RLS,
 * con la clave de DATABASE_APP_PASSWORD. Se puede ejecutar en cada arranque.
 *
 * No revoca nada a PUBLIC: no se tocan permisos que Render pueda necesitar en su base.
 */
import pg from 'pg';
import { USUARIO_APLICACION_RENDER } from '../../src/config/env.js';
import { asegurarRolesDeAplicacion, asegurarRolSinPrivilegios, ROL_GRUPO } from '../lib/roles.js';

function variable(nombre: string): string {
  const valor = process.env[nombre];
  if (!valor) throw new Error(`Falta la variable de entorno ${nombre}.`);
  return valor;
}

async function main(): Promise<void> {
  const url = variable('DATABASE_MIGRATION_URL');
  const clave = variable('DATABASE_APP_PASSWORD');

  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  try {
    const { rows } = await cliente.query<{
      puedeCrearRoles: boolean;
      usuario: string;
      base: string;
    }>(
      `SELECT rolcreaterole AS "puedeCrearRoles", current_user::text AS usuario,
              current_database()::text AS base
       FROM pg_roles WHERE rolname = current_user`,
    );
    const estado = rows[0];
    if (estado?.puedeCrearRoles !== true) {
      throw new Error(
        'El usuario de la base no puede crear roles (CREATEROLE): COREXA no puede crear su rol sujeto a RLS.',
      );
    }
    if (estado.usuario === USUARIO_APLICACION_RENDER) {
      throw new Error(`DATABASE_MIGRATION_URL no puede usar el rol ${USUARIO_APLICACION_RENDER}.`);
    }

    await asegurarRolesDeAplicacion(
      cliente,
      USUARIO_APLICACION_RENDER,
      clave,
      asegurarRolSinPrivilegios,
    );
    await cliente.query(
      `GRANT CONNECT, TEMPORARY ON DATABASE ${cliente.escapeIdentifier(estado.base)} TO ${cliente.escapeIdentifier(ROL_GRUPO)}`,
    );
    console.log(`Roles listos: ${ROL_GRUPO} y ${USUARIO_APLICACION_RENDER}.`);
  } finally {
    await cliente.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
