import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * Crea un usuario staff sin actividad en un gimnasio (por su nombre), para probar que el
 * superadmin lo elimina. Usa el rol de migraciones. Solo contra una base de tests.
 */

interface Cliente {
  connect(): Promise<void>;
  query(sql: string, valores: unknown[]): Promise<unknown>;
  end(): Promise<void>;
}

type ClaseCliente = new (opciones: { connectionString: string }) => Cliente;

const requerirDeLaApi = createRequire(
  fileURLToPath(new URL('../../api/package.json', import.meta.url)),
);

export async function crearStaff(gimnasio: string, nombre: string, correo: string): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se modifica una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    await cliente.query(
      `INSERT INTO usuarios (gimnasio_id, rol, email, nombre, password_hash, debe_cambiar_password)
       SELECT id, 'staff', $2, $3, 'sin-uso-en-e2e', false FROM gimnasios WHERE nombre = $1`,
      [gimnasio, correo, nombre],
    );
  } finally {
    await cliente.end();
  }
}
