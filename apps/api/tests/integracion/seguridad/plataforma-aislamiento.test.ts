import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * La parte comercial de la plataforma (planes, suscripciones y pagos de suscripción) la
 * escribe solo el superadmin. Cada gimnasio puede leer lo suyo y nada más. Estos tests
 * trabajan directo contra la base con el rol de la aplicación, sin filtrar por gimnasio:
 * demuestran que RLS protege aunque la aplicación olvide el filtro, y que el uso de los
 * gimnasios solo sale como cantidades y solo para el superadmin.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let planA: { id: string };
let planB: { id: string };
let ctxA: ContextoBD;

const hoy = fechaADate(hoyEnChile());

async function suscribir(gimnasioId: string, planId: string) {
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId, planId, precioMensual: 30_000, vigenteHasta: hoy },
  });
  await migrador.prisma.pagoSuscripcion.create({
    data: {
      gimnasioId,
      monto: 30_000,
      meses: 1,
      fechaPago: hoy,
      vigenteHasta: hoy,
      registradoPorId: superadminId,
    },
  });
}

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  planA = await migrador.prisma.planComercial.create({
    data: { nombre: `Aislamiento A ${a.gimnasio.id}`, precioMensual: 30_000 },
  });
  planB = await migrador.prisma.planComercial.create({
    data: { nombre: `Aislamiento B ${b.gimnasio.id}`, precioMensual: 90_000 },
  });
  await suscribir(a.gimnasio.id, planA.id);
  await suscribir(b.gimnasio.id, planB.id);
  ctxA = contextoDe(a.admin.id, a.gimnasio.id);
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const comoA = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, ctxA, operacion);
const comoSuperadmin = <T>(
  gimnasioId: string | null,
  operacion: Parameters<typeof enContexto<T>>[2],
) => enContexto(app.prisma, { usuarioId: superadminId, gimnasioId, superadmin: true }, operacion);

describe('un gimnasio solo lee lo suyo', () => {
  it('ve su suscripción, sus pagos y su plan, y nada del gimnasio B', async () => {
    const visto = await comoA(async (tx) => ({
      suscripciones: await tx.suscripcion.findMany(),
      pagos: await tx.pagoSuscripcion.findMany(),
      planes: await tx.planComercial.findMany(),
    }));
    expect(visto.suscripciones.map((s) => s.gimnasioId)).toEqual([a.gimnasio.id]);
    expect(visto.pagos.map((p) => p.gimnasioId)).toEqual([a.gimnasio.id]);
    expect(visto.planes.map((p) => p.id)).toEqual([planA.id]);
    expect(JSON.stringify(visto)).not.toContain(b.gimnasio.id);
    expect(JSON.stringify(visto)).not.toContain(planB.id);
  });

  it('sin contexto de gimnasio ni de superadmin no ve nada', async () => {
    const visto = await enContexto(app.prisma, contextoDe(superadminId, null), async (tx) => ({
      suscripciones: await tx.suscripcion.count(),
      pagos: await tx.pagoSuscripcion.count(),
      planes: await tx.planComercial.count(),
    }));
    expect(visto).toEqual({ suscripciones: 0, pagos: 0, planes: 0 });
  });
});

describe('un gimnasio no puede escribir en la plataforma', () => {
  it('no puede crear ni cambiar su suscripción', async () => {
    const nueva = await crearGimnasioCompleto(migrador.prisma);
    await expect(
      enContexto(app.prisma, contextoDe(nueva.admin.id, nueva.gimnasio.id), (tx) =>
        tx.suscripcion.create({
          data: { gimnasioId: nueva.gimnasio.id, planId: planA.id, precioMensual: 0 },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);

    const cambiadas = await comoA((tx) =>
      tx.suscripcion.updateMany({
        data: { precioMensual: 0, vigenteHasta: new Date('2099-01-01') },
      }),
    );
    expect(cambiadas.count).toBe(0);
    const intacta = await migrador.prisma.suscripcion.findUniqueOrThrow({
      where: { gimnasioId: a.gimnasio.id },
    });
    expect(intacta.precioMensual).toBe(30_000);
    expect(intacta.vigenteHasta?.getTime()).toBe(hoy.getTime());
  });

  it('no puede registrar ni anular pagos de suscripción', async () => {
    await expect(
      comoA((tx) =>
        tx.pagoSuscripcion.create({
          data: {
            gimnasioId: a.gimnasio.id,
            monto: 1,
            meses: 1,
            fechaPago: hoy,
            vigenteHasta: hoy,
            registradoPorId: a.admin.id,
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const anulados = await comoA((tx) =>
      tx.pagoSuscripcion.updateMany({
        data: {
          anulado: true,
          motivoAnulacion: 'x',
          anuladoPorId: a.admin.id,
          anuladoEn: new Date(),
        },
      }),
    );
    expect(anulados.count).toBe(0);
  });

  it('no puede crear ni cambiar planes comerciales', async () => {
    await expect(
      comoA((tx) =>
        tx.planComercial.create({ data: { nombre: 'Gratis para todos', precioMensual: 1 } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const cambiados = await comoA((tx) =>
      tx.planComercial.updateMany({ data: { precioMensual: 1 } }),
    );
    expect(cambiados.count).toBe(0);
    expect(
      (await migrador.prisma.planComercial.findUniqueOrThrow({ where: { id: planA.id } }))
        .precioMensual,
    ).toBe(30_000);
  });

  it('no puede ver el uso de los demás gimnasios', async () => {
    await expect(
      comoA((tx) => tx.$queryRaw`SELECT * FROM plataforma_uso_gimnasios()`),
    ).rejects.toThrow(/solo el superadmin/);
  });
});

describe('el superadmin escribe solo sobre el gimnasio de su contexto', () => {
  it('con el gimnasio A fijado no puede escribir en el B', async () => {
    const otro = await crearGimnasioCompleto(migrador.prisma);
    await expect(
      comoSuperadmin(a.gimnasio.id, (tx) =>
        tx.suscripcion.create({
          data: { gimnasioId: otro.gimnasio.id, planId: planA.id, precioMensual: 1 },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      comoSuperadmin(a.gimnasio.id, (tx) =>
        tx.pagoSuscripcion.create({
          data: {
            gimnasioId: otro.gimnasio.id,
            monto: 1,
            meses: 1,
            fechaPago: hoy,
            vigenteHasta: hoy,
            registradoPorId: superadminId,
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const cambiadas = await comoSuperadmin(a.gimnasio.id, (tx) =>
      tx.suscripcion.updateMany({
        where: { gimnasioId: b.gimnasio.id },
        data: { precioMensual: 1 },
      }),
    );
    expect(cambiadas.count).toBe(0);
  });

  it('ve todas las suscripciones, pero la aplicación no le abre los socios ni los pagos de socios', async () => {
    const visto = await comoSuperadmin(null, async (tx) => ({
      suscripciones: await tx.suscripcion.findMany({ select: { gimnasioId: true } }),
      socios: await tx.socio.count(),
      pagos: await tx.pago.count(),
      asistencias: await tx.asistencia.count(),
    }));
    const ids = visto.suscripciones.map((s) => s.gimnasioId);
    expect(ids).toEqual(expect.arrayContaining([a.gimnasio.id, b.gimnasio.id]));
    expect(visto.socios).toBe(0);
    expect(visto.pagos).toBe(0);
    expect(visto.asistencias).toBe(0);
  });
});

describe('el uso de los gimnasios', () => {
  it('lo ve el superadmin, solo como cantidades', async () => {
    const filas = await comoSuperadmin(
      null,
      (tx) => tx.$queryRaw<Record<string, unknown>[]>`SELECT * FROM plataforma_uso_gimnasios()`,
    );
    const fila = filas.find((f) => f.gimnasio_id === a.gimnasio.id);
    expect(fila).toMatchObject({ socios_total: 1, socios_activos: 1, pagos: 0 });
    for (const [columna, valor] of Object.entries(fila ?? {})) {
      const permitido =
        valor === null ||
        typeof valor === 'number' ||
        typeof valor === 'boolean' ||
        valor instanceof Date ||
        columna === 'gimnasio_id';
      expect(permitido, `${columna} debe ser una cantidad, una fecha o un indicador`).toBe(true);
    }
    expect(JSON.stringify(fila)).not.toContain(a.socio.rut);
  });
});
