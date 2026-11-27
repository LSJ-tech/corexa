import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';

export interface OpcionesConexion {
  url: string;
  /** Conexiones simultáneas del pool. */
  maxConexiones?: number;
}

export interface ConexionBD {
  readonly prisma: PrismaClient;
  cerrar(): Promise<void>;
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
    async cerrar() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
