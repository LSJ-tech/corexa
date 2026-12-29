import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { calcularDigitoVerificador, hoyEnChile, sumarDias } from '@corexa/shared';

/**
 * Datos de la lista de rescate en un gimnasio propio de la prueba: socios con ingresos antiguos,
 * que la aplicación no puede anotar con fecha pasada. Usa el rol de migraciones. Solo contra una
 * base de tests.
 */

interface Cliente {
  connect(): Promise<void>;
  query(sql: string, valores?: unknown[]): Promise<{ rows: { id: string }[] }>;
  end(): Promise<void>;
}

type ClaseCliente = new (opciones: { connectionString: string }) => Cliente;

const requerirDeLaApi = createRequire(
  fileURLToPath(new URL('../../api/package.json', import.meta.url)),
);

export async function comoMigrador(trabajo: (cliente: Cliente) => Promise<void>): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  if (!URL.canParse(url) || !new URL(url).pathname.includes('test')) {
    throw new Error('Por seguridad, solo se modifica una base de tests.');
  }
  const { Client } = requerirDeLaApi('pg') as { Client: ClaseCliente };
  const cliente = new Client({ connectionString: url });
  await cliente.connect();
  try {
    await trabajo(cliente);
  } finally {
    await cliente.end();
  }
}

interface SocioDePrueba {
  nombre: string;
  apellido: string;
  /** Con teléfono, además aceptó WhatsApp. */
  telefono?: string;
  /** Aceptó WhatsApp antes de que el permiso hablara de dejar de venir. */
  permisoAntiguo?: boolean;
  /** Hace cuántos días vino; sin valor, nunca ha marcado. */
  vino?: number;
  /** Se le contactó hace estos días, y volvió al día siguiente. */
  contactadoHace?: number;
}

const SOCIOS: SocioDePrueba[] = [
  { nombre: 'Ana', apellido: 'Ejemplo', telefono: '+56911112222', vino: 9 },
  { nombre: 'Luis', apellido: 'Muestra', vino: 20 },
  { nombre: 'Marta', apellido: 'Ficticia', vino: 40 },
  { nombre: 'Rosa', apellido: 'Antigua', telefono: '+56933334444', permisoAntiguo: true, vino: 45 },
  { nombre: 'Eva', apellido: 'Prueba', vino: 25, contactadoHace: 3 },
  { nombre: 'Nico', apellido: 'Sinmarcar' },
];

const hace = (dias: number) => sumarDias(hoyEnChile(), -dias);
/** Un instante a mediodía (de Chile, aprox.) de hace esos días. */
const mediodia = (dias: number) => `${hace(dias)}T16:00:00Z`;

export async function sembrarRescate(correoAdmin: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      'SELECT id, gimnasio_id AS "gimnasioId" FROM usuarios WHERE email = $1',
      [correoAdmin],
    );
    const admin = rows[0] as unknown as { id: string; gimnasioId: string };
    const insertar = async (sql: string, valores: unknown[]) => {
      const resultado = await cliente.query(sql, [admin.gimnasioId, ...valores]);
      return resultado.rows[0]?.id ?? '';
    };
    const plan = await insertar(
      `INSERT INTO planes (gimnasio_id, nombre, precio, duracion_dias)
       VALUES ($1, 'Mensual', 25000, 30) RETURNING id`,
      [],
    );
    const ingreso = (socio: string, dias: number) =>
      insertar(
        `INSERT INTO asistencias
           (gimnasio_id, socio_id, registrado_en, fecha, origen, registrado_por, estado_cobranza)
         VALUES ($1, $2, $3, $4, 'recepcion', $5, 'al_dia')`,
        [socio, mediodia(dias), hace(dias), admin.id],
      );

    for (const [i, s] of SOCIOS.entries()) {
      const cuerpo = String(41_000_000 + i);
      const socio = await insertar(
        `INSERT INTO socios
           (gimnasio_id, rut, nombre, apellido, telefono, acepta_whatsapp, acepta_whatsapp_en)
         VALUES ($1, $2, $3, $4, $5, $6,
                 CASE WHEN $6 THEN coalesce($7::timestamptz, now()) END) RETURNING id`,
        [
          `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`,
          s.nombre,
          s.apellido,
          s.telefono ?? null,
          s.telefono !== undefined,
          s.permisoAntiguo === true ? '2026-01-05T16:00:00Z' : null,
        ],
      );
      await insertar(
        `INSERT INTO membresias (gimnasio_id, socio_id, plan_id, inicio, vencimiento, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [socio, plan, hace(200), hace(-30), admin.id],
      );
      if (s.vino !== undefined) await ingreso(socio, s.vino);
      if (s.contactadoHace !== undefined) {
        await insertar(
          `INSERT INTO contactos_rescate (gimnasio_id, socio_id, usuario_id, creado_en)
           VALUES ($1, $2, $3, $4)`,
          [socio, admin.id, mediodia(s.contactadoHace)],
        );
        await ingreso(socio, s.contactadoHace - 1);
      }
    }
  });
}

/** Borra los ingresos de la última semana: el gimnasio queda como si no registrara ingresos. */
export async function sinIngresosRecientes(correoAdmin: string): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `DELETE FROM asistencias
        WHERE fecha >= $2 AND gimnasio_id = (SELECT gimnasio_id FROM usuarios WHERE email = $1)`,
      [correoAdmin, hace(6)],
    );
  });
}
