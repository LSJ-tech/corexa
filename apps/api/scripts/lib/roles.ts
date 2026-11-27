/**
 * Roles de PostgreSQL de COREXA. Los usan `preparar-bd.ts` (Docker, CI) y
 * `render/preparar-roles.ts` (Render), para que ambos dejen exactamente los mismos atributos.
 */
import type pg from 'pg';

/** Grupo sin login que recibe los permisos que conceden las migraciones. */
export const ROL_GRUPO = 'corexa_aplicacion';

export const ATRIBUTOS_GRUPO = 'NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';

/** Rol de la aplicación: sujeto a RLS y sin ningún privilegio propio. */
export const ATRIBUTOS_APLICACION =
  'LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';

export async function existeRol(cliente: pg.Client, rol: string): Promise<boolean> {
  const resultado = await cliente.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [rol]);
  return resultado.rowCount === 1;
}

/** Crea el rol o, si ya existe, le vuelve a fijar los atributos y la clave. */
export async function asegurarRol(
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

/**
 * Variante para un dueño con CREATEROLE que no es superusuario (Render). Desde PostgreSQL 16
 * ese usuario no puede volver a fijar NOSUPERUSER, NOBYPASSRLS, etc. con ALTER ROLE. Si el rol
 * ya existe, se exige que no tenga ningún privilegio peligroso y solo se actualiza la clave.
 */
export async function asegurarRolSinPrivilegios(
  cliente: pg.Client,
  rol: string,
  atributos: string,
  clave: string | null,
): Promise<void> {
  const nombre = cliente.escapeIdentifier(rol);
  const { rows } = await cliente.query<{ peligroso: boolean }>(
    `SELECT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) AS peligroso
     FROM pg_roles WHERE rolname = $1`,
    [rol],
  );
  const existente = rows[0];
  if (!existente) {
    const conClave = clave === null ? '' : ` PASSWORD ${cliente.escapeLiteral(clave)}`;
    await cliente.query(`CREATE ROLE ${nombre} WITH ${atributos}${conClave}`);
    return;
  }
  if (existente.peligroso) {
    throw new Error(`El rol ${rol} ya existe con privilegios que permiten saltarse RLS.`);
  }
  if (clave !== null) {
    await cliente.query(`ALTER ROLE ${nombre} WITH PASSWORD ${cliente.escapeLiteral(clave)}`);
  }
}

type AsegurarRol = typeof asegurarRol;

/** Crea el grupo y el rol de la aplicación, y deja al rol dentro del grupo. */
export async function asegurarRolesDeAplicacion(
  cliente: pg.Client,
  usuarioAplicacion: string,
  claveAplicacion: string,
  asegurar: AsegurarRol = asegurarRol,
): Promise<void> {
  await asegurar(cliente, ROL_GRUPO, ATRIBUTOS_GRUPO, null);
  await asegurar(cliente, usuarioAplicacion, ATRIBUTOS_APLICACION, claveAplicacion);
  await cliente.query(
    `GRANT ${cliente.escapeIdentifier(ROL_GRUPO)} TO ${cliente.escapeIdentifier(usuarioAplicacion)}`,
  );
}
