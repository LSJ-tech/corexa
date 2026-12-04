import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { diaDe, fechaADate, type FechaISO } from '@corexa/shared';

/**
 * Deja la membresía de un socio vencida desde `vencimiento`, para probar a un moroso con
 * varios meses sin esperar meses reales. Usa el rol de migraciones porque la aplicación no
 * puede mover un vencimiento a mano. Solo contra una base de tests.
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

export async function atrasarMembresia(rutConPuntos: string, vencimiento: FechaISO): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se modifica una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    await cliente.query(
      `UPDATE membresias
          SET vencimiento = $2::date, inicio = $2::date - 30, dia_pago = $3
        WHERE estado <> 'terminada'
          AND socio_id = (SELECT id FROM socios WHERE rut = $1)`,
      [
        rutConPuntos.replaceAll('.', ''),
        fechaADate(vencimiento).toISOString().slice(0, 10),
        diaDe(vencimiento),
      ],
    );
  } finally {
    await cliente.end();
  }
}
