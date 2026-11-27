import { randomUUID } from 'node:crypto';
import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  enContexto,
  esViolacionDeUnicidad,
  gimnasiosParaJob,
  type ContextoBD,
} from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/** Tablas recordatorios y ejecuciones_job: aislamiento, permisos mínimos y restricciones. */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let ctxA: ContextoBD;
let deA: { id: string };
let deB: { id: string };

function datos(g: GimnasioCompleto, clave: string = randomUUID()) {
  return {
    gimnasioId: g.gimnasio.id,
    membresiaId: g.membresia.id,
    tipo: 'vencido' as const,
    fechaObjetivo: fechaADate(hoyEnChile()),
    cicloVencimiento: g.membresia.vencimiento,
    numero: 1,
    claveIdempotencia: clave,
  };
}

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  ctxA = contextoDe(a.admin.id, a.gimnasio.id);
  deA = await migrador.prisma.recordatorio.create({ data: datos(a) });
  deB = await migrador.prisma.recordatorio.create({ data: datos(b) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

function comoA<T>(operacion: Parameters<typeof enContexto<T>>[2]): Promise<T> {
  return enContexto(app.prisma, ctxA, operacion);
}

describe('recordatorios: aislamiento', () => {
  it('A lista solo los suyos y no ve el de B ni por id', async () => {
    const filas = await comoA((tx) => tx.recordatorio.findMany());
    expect(filas.map((f) => f.id)).toContain(deA.id);
    expect(filas.every((f) => f.gimnasioId === a.gimnasio.id)).toBe(true);
    await expect(
      comoA((tx) => tx.recordatorio.findUnique({ where: { id: deB.id } })),
    ).resolves.toBeNull();
  });

  it('sin contexto no se ve ninguno', async () => {
    await expect(app.prisma.recordatorio.findMany()).resolves.toEqual([]);
  });

  it('A no puede crear un recordatorio en B', async () => {
    await expect(comoA((tx) => tx.recordatorio.create({ data: datos(b) }))).rejects.toThrow(
      VIOLA_RLS,
    );
  });

  it('A no puede usar la membresía de B en un recordatorio propio', async () => {
    await expect(
      comoA((tx) => tx.recordatorio.create({ data: { ...datos(a), membresiaId: b.membresia.id } })),
    ).rejects.toThrow(/Foreign key/i);
  });

  it('A no puede modificar el de B', async () => {
    const { count } = await comoA((tx) =>
      tx.recordatorio.updateMany({ where: { id: deB.id }, data: { estado: 'fallido' } }),
    );
    expect(count).toBe(0);
    const real = await migrador.prisma.recordatorio.findUniqueOrThrow({ where: { id: deB.id } });
    expect(real.estado).toBe('pendiente');
  });
});

describe('recordatorios: permisos y restricciones', () => {
  it('la aplicación actualiza el resultado del envío', async () => {
    const fila = await comoA((tx) =>
      tx.recordatorio.update({
        where: { id: deA.id },
        data: {
          estado: 'enviado',
          canal: 'correo',
          intentos: 1,
          proveedorMensajeId: 'abc',
          enviadoEn: new Date(),
        },
      }),
    );
    expect(fila.estado).toBe('enviado');
  });

  it.each([
    ['tipo', { tipo: 'moroso' as const }],
    ['clave_idempotencia', { claveIdempotencia: 'otra' }],
    ['ciclo_vencimiento', { cicloVencimiento: new Date('2030-01-01') }],
    ['numero', { numero: 2 }],
  ])('no puede cambiar %s', async (_columna, data) => {
    await expect(
      comoA((tx) => tx.recordatorio.update({ where: { id: deA.id }, data })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('no puede borrar', async () => {
    await expect(comoA((tx) => tx.recordatorio.delete({ where: { id: deA.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
  });

  it('la clave de idempotencia es única', async () => {
    const clave = randomUUID();
    await comoA((tx) => tx.recordatorio.create({ data: datos(a, clave) }));
    await expect(
      comoA((tx) => tx.recordatorio.create({ data: datos(a, clave) })),
    ).rejects.toSatisfy(esViolacionDeUnicidad);
  });

  it('moroso admite números mayores que 3 (los fallidos no consumen el máximo)', async () => {
    await expect(
      comoA((tx) => tx.recordatorio.create({ data: { ...datos(a), tipo: 'moroso', numero: 7 } })),
    ).resolves.toMatchObject({ numero: 7 });
  });

  it.each([
    ['número 0', { tipo: 'moroso' as const, numero: 0 }],
    ['número 4 fuera de moroso', { numero: 4 }],
    ['más de 3 intentos', { intentos: 4 }],
    ['omitido sin motivo', { estado: 'omitido' as const }],
    ['enviado sin canal ni fecha', { estado: 'enviado' as const }],
  ])('rechaza %s', async (_caso, cambio) => {
    await expect(
      migrador.prisma.recordatorio.create({ data: { ...datos(a), ...cambio } }),
    ).rejects.toThrow(/check constraint/i);
  });
});

describe('ejecuciones_job y gimnasios_para_job', () => {
  it('la aplicación registra y cierra una ejecución, sin poder cambiar el resto ni borrar', async () => {
    const { id } = await app.prisma.ejecucionJob.create({
      data: { nombre: 'prueba', iniciadoEn: new Date() },
    });
    await app.prisma.ejecucionJob.update({
      where: { id },
      data: { estado: 'completada', terminadoEn: new Date(), resumen: { enviados: 0 } },
    });
    await expect(
      app.prisma.ejecucionJob.update({ where: { id }, data: { nombre: 'otro' } }),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(app.prisma.ejecucionJob.delete({ where: { id } })).rejects.toThrow(SIN_PERMISO);
  });

  it('entrega id y nombre de los gimnasios activos, sin contexto', async () => {
    const inactivo = await crearGimnasio(migrador.prisma);
    await migrador.prisma.gimnasio.update({ where: { id: inactivo.id }, data: { activo: false } });

    const lista = await gimnasiosParaJob(app.prisma);

    expect(lista).toContainEqual({ id: a.gimnasio.id, nombre: a.gimnasio.nombre });
    expect(lista.map((g) => g.id)).not.toContain(inactivo.id);
    expect(Object.keys(lista[0] ?? {}).sort()).toEqual(['id', 'nombre']);
  });

  it('la función tiene search_path fijo y solo la ejecuta la aplicación', async () => {
    const [fn] = await migrador.prisma.$queryRaw<
      { definer: boolean; config: string[]; publica: boolean }[]
    >`
      SELECT p.prosecdef AS definer, p.proconfig AS config,
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS publica
      FROM pg_proc p WHERE p.proname = 'gimnasios_para_job'`;
    expect(fn).toMatchObject({ definer: true, publica: false });
    expect(fn?.config).toContain('search_path=pg_catalog, public');
  });
});
