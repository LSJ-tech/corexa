import type { ConexionBD } from '../../src/lib/db/index.js';

/** Espera a que una consulta quede detenida por un bloqueo, o a que termine sin detenerse. */
export async function hastaQueEspere(
  prisma: ConexionBD['prisma'],
  esperando: number,
  terminada: () => boolean,
) {
  for (let i = 0; i < 200 && !terminada(); i += 1) {
    const [fila] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS "n" FROM pg_stat_activity
      WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
    if ((fila?.n ?? 0) >= esperando) return;
    await new Promise((listo) => setTimeout(listo, 25));
  }
}
