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
 * Le quita `cobro_automatico` al plan comercial que se llama así, sin pasar por la API (que no lo
 * deja con cobros en curso). Deja el estado que sí puede darse (el plan perdió la función con
 * cobros vivos) para probar que el administrador igual puede cancelarlos.
 */
export async function quitarCobroAutomatico(nombrePlan: string): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE planes_comerciales
          SET funciones = array_remove(funciones, 'cobro_automatico')
        WHERE nombre = $1`,
      [nombrePlan],
    );
  });
}

/**
 * Enciende o apaga el cobro en línea y el cobro automático de la cuenta de un gimnasio, sin pasar
 * por la API. Deja el estado en que queda una cuenta cuando Mercado Pago rechaza la renovación de
 * su token (todo apagado, con los cobros automáticos todavía en curso).
 */
export async function fijarCobroEnLinea(
  nombreGimnasio: string,
  estado: { encendido: boolean; automaticoEncendido: boolean },
): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE cuentas_cobro
          SET encendido = $2, automatico_encendido = $3
        WHERE gimnasio_id = (SELECT id FROM gimnasios WHERE nombre = $1)`,
      [nombreGimnasio, estado.encendido, estado.automaticoEncendido],
    );
  });
}

/**
 * El código con que Mercado Pago avisa a la cuenta de un gimnasio (va en la dirección del aviso).
 * La aplicación no lo entrega por ninguna ruta, así que la prueba lo lee de la base de tests.
 */
export async function codigoDeAviso(nombreGimnasio: string): Promise<string> {
  let codigo = '';
  await conBaseDeTests(async (cliente) => {
    const resultado = (await cliente.query(
      `SELECT codigo_aviso FROM cuentas_cobro
        WHERE gimnasio_id = (SELECT id FROM gimnasios WHERE nombre = $1)`,
      [nombreGimnasio],
    )) as { rows: { codigo_aviso: string }[] };
    codigo = resultado.rows[0]?.codigo_aviso ?? '';
  });
  if (codigo === '') throw new Error('El gimnasio no tiene una cuenta de cobro.');
  return codigo;
}

/**
 * Deja los pagos de COREXA como parten: apagados, sin cuenta conectada y sin cobros en curso. La
 * cuenta es una sola para toda la plataforma, así que una prueba que la use la devuelve así para
 * no cambiar lo que ven las demás.
 */
export async function reiniciarPagosCorexa(): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `UPDATE cuenta_corexa
          SET encendido = false, vendedor_id = NULL, access_token_cifrado = NULL,
              refresh_token_cifrado = NULL, token_expira_en = NULL, renovacion_fallida_en = NULL,
              conectada_por = NULL, conectada_en = NULL`,
      [],
    );
    await cliente.query(
      `UPDATE cobros_corexa SET estado = 'vencido' WHERE estado IN ('creado', 'rechazado')`,
      [],
    );
    // El proveedor simulado numera los pagos desde el principio cada vez que arranca la API, y
    // ese número es único en los cobros: los de corridas anteriores se liberan.
    await cliente.query('UPDATE cobros_corexa SET proveedor_pago_id = NULL', []);
  });
}

/**
 * Anota un correo de vencimiento ya enviado al administrador del gimnasio, como lo dejaría la
 * tarea diaria, para verlo en la ficha sin esperar a que corresponda enviarlo.
 */
export async function dejarAvisoEnviado(
  nombreGimnasio: string,
  tipo: 'por_vencer' | 'vencimiento' | 'prueba',
  enviadoEn: string,
): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `INSERT INTO avisos_corexa (gimnasio_id, usuario_id, tipo, fecha, estado, enviado_en)
       SELECT g.id, u.id, $2::text, ($3::timestamptz)::date, 'enviado', $3::timestamptz
         FROM gimnasios g
         JOIN usuarios u ON u.gimnasio_id = g.id AND u.rol = 'admin' AND u.soporte_de IS NULL
        WHERE g.nombre = $1`,
      [nombreGimnasio, tipo, enviadoEn],
    );
  });
}

/**
 * Deja los avisos de COREXA como parten: apagados y sin correo para alertas. Son ajustes de toda
 * la plataforma, así que la prueba que los toca los devuelve así.
 */
export async function reiniciarAvisosCorexa(): Promise<void> {
  await conBaseDeTests(async (cliente) => {
    await cliente.query(
      `DELETE FROM ajustes_plataforma WHERE clave IN ('avisos_vencimiento', 'correo_alertas')`,
      [],
    );
  });
}
