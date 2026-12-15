import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fechaADate, type FechaISO } from '@corexa/shared';

/**
 * Preparan la suscripción de un gimnasio y los planes comerciales para probar el paso a Pro sin
 * esperar días reales. Usan el rol de migraciones porque la aplicación no puede mover una
 * vigencia a mano. Solo contra una base de tests.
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

async function conBaseDeTests(accion: (cliente: Cliente) => Promise<void>): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se modifica una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    await accion(cliente);
  } finally {
    await cliente.end();
  }
}

/** Deja pagado el gimnasio hasta esa fecha (inclusive), sin período de prueba. */
export async function fijarVigencia(nombreGimnasio: string, hasta: FechaISO): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE suscripciones
          SET vigente_hasta = $2::date, prueba_hasta = NULL
        WHERE gimnasio_id = (SELECT id FROM gimnasios WHERE nombre = $1)`,
      [nombreGimnasio, fechaADate(hasta).toISOString().slice(0, 10)],
    );
  });
}

/**
 * Deja como único plan con cobro en línea al que se llama así. La oferta de "Mi suscripción" es
 * el más barato de los activos: los planes Pro que dejaron otras pruebas no pueden cambiarla.
 */
export async function dejarSoloEsteProActivo(nombrePlan: string): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE planes_comerciales
          SET activo = false
        WHERE 'cobro_en_linea' = ANY (funciones) AND nombre <> $1`,
      [nombrePlan],
    );
  });
}

/**
 * Le suma `cobro_automatico` al plan comercial que se llama así. Ningún plan real lo trae todavía:
 * los E2E del cobro automático lo habilitan solo en el plan que crean para la prueba.
 */
export async function incluirCobroAutomatico(nombrePlan: string): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE planes_comerciales
          SET funciones = array_append(funciones, 'cobro_automatico')
        WHERE nombre = $1 AND NOT ('cobro_automatico' = ANY (funciones))`,
      [nombrePlan],
    );
  });
}
