import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import { crearGimnasioCompleto, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/**
 * Tablas pagos e importaciones: aislamiento por gimnasio (RLS), permisos mínimos
 * (sin DELETE, solo se puede anular) y CHECK de integridad.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let ctxA: ContextoBD;
let pagoA: { id: string };
let pagoB: { id: string };

const hoy = hoyEnChile();
const anterior = fechaADate(hoy);
const nuevo = fechaADate(sumarDias(hoy, 30));

function datosPago(g: GimnasioCompleto) {
  return {
    gimnasioId: g.gimnasio.id,
    membresiaId: g.membresia.id,
    monto: 25_000,
    medio: 'efectivo' as const,
    fechaPago: anterior,
    registradoPorId: g.admin.id,
    vencimientoAnterior: anterior,
    vencimientoNuevo: nuevo,
  };
}

function datosImportacion(g: GimnasioCompleto) {
  return {
    gimnasioId: g.gimnasio.id,
    archivo: 'socios.csv',
    filasOk: 3,
    filasError: 1,
    filasOmitidas: 2,
    detalleErrores: [{ fila: 4, motivo: 'RUT inválido' }],
    creadoPorId: g.admin.id,
  };
}

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  ctxA = contextoDe(a.admin.id, a.gimnasio.id);
  pagoA = await migrador.prisma.pago.create({ data: datosPago(a) });
  pagoB = await migrador.prisma.pago.create({ data: datosPago(b) });
  await migrador.prisma.importacion.create({ data: datosImportacion(b) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

function comoA<T>(operacion: Parameters<typeof enContexto<T>>[2]): Promise<T> {
  return enContexto(app.prisma, ctxA, operacion);
}

describe('pagos: aislamiento', () => {
  it('A lista solo sus pagos y no ve el de B ni por id', async () => {
    const pagos = await comoA((tx) => tx.pago.findMany());
    expect(pagos.map((p) => p.id)).toContain(pagoA.id);
    expect(pagos.every((p) => p.gimnasioId === a.gimnasio.id)).toBe(true);
    await expect(
      comoA((tx) => tx.pago.findUnique({ where: { id: pagoB.id } })),
    ).resolves.toBeNull();
  });

  it('A registra un pago en su gimnasio', async () => {
    const pago = await comoA((tx) => tx.pago.create({ data: datosPago(a) }));
    expect(pago.anulado).toBe(false);
  });

  it('A no puede insertar un pago en B', async () => {
    await expect(comoA((tx) => tx.pago.create({ data: datosPago(b) }))).rejects.toThrow(VIOLA_RLS);
  });

  it('A no puede anular un pago de B', async () => {
    const r = await comoA((tx) =>
      tx.pago.updateMany({
        where: { id: pagoB.id },
        data: {
          anulado: true,
          motivoAnulacion: 'x',
          anuladoPorId: a.admin.id,
          anuladoEn: new Date(),
        },
      }),
    );
    expect(r.count).toBe(0);
  });

  it('la clave compuesta impide un pago de A sobre una membresía de B', async () => {
    await expect(
      migrador.prisma.pago.create({ data: { ...datosPago(a), membresiaId: b.membresia.id } }),
    ).rejects.toThrow(/Foreign key constraint/);
  });
});

describe('pagos: permisos', () => {
  it('la app no puede borrar pagos', async () => {
    await expect(comoA((tx) => tx.pago.deleteMany({ where: { id: pagoA.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
  });

  it.each([
    ['monto', { monto: 1 }],
    ['vencimiento_nuevo', { vencimientoNuevo: sumarDiasADate(60) }],
    ['gimnasio_id', { gimnasioId: '00000000-0000-7000-8000-000000000000' }],
  ])('la app no puede actualizar %s', async (_nombre, data) => {
    await expect(
      comoA((tx) => tx.pago.updateMany({ where: { id: pagoA.id }, data })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('la app puede anular un pago', async () => {
    const pago = await migrador.prisma.pago.create({ data: datosPago(a) });
    const r = await comoA((tx) =>
      tx.pago.updateMany({
        where: { id: pago.id },
        data: {
          anulado: true,
          motivoAnulacion: 'Error de digitación',
          anuladoPorId: a.admin.id,
          anuladoEn: new Date(),
        },
      }),
    );
    expect(r.count).toBe(1);
  });
});

describe('pagos: CHECK', () => {
  it('rechaza monto 0', async () => {
    await expect(
      migrador.prisma.pago.create({ data: { ...datosPago(a), monto: 0 } }),
    ).rejects.toThrow(/pagos_monto_check/);
  });

  it('rechaza vencimiento nuevo no posterior al anterior', async () => {
    await expect(
      migrador.prisma.pago.create({ data: { ...datosPago(a), vencimientoNuevo: anterior } }),
    ).rejects.toThrow(/pagos_vencimiento_check/);
  });

  it('rechaza un anulado sin motivo, sin usuario o sin fecha', async () => {
    await expect(
      migrador.prisma.pago.create({
        data: { ...datosPago(a), anulado: true, anuladoPorId: a.admin.id, anuladoEn: new Date() },
      }),
    ).rejects.toThrow(/pagos_anulacion_check/);
  });

  it('rechaza motivo de anulación en un pago no anulado', async () => {
    await expect(
      migrador.prisma.pago.create({ data: { ...datosPago(a), motivoAnulacion: 'x' } }),
    ).rejects.toThrow(/pagos_anulacion_check/);
  });
});

describe('pagos: quién los registra', () => {
  it('la base rechaza un pago sin registrado_por con medio efectivo', async () => {
    await expect(
      migrador.prisma.pago.create({ data: { ...datosPago(a), registradoPorId: null } }),
    ).rejects.toThrow(/pagos_registrado_por_check/);
  });

  it('la base acepta un pago sin registrado_por con medio link', async () => {
    const pago = await migrador.prisma.pago.create({
      data: { ...datosPago(a), medio: 'link', registradoPorId: null },
    });
    expect(pago.registradoPorId).toBeNull();
  });
});

describe('importaciones', () => {
  it('A no ve las importaciones de B', async () => {
    const lista = await comoA((tx) => tx.importacion.findMany());
    expect(lista.every((i) => i.gimnasioId === a.gimnasio.id)).toBe(true);
  });

  it('A registra una importación en su gimnasio, pero no en B', async () => {
    const creada = await comoA((tx) => tx.importacion.create({ data: datosImportacion(a) }));
    expect(creada.filasOmitidas).toBe(2);
    await expect(
      comoA((tx) => tx.importacion.create({ data: datosImportacion(b) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('la app no puede borrar ni actualizar importaciones', async () => {
    await expect(comoA((tx) => tx.importacion.deleteMany())).rejects.toThrow(SIN_PERMISO);
    await expect(
      comoA((tx) => tx.importacion.updateMany({ data: { filasOk: 99 } })),
    ).rejects.toThrow(SIN_PERMISO);
  });
});

function sumarDiasADate(dias: number): Date {
  return fechaADate(sumarDias(hoy, dias));
}
