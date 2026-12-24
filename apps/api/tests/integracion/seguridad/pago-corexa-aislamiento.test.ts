import { ACCIONES_AUDITORIA, fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { contextoDeCorexa } from '../../../src/modules/pago-corexa/contexto.js';
import { registrarPagoSuscripcion } from '../../../src/modules/plataforma/pagos.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearCobroCorexa,
  crearCuentaCorexa,
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Pagar COREXA en línea: un gimnasio solo lee sus cobros y no escribe nada de dinero. Solo el
 * contexto `app.corexa` (el módulo pago-corexa del servidor) y el superadmin escriben, y siempre
 * sobre el gimnasio del contexto. Se prueba con el rol de la aplicación y sin filtrar por
 * gimnasio, para demostrar que protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let cobroA: { id: string };
let cobroB: { id: string };
let pagoB: { id: string };

const hoy = fechaADate(hoyEnChile());

/** Un gimnasio con suscripción a la plataforma y un pago registrado a mano. */
async function suscribir(gimnasioId: string, planId: string) {
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId, planId, precioMensual: 30_000, vigenteHasta: hoy },
  });
  return migrador.prisma.pagoSuscripcion.create({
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

const datosPago = (gimnasioId: string) => ({
  gimnasioId,
  monto: 30_000,
  meses: 1,
  fechaPago: hoy,
  vigenteHasta: hoy,
});

const datosCobro = (gimnasioId: string, creadoPorId: string) => ({
  gimnasioId,
  creadoPorId,
  monto: 30_000,
  fecha: hoy,
  cubreHasta: hoy,
  expiraEn: new Date(Date.now() + 3_600_000),
});

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  const plan = await migrador.prisma.planComercial.create({
    data: { nombre: `Pago COREXA ${a.gimnasio.id}`, precioMensual: 30_000 },
  });
  await suscribir(a.gimnasio.id, plan.id);
  pagoB = await suscribir(b.gimnasio.id, plan.id);
  await crearCuentaCorexa(migrador.prisma);
  cobroA = await crearCobroCorexa(migrador.prisma, {
    gimnasioId: a.gimnasio.id,
    creadoPorId: a.admin.id,
  });
  cobroB = await crearCobroCorexa(migrador.prisma, {
    gimnasioId: b.gimnasio.id,
    creadoPorId: b.admin.id,
  });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(contexto: ContextoBD, operacion: Operacion<T>) =>
  enContexto(app.prisma, contexto, operacion);
const comoAdminA = <T>(operacion: Operacion<T>) =>
  como(contextoDe(a.admin.id, a.gimnasio.id), operacion);
const comoCorexa = <T>(gimnasioId: string | null, operacion: Operacion<T>) =>
  como(contextoDeCorexa(gimnasioId), operacion);

describe('lo que ve y puede un administrador de gimnasio', () => {
  it('un administrador lee sus cobros y no los de otro gimnasio', async () => {
    const vistos = await comoAdminA((tx) => tx.cobroCorexa.findMany());
    expect(vistos.map((c) => c.id)).toEqual([cobroA.id]);
    expect(JSON.stringify(vistos)).not.toContain(b.gimnasio.id);
  });

  it('un administrador no puede crear ni cambiar cobros, pagos_suscripcion ni suscripciones', async () => {
    const plan = await migrador.prisma.suscripcion.findUniqueOrThrow({
      where: { gimnasioId: a.gimnasio.id },
      select: { planId: true },
    });
    await expect(
      comoAdminA((tx) =>
        tx.suscripcion.create({
          data: { gimnasioId: a.gimnasio.id, planId: plan.planId, precioMensual: 0 },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      comoAdminA((tx) => tx.cobroCorexa.create({ data: datosCobro(a.gimnasio.id, a.admin.id) })),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      comoAdminA((tx) =>
        tx.pagoSuscripcion.create({
          data: { ...datosPago(a.gimnasio.id), enLinea: true },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const cambiados = await comoAdminA(async (tx) => ({
      cobros: (await tx.cobroCorexa.updateMany({ data: { estado: 'vencido' } })).count,
      pagos: (
        await tx.pagoSuscripcion.updateMany({
          data: {
            anulado: true,
            motivoAnulacion: 'x',
            anuladoPorId: a.admin.id,
            anuladoEn: new Date(),
          },
        })
      ).count,
      suscripciones: (await tx.suscripcion.updateMany({ data: { precioMensual: 0 } })).count,
    }));
    expect(cambiados).toEqual({ cobros: 0, pagos: 0, suscripciones: 0 });
  });

  it('un administrador no lee cuenta_corexa ni la cambia', async () => {
    const visto = await comoAdminA(async (tx) => ({
      cuentas: await tx.cuentaCorexa.findMany(),
      cambiadas: (await tx.cuentaCorexa.updateMany({ data: { encendido: false } })).count,
    }));
    expect(visto).toEqual({ cuentas: [], cambiadas: 0 });
  });
});

describe('el contexto corexa', () => {
  it('sin gimnasio lee la cuenta y los cobros de todos, y el superadmin también', async () => {
    for (const contexto of [
      contextoDeCorexa(null),
      { usuarioId: superadminId, gimnasioId: null, superadmin: true },
    ]) {
      const visto = await como(contexto, async (tx) => ({
        cuentas: await tx.cuentaCorexa.count(),
        cobros: (await tx.cobroCorexa.findMany()).map((c) => c.id),
      }));
      expect(visto.cuentas).toBe(1);
      expect(visto.cobros).toEqual(expect.arrayContaining([cobroA.id, cobroB.id]));
    }
  });

  it('da de alta y cambia en cada tabla nueva', async () => {
    await migrador.prisma.cuentaCorexa.deleteMany();
    const cuenta = await comoCorexa(null, async (tx) => {
      await tx.cuentaCorexa.create({ data: {} });
      return tx.cuentaCorexa.update({ where: { id: 1 }, data: { vendedorId: '222' } });
    });
    expect(cuenta.vendedorId).toBe('222');

    const cobro = await comoCorexa(a.gimnasio.id, async (tx) => {
      const creado = await tx.cobroCorexa.create({
        data: datosCobro(a.gimnasio.id, a.admin.id),
      });
      return tx.cobroCorexa.update({ where: { id: creado.id }, data: { estado: 'vencido' } });
    });
    expect(cobro.estado).toBe('vencido');
    await migrador.prisma.cobroCorexa.delete({ where: { id: cobro.id } });
    await crearCuentaCorexa(migrador.prisma);
  });

  it('el contexto corexa del gimnasio A no escribe en B', async () => {
    await expect(
      comoCorexa(a.gimnasio.id, (tx) =>
        tx.cobroCorexa.create({ data: datosCobro(b.gimnasio.id, b.admin.id) }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      comoCorexa(a.gimnasio.id, (tx) =>
        tx.pagoSuscripcion.create({ data: { ...datosPago(b.gimnasio.id), enLinea: true } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const cambiados = await comoCorexa(a.gimnasio.id, async (tx) => ({
      cobros: (
        await tx.cobroCorexa.updateMany({ where: { id: cobroB.id }, data: { estado: 'vencido' } })
      ).count,
      suscripciones: (
        await tx.suscripcion.updateMany({
          where: { gimnasioId: b.gimnasio.id },
          data: { vigenteHasta: new Date('2099-01-01') },
        })
      ).count,
    }));
    expect(cambiados).toEqual({ cobros: 0, suscripciones: 0 });
  });

  it('un cobro no puede apuntar al pago de otro gimnasio', async () => {
    await expect(
      comoCorexa(a.gimnasio.id, (tx) =>
        tx.cobroCorexa.update({ where: { id: cobroA.id }, data: { pagoId: pagoB.id } }),
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it('no cambia el monto, las fechas ni quién abrió un cobro', async () => {
    for (const data of [
      { monto: 1 },
      { cubreHasta: new Date('2099-01-01') },
      { expiraEn: new Date('2099-01-01') },
      { creadoPorId: superadminId },
    ]) {
      await expect(
        comoCorexa(a.gimnasio.id, (tx) =>
          tx.cobroCorexa.updateMany({ where: { id: cobroA.id }, data }),
        ),
      ).rejects.toThrow(SIN_PERMISO);
    }
  });

  it('el contexto corexa no inserta un pago con en_linea = false ni anula pagos', async () => {
    await expect(
      comoCorexa(a.gimnasio.id, (tx) =>
        tx.pagoSuscripcion.create({
          data: { ...datosPago(a.gimnasio.id), registradoPorId: a.admin.id },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const anulados = await comoCorexa(a.gimnasio.id, (tx) =>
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

  it('no deja el permiso en la conexión para la transacción siguiente', async () => {
    const unaSola = conectarComoApp(1);
    try {
      await enContexto(unaSola.prisma, contextoDeCorexa(null), (tx) => tx.cuentaCorexa.count());
      const despues = await enContexto(
        unaSola.prisma,
        contextoDe(a.admin.id, a.gimnasio.id),
        (tx) => tx.cuentaCorexa.count(),
      );
      expect(despues).toBe(0);
    } finally {
      await unaSola.cerrar();
    }
  });
});

describe('las reglas de las tablas', () => {
  it('un pago sin registrado_por y en_linea = false viola el CHECK', async () => {
    await expect(
      migrador.prisma.pagoSuscripcion.create({ data: datosPago(a.gimnasio.id) }),
    ).rejects.toThrow(/pagos_suscripcion_en_linea_check/);
    await expect(
      migrador.prisma.pagoSuscripcion.create({
        data: { ...datosPago(a.gimnasio.id), enLinea: true, registradoPorId: superadminId },
      }),
    ).rejects.toThrow(/pagos_suscripcion_en_linea_check/);
  });

  it('un cobro aplicado exige su pago y uno resuelto, quién y por qué', async () => {
    await expect(
      migrador.prisma.cobroCorexa.update({
        where: { id: cobroA.id },
        data: { estado: 'aplicado' },
      }),
    ).rejects.toThrow(/cobros_corexa_aplicado_check/);
    await expect(
      migrador.prisma.cobroCorexa.update({
        where: { id: cobroA.id },
        data: { estado: 'resuelto' },
      }),
    ).rejects.toThrow(/cobros_corexa_resuelto_check/);
  });

  it('la cuenta de la plataforma no se enciende sin estar conectada', async () => {
    await expect(
      migrador.prisma.cuentaCorexa.update({
        where: { id: 1 },
        data: { accessTokenCifrado: null },
      }),
    ).rejects.toThrow(/cuenta_corexa_encendido_check/);
  });

  it('un gimnasio con un cobro no se elimina', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await crearCobroCorexa(migrador.prisma, { gimnasioId: gimnasio.id, creadoPorId: admin.id });
    const filas = await como(
      { usuarioId: superadminId, gimnasioId: gimnasio.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(filas[0]?.resultado).toBe('con_pagos');
  });
});

describe('registrar el pago en línea', () => {
  it('lo registra el contexto corexa, sin usuario y extendiendo la vigencia', async () => {
    const resultado = await comoCorexa(a.gimnasio.id, (tx) =>
      registrarPagoSuscripcion(tx, {
        gimnasioId: a.gimnasio.id,
        usuarioId: null,
        enLinea: true,
        origen: 'pago_en_linea',
        datos: {
          fechaPago: hoyEnChile(),
          meses: 1,
          monto: null,
          referencia: null,
          documento: null,
        },
      }),
    );
    expect(resultado.pago).toMatchObject({ enLinea: true, registradoPorId: null });
    expect(resultado.suscripcion?.vigenteHasta?.getTime()).toBeGreaterThan(hoy.getTime());
    const auditado = await migrador.prisma.auditoria.findFirstOrThrow({
      where: {
        gimnasioId: a.gimnasio.id,
        accion: ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_REGISTRAR,
        entidadId: resultado.pago.id,
      },
    });
    expect(auditado.usuarioId).toBeNull();
    expect(auditado.datos).toMatchObject({ origen: 'pago_en_linea' });
  });
});
