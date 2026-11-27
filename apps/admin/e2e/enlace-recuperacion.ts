import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * El correo de los E2E es simulado y el enlace real no se puede leer. Aquí se crea uno igual
 * que lo hace la API (token al azar, SHA-256 en la base, con la misma función y el mismo rol),
 * sin agregar rutas de prueba al servidor. Solo contra una base de tests.
 */

interface Cliente {
  connect(): Promise<void>;
  query(sql: string, valores: string[]): Promise<{ rows: { creado: boolean }[] }>;
  end(): Promise<void>;
}

type ClaseCliente = new (opciones: { connectionString: string }) => Cliente;

// El driver de PostgreSQL ya es dependencia de la API: no se agrega al panel.
const requerirDeLaApi = createRequire(
  fileURLToPath(new URL('../../api/package.json', import.meta.url)),
);

export async function crearTokenDeRecuperacion(email: string): Promise<string> {
  const url = process.env.TEST_DATABASE_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se crean enlaces en una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');

  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    const { rows } = await cliente.query('SELECT recuperacion_crear_token($1, $2) AS "creado"', [
      email,
      hash,
    ]);
    if (rows[0]?.creado !== true) throw new Error(`No hay una cuenta activa para ${email}.`);
  } finally {
    await cliente.end();
  }
  return token;
}
