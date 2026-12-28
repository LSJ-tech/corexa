import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  enContexto,
  esBloqueoMutuo,
  reintentarBloqueo,
  type ClienteTx,
} from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, crearSocio, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/**
 * El contexto de gimnasio vive solo dentro de su transacción. Estos tests usan pools
 * pequeños a propósito, para obligar a que las conexiones se reutilicen.
 */
const migrador = conectarComoMigrador();
let a: GimnasioCompleto;
let b: GimnasioCompleto;

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  for (let i = 0; i < 3; i++) {
    await crearSocio(migrador.prisma, a.gimnasio.id);
    await crearSocio(migrador.prisma, b.gimnasio.id);
  }
});

afterAll(async () => {
  await migrador.cerrar();
});

describe('conexión reutilizada del pool', () => {
  it('después de una transacción con contexto, la misma conexión queda sin contexto', async () => {
    const app = conectarComoApp(1); // una sola conexión: la siguiente consulta usa la misma
    try {
      const conContexto = await enContexto(
        app.prisma,
        contextoDe(a.admin.id, a.gimnasio.id),
        (tx) => tx.socio.findMany(),
      );
      expect(conContexto.length).toBeGreaterThan(0);

      const [variables] = await app.prisma.$queryRaw<{ gimnasio: string | null }[]>`
        SELECT current_setting('app.gimnasio_id', true) AS gimnasio`;
      expect(variables?.gimnasio ?? '').toBe('');
      await expect(app.prisma.socio.findMany()).resolves.toEqual([]);
    } finally {
      await app.cerrar();
    }
  });

  it('un error dentro de la transacción tampoco deja el contexto pegado', async () => {
    const app = conectarComoApp(1);
    try {
      await expect(
        enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), async (tx) => {
          await tx.socio.findMany();
          throw new Error('falla simulada');
        }),
      ).rejects.toThrow('falla simulada');
      await expect(app.prisma.socio.findMany()).resolves.toEqual([]);
    } finally {
      await app.cerrar();
    }
  });
});

describe('transacciones concurrentes de distintos gimnasios', () => {
  it('no mezclan el contexto aunque compartan conexiones', async () => {
    const app = conectarComoApp(4);
    try {
      const gimnasios = [a, b];
      const resultados = await Promise.all(
        Array.from({ length: 40 }, async (_, i) => {
          const propio = gimnasios[i % 2];
          if (!propio) throw new Error('índice inválido');
          const vistos = await enContexto(
            app.prisma,
            contextoDe(propio.admin.id, propio.gimnasio.id),
            async (tx) => {
              // Pausa aleatoria para que las transacciones se intercalen.
              await tx.$queryRaw`SELECT 1 AS listo FROM pg_sleep(${Math.random() * 0.02})`;
              return tx.socio.findMany({ select: { gimnasioId: true } });
            },
          );
          return { esperado: propio.gimnasio.id, vistos: vistos.map((s) => s.gimnasioId) };
        }),
      );

      for (const { esperado, vistos } of resultados) {
        expect(vistos).toHaveLength(4);
        expect(new Set(vistos)).toEqual(new Set([esperado]));
      }
    } finally {
      await app.cerrar();
    }
  });

  it('las consultas sin contexto intercaladas nunca ven datos', async () => {
    const app = conectarComoApp(3);
    try {
      const resultados = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          i % 3 === 0
            ? app.prisma.socio
                .findMany()
                .then((filas) => ({ conContexto: false, filas: filas.length }))
            : enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), (tx) =>
                tx.socio.findMany(),
              ).then((filas) => ({ conContexto: true, filas: filas.length })),
        ),
      );
      for (const { conContexto, filas } of resultados) {
        expect(filas).toBe(conContexto ? 4 : 0);
      }
    } finally {
      await app.cerrar();
    }
  });
});

describe('bloqueo mutuo entre dos transacciones', () => {
  type Bloquear = (tx: ClienteTx, socioId: string) => Promise<unknown>;

  const enUnModelo: Bloquear = (tx, id) =>
    tx.socio.update({ where: { id }, data: { activo: true } });
  const enUnaConsultaCruda: Bloquear = (tx, id) =>
    tx.$queryRaw`SELECT 1 FROM socios WHERE id = ${id}::uuid FOR UPDATE`;

  /** Dos transacciones que toman los mismos dos socios en orden contrario. */
  async function cruzar(
    bloquear: Bloquear,
    envolver: (operacion: () => Promise<void>) => Promise<void>,
  ) {
    const socios = [
      await crearSocio(migrador.prisma, a.gimnasio.id),
      await crearSocio(migrador.prisma, a.gimnasio.id),
    ].map((socio) => socio.id);
    const app = conectarComoApp(2);
    // Ninguna pide el segundo hasta que las dos tienen el primero.
    let tomados = 0;
    let avisar: () => void = () => undefined;
    const ambas = new Promise<void>((listo) => {
      avisar = listo;
    });
    const transaccion = (primero: string, segundo: string) => () =>
      enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), async (tx) => {
        await bloquear(tx, primero);
        tomados += 1;
        if (tomados === 2) avisar();
        await ambas;
        await bloquear(tx, segundo);
      });
    const [uno = '', otro = ''] = socios;
    try {
      return await Promise.allSettled([
        envolver(transaccion(uno, otro)),
        envolver(transaccion(otro, uno)),
      ]);
    } finally {
      await app.cerrar();
    }
  }

  const casos: [string, Bloquear][] = [
    ['un modelo', enUnModelo],
    ['$queryRaw', enUnaConsultaCruda],
  ];

  it.each(casos)('`esBloqueoMutuo` lo reconoce en %s', async (_caso, bloquear) => {
    const resultados = await cruzar(bloquear, (operacion) => operacion());

    const fallidas = resultados.filter((r) => r.status === 'rejected');
    expect(fallidas).toHaveLength(1);
    expect(esBloqueoMutuo(fallidas[0]?.reason)).toBe(true);
  });

  it.each(casos)('`reintentarBloqueo` completa las dos en %s', async (_caso, bloquear) => {
    const resultados = await cruzar(bloquear, reintentarBloqueo);

    expect(resultados.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });
});
