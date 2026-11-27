/**
 * Prepara PostgreSQL para COREXA: crea (o actualiza) los roles y las bases de datos.
 * Se puede ejecutar varias veces; deja siempre el mismo resultado.
 *
 * Roles:
 * - corexa_aplicacion (grupo, sin login): recibe los permisos que conceden las migraciones.
 * - rol de la aplicación (DATABASE_URL): miembro del grupo, sujeto a RLS, sin privilegios.
 * - rol de migraciones (DATABASE_MIGRATION_URL): dueño de las bases y de las tablas.
 *
 * Requiere DATABASE_ADMIN_URL (un rol con permiso para crear roles y bases).
 */
import pg from 'pg';

const ROL_GRUPO = 'corexa_aplicacion';
const NOMBRE_VALIDO = /^[a-z_][a-z0-9_]{0,62}$/;

interface Conexion {
  usuario: string;
  clave: string;
  base: string;
}

function leerConexion(variable: string, obligatoria: true): Conexion;
function leerConexion(variable: string, obligatoria: false): Conexion | null;
function leerConexion(variable: string, obligatoria: boolean): Conexion | null {
  const valor = process.env[variable];
  if (!valor) {
    if (obligatoria) throw new Error(`Falta la variable de entorno ${variable}.`);
    return null;
  }
  const url = new URL(valor);
  const conexion = {
    usuario: decodeURIComponent(url.username),
    clave: decodeURIComponent(url.password),
    base: decodeURIComponent(url.pathname.slice(1)),
  };
  for (const nombre of [conexion.usuario, conexion.base]) {
    if (!NOMBRE_VALIDO.test(nombre)) {
      throw new Error(`${variable}: "${nombre}" no es un nombre válido de rol o base de datos.`);
    }
  }
  if (!conexion.clave) throw new Error(`${variable} debe incluir una clave.`);
  return conexion;
}

async function existeRol(cliente: pg.Client, rol: string): Promise<boolean> {
  const resultado = await cliente.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [rol]);
  return resultado.rowCount === 1;
}

async function asegurarRol(
  cliente: pg.Client,
  rol: string,
  atributos: string,
  clave: string | null,
): Promise<void> {
  const nombre = cliente.escapeIdentifier(rol);
  const conClave = clave === null ? '' : ` PASSWORD ${cliente.escapeLiteral(clave)}`;
  const verbo = (await existeRol(cliente, rol)) ? 'ALTER' : 'CREATE';
  await cliente.query(`${verbo} ROLE ${nombre} WITH ${atributos}${conClave}`);
}

async function asegurarBase(cliente: pg.Client, base: string, duenio: string): Promise<void> {
  const existe = await cliente.query('SELECT 1 FROM pg_database WHERE datname = $1', [base]);
  const nombreBase = cliente.escapeIdentifier(base);
  const nombreDuenio = cliente.escapeIdentifier(duenio);
  if (existe.rowCount === 0) {
    await cliente.query(`CREATE DATABASE ${nombreBase} OWNER ${nombreDuenio}`);
  } else {
    await cliente.query(`ALTER DATABASE ${nombreBase} OWNER TO ${nombreDuenio}`);
  }
  await cliente.query(`REVOKE ALL ON DATABASE ${nombreBase} FROM PUBLIC`);
  await cliente.query(
    `GRANT CONNECT, TEMPORARY ON DATABASE ${nombreBase} TO ${cliente.escapeIdentifier(ROL_GRUPO)}`,
  );
}

async function main(): Promise<void> {
  const admin = process.env.DATABASE_ADMIN_URL;
  if (!admin) throw new Error('Falta la variable de entorno DATABASE_ADMIN_URL.');

  const app = leerConexion('DATABASE_URL', true);
  const migrador = leerConexion('DATABASE_MIGRATION_URL', true);
  const appTest = leerConexion('TEST_DATABASE_URL', false);
  const migradorTest = leerConexion('TEST_DATABASE_MIGRATION_URL', false);
  const shadow = leerConexion('SHADOW_DATABASE_URL', false);

  if (app.usuario === migrador.usuario) {
    throw new Error('La aplicación y las migraciones deben usar roles distintos.');
  }
  for (const extra of [appTest, migradorTest, shadow]) {
    if (extra && ![app.usuario, migrador.usuario].includes(extra.usuario)) {
      throw new Error(
        'Las URL de test y shadow deben usar los mismos roles que las de desarrollo.',
      );
    }
  }

  // El rol de migraciones crea bases temporales (shadow database) solo fuera de producción.
  const puedeCrearBases = process.env.NODE_ENV === 'production' ? 'NOCREATEDB' : 'CREATEDB';

  const cliente = new pg.Client({ connectionString: admin });
  await cliente.connect();
  try {
    await asegurarRol(
      cliente,
      ROL_GRUPO,
      'NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE',
      null,
    );
    await asegurarRol(
      cliente,
      app.usuario,
      'LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION',
      app.clave,
    );
    await cliente.query(
      `GRANT ${cliente.escapeIdentifier(ROL_GRUPO)} TO ${cliente.escapeIdentifier(app.usuario)}`,
    );
    await asegurarRol(
      cliente,
      migrador.usuario,
      `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOREPLICATION ${puedeCrearBases}`,
      migrador.clave,
    );

    const bases = new Set([
      app.base,
      migrador.base,
      appTest?.base,
      migradorTest?.base,
      shadow?.base,
    ]);
    for (const base of bases) {
      if (base) await asegurarBase(cliente, base, migrador.usuario);
    }
    console.log(`Roles y bases listos: ${[...bases].filter(Boolean).join(', ')}.`);
  } finally {
    await cliente.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
