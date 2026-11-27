import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';

export interface OpcionesConexion {
  url: string;
  /** Conexiones simultáneas del pool. */
  maxConexiones?: number;
}

export type LiberarBloqueo = () => Promise<void>;

export interface ConexionBD {
  readonly prisma: PrismaClient;
  /**
   * Bloqueo de aviso de PostgreSQL con nombre. Devuelve null si otro lo tiene. Usa una
   * conexión propia hasta que se libera: tomarlo y soltarlo debe pasar en la misma
   * sesión, y el pool no lo garantiza. Si el proceso muere, PostgreSQL lo suelta solo.
   */
  intentarBloqueo(nombre: string): Promise<LiberarBloqueo | null>;
  cerrar(): Promise<void>;
}

async function intentarBloqueo(pool: pg.Pool, nombre: string): Promise<LiberarBloqueo | null> {
  const cliente = await pool.connect();
  // Sin este oyente, perder la conexión mientras está tomada detendría el proceso.
  const ignorar = () => undefined;
  cliente.on('error', ignorar);
  const devolver = (descartar: boolean) => {
    cliente.off('error', ignorar);
    cliente.release(descartar);
  };
  try {
    const { rows } = await cliente.query<{ tomado: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS tomado',
      [nombre],
    );
    if (rows[0]?.tomado !== true) {
      devolver(false);
      return null;
    }
  } catch (error) {
    devolver(true);
    throw error;
  }
  return async () => {
    try {
      await cliente.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [nombre]);
      devolver(false);
    } catch {
      // Al cerrar la conexión, PostgreSQL suelta el bloqueo.
      devolver(true);
    }
  };
}

/**
 * Abre un pool de PostgreSQL y un cliente Prisma sobre él.
 * El código de negocio no usa `prisma` directamente: toda consulta pasa por
 * `enContexto` (ver transaccion.ts), que fija el gimnasio de la transacción.
 */
export function conectarBD({ url, maxConexiones = 10 }: OpcionesConexion): ConexionBD {
  const pool = new pg.Pool({ connectionString: url, max: maxConexiones });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  return {
    prisma,
    intentarBloqueo: (nombre) => intentarBloqueo(pool, nombre),
    async cerrar() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
