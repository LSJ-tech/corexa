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
 * El aviso "ya transferí" y los datos para transferir. Un gimnasio crea avisos pendientes
 * suyos y lee los suyos; resolverlos es solo del superadmin. Los datos bancarios los lee
 * cualquier usuario con sesión de un gimnasio y los escribe solo el superadmin. Estos tests
 * van directo contra la base con el rol de la aplicación, sin filtrar por gimnasio.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let avisoB: { id: string };
let ctxA: ContextoBD;

const hoy = fechaADate(hoyEnChile());

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  avisoB = await migrador.prisma.avisoPagoSuscripcion.create({
    data: {
      gimnasioId: b.gimnasio.id,
      fechaPago: hoy,
      monto: 30_000,
      meses: 1,
      reportadoPorId: b.admin.id,
    },
  });
  await migrador.prisma.ajustePlataforma.upsert({
    where: { clave: 'datos_transferencia' },
    create: {
      clave: 'datos_transferencia',
      valor: 'Cuenta de prueba',
      actualizadoPorId: superadminId,
    },
    update: { valor: 'Cuenta de prueba' },
  });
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

const nuevoAviso = (gimnasioId: string, usuarioId: string, extra: object = {}) => ({
  gimnasioId,
  fechaPago: hoy,
  monto: 10_000,
  meses: 1,
  reportadoPorId: usuarioId,
  ...extra,
});

describe('los avisos de transferencia', () => {
  it('un gimnasio ve solo los suyos', async () => {
    await migrador.prisma.avisoPagoSuscripcion.create({
      data: nuevoAviso(a.gimnasio.id, a.admin.id),
    });
    const vistos = await comoA((tx) => tx.avisoPagoSuscripcion.findMany());
    expect(vistos.length).toBeGreaterThan(0);
    expect(vistos.every((v) => v.gimnasioId === a.gimnasio.id)).toBe(true);
    expect(vistos.map((v) => v.id)).not.toContain(avisoB.id);
  });

  it('puede crear un aviso pendiente suyo, pero no uno de otro gimnasio', async () => {
    const nuevo = await crearGimnasioCompleto(migrador.prisma);
    const creado = await enContexto(
      app.prisma,
      contextoDe(nuevo.admin.id, nuevo.gimnasio.id),
      (tx) =>
        tx.avisoPagoSuscripcion.create({ data: nuevoAviso(nuevo.gimnasio.id, nuevo.admin.id) }),
    );
    expect(creado.estado).toBe('pendiente');
    await expect(
      comoA((tx) =>
        tx.avisoPagoSuscripcion.create({ data: nuevoAviso(b.gimnasio.id, a.admin.id) }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no puede crearlo ya confirmado, con un pago asignado ni con otra resolución', async () => {
    const pago = await migrador.prisma.pagoSuscripcion.create({
      data: {
        gimnasioId: a.gimnasio.id,
        monto: 1,
        meses: 1,
        fechaPago: hoy,
        vigenteHasta: hoy,
        registradoPorId: superadminId,
      },
    });
    const intentos = [
      { estado: 'confirmado', pagoId: pago.id, resueltoPorId: a.admin.id, resueltoEn: new Date() },
      { pagoId: pago.id },
      {
        estado: 'rechazado',
        resueltoPorId: a.admin.id,
        resueltoEn: new Date(),
        motivoRechazo: 'x',
      },
    ];
    for (const extra of intentos) {
      await expect(
        comoA((tx) =>
          tx.avisoPagoSuscripcion.create({ data: nuevoAviso(a.gimnasio.id, a.admin.id, extra) }),
        ),
      ).rejects.toThrow();
    }
  });

  it('no puede resolver ni cambiar un aviso, ni el suyo ni el de otro', async () => {
    const c = await crearGimnasioCompleto(migrador.prisma);
    const propio = await migrador.prisma.avisoPagoSuscripcion.create({
      data: nuevoAviso(c.gimnasio.id, c.admin.id, { monto: 12_345 }),
    });
    const cambiados = await enContexto(app.prisma, contextoDe(c.admin.id, c.gimnasio.id), (tx) =>
      tx.avisoPagoSuscripcion.updateMany({
        data: {
          estado: 'rechazado',
          resueltoPorId: c.admin.id,
          resueltoEn: new Date(),
          motivoRechazo: 'x',
        },
      }),
    );
    expect(cambiados.count).toBe(0);
    expect(
      (await migrador.prisma.avisoPagoSuscripcion.findUniqueOrThrow({ where: { id: propio.id } }))
        .estado,
    ).toBe('pendiente');
    expect(
      (await migrador.prisma.avisoPagoSuscripcion.findUniqueOrThrow({ where: { id: avisoB.id } }))
        .estado,
    ).toBe('pendiente');
  });

  it('la base no deja dos avisos pendientes del mismo gimnasio', async () => {
    const solo = await crearGimnasioCompleto(migrador.prisma);
    await migrador.prisma.avisoPagoSuscripcion.create({
      data: nuevoAviso(solo.gimnasio.id, solo.admin.id),
    });
    await expect(
      migrador.prisma.avisoPagoSuscripcion.create({
        data: nuevoAviso(solo.gimnasio.id, solo.admin.id),
      }),
    ).rejects.toThrow();
  });

  it('el superadmin resuelve solo los del gimnasio de su contexto', async () => {
    const pago = await migrador.prisma.pagoSuscripcion.create({
      data: {
        gimnasioId: b.gimnasio.id,
        monto: 1,
        meses: 1,
        fechaPago: hoy,
        vigenteHasta: hoy,
        registradoPorId: superadminId,
      },
    });
    const cambiados = await comoSuperadmin(a.gimnasio.id, (tx) =>
      tx.avisoPagoSuscripcion.updateMany({
        where: { id: avisoB.id },
        data: {
          estado: 'confirmado',
          resueltoPorId: superadminId,
          resueltoEn: new Date(),
          pagoId: pago.id,
        },
      }),
    );
    expect(cambiados.count).toBe(0);
    const resuelto = await comoSuperadmin(b.gimnasio.id, (tx) =>
      tx.avisoPagoSuscripcion.updateMany({
        where: { id: avisoB.id },
        data: {
          estado: 'confirmado',
          resueltoPorId: superadminId,
          resueltoEn: new Date(),
          pagoId: pago.id,
        },
      }),
    );
    expect(resuelto.count).toBe(1);
  });
});

describe('los datos para transferir', () => {
  it('los lee cualquier usuario con sesión de un gimnasio', async () => {
    const ajuste = await comoA((tx) =>
      tx.ajustePlataforma.findUnique({ where: { clave: 'datos_transferencia' } }),
    );
    expect(ajuste?.valor).toBe('Cuenta de prueba');
  });

  it('sin contexto de gimnasio ni de superadmin no se ven', async () => {
    const visto = await enContexto(app.prisma, contextoDe(superadminId, null), (tx) =>
      tx.ajustePlataforma.count(),
    );
    expect(visto).toBe(0);
  });

  it('un gimnasio no puede crearlos ni cambiarlos', async () => {
    await expect(
      comoA((tx) =>
        tx.ajustePlataforma.create({ data: { clave: 'datos_transferencia', valor: 'Mi cuenta' } }),
      ),
    ).rejects.toThrow();
    const cambiados = await comoA((tx) =>
      tx.ajustePlataforma.updateMany({ data: { valor: 'Mi cuenta' } }),
    );
    expect(cambiados.count).toBe(0);
    expect(
      (
        await migrador.prisma.ajustePlataforma.findUniqueOrThrow({
          where: { clave: 'datos_transferencia' },
        })
      ).valor,
    ).toBe('Cuenta de prueba');
  });

  it('el superadmin los cambia, y no se admiten otras claves', async () => {
    const cambiados = await comoSuperadmin(null, (tx) =>
      tx.ajustePlataforma.updateMany({
        where: { clave: 'datos_transferencia' },
        data: { valor: 'Cuenta nueva', actualizadoPorId: superadminId },
      }),
    );
    expect(cambiados.count).toBe(1);
    await expect(
      migrador.prisma.ajustePlataforma.create({ data: { clave: 'otra_cosa', valor: 'x' } }),
    ).rejects.toThrow();
  });
});
