import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * Deja la base de tests sin datos del proveedor ni aceptaciones, para que el E2E de los términos
 * se pueda repetir y no bloquee a los demás (el ajuste es global). Usa el rol de migraciones,
 * porque la aplicación no puede borrar esas filas. Solo contra una base de tests.
 */

interface Cliente {
  connect(): Promise<void>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
}

type ClaseCliente = new (opciones: { connectionString: string }) => Cliente;

const requerirDeLaApi = createRequire(
  fileURLToPath(new URL('../../api/package.json', import.meta.url)),
);

export async function restablecerTerminos(): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se restablece una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    await cliente.query('DELETE FROM aceptaciones_terminos');
    await cliente.query("DELETE FROM ajustes_plataforma WHERE clave = 'datos_proveedor'");
  } finally {
    await cliente.end();
  }
}
