import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  cobroDeSuscripcion,
  diaDe,
  hoyEnChile,
  type AjustesPlataforma,
  type FechaISO,
  type MiSuscripcion,
  type PagoSuscripcion,
  type PlanComercial,
  type Suscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Día de cobro común (diseño 2026-12-14): todos los gimnasios pagan el mismo día del mes, el
 * primer pago es proporcional y un pago atrasado ya no mueve el día. Las fechas son fijas y
 * pasadas (un pago no puede ser futuro); el precio del plan es el del ejemplo del diseño.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const PRECIO = 39_990;
const hoy = hoyEnChile();

type Metodo = 'GET' | 'POST' | 'PUT';
const pedir = (metodo: Metodo, url: string, payload?: object, t = token) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(t), ...(payload ? { payload } : {}) });

async function crearPlan() {
  const respuesta = await pedir('POST', '/v1/plataforma/planes', {
    nombre: `Plan ${randomUUID().slice(0, 8)}`,
    precioMensual: PRECIO,
    topeSocios: 200,
  });
  expect(respuesta.statusCode, respuesta.body).toBe(201);
  return respuesta.json<{ plan: PlanComercial }>().plan;
}

const datosSuscripcion = (planId: string, cambios: object = {}) => ({
  planId,
  precioMensual: null,
  motivoPrecio: null,
  pruebaHasta: null,
  referidoPorId: null,
  notas: null,
  ...cambios,
});

const guardarSuscripcion = (gimnasioId: string, planId: string, cambios: object = {}) =>
  pedir(
    'PUT',
    `/v1/plataforma/gimnasios/${gimnasioId}/suscripcion`,
    datosSuscripcion(planId, cambios),
  );

async function suscribir(gimnasioId: string, planId: string, cambios: object = {}) {
  const respuesta = await guardarSuscripcion(gimnasioId, planId, cambios);
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<{ suscripcion: Suscripcion }>().suscripcion;
}

const pagar = (gimnasioId: string, cambios: object = {}) =>
  pedir('POST', `/v1/plataforma/gimnasios/${gimnasioId}/suscripcion/pagos`, {
    meses: 1,
    monto: null,
    fechaPago: '2026-01-15',
    referencia: 'Transferencia 123',
    documento: null,
    ...cambios,
  });

async function pagarBien(gimnasioId: string, cambios: object = {}) {
  const respuesta = await pagar(gimnasioId, cambios);
  expect(respuesta.statusCode, respuesta.body).toBe(201);
  return respuesta.json<{ pago: PagoSuscripcion; suscripcion: Suscripcion }>();
}

/** Un gimnasio con suscripción, y la fila tal como quedó en la base. */
async function conSuscripcion(cambios: object = {}) {
  const plan = await crearPlan();
  const gimnasio = await crearGimnasio(migrador.prisma);
  const suscripcion = await suscribir(gimnasio.id, plan.id, cambios);
  return { plan, gimnasio, suscripcion };
}

/** Una fecha de la base (medianoche UTC) a partir de AAAA-MM-DD. */
const aDate = (fecha: string) => new Date(`${fecha}T00:00:00.000Z`);

const fila = (gimnasioId: string) =>
  migrador.prisma.suscripcion.findUniqueOrThrow({ where: { gimnasioId } });

/** Deja la suscripción como la de un gimnasio que ya existía (sin inicio) o con otro estado. */
const forzar = (
  gimnasioId: string,
  data: { inicio?: string | null; vigenteHasta?: string | null; diaCobro?: number | null },
) =>
  migrador.prisma.suscripcion.update({
    where: { gimnasioId },
    data: {
      ...(data.inicio === undefined
        ? {}
        : { inicio: data.inicio === null ? null : aDate(data.inicio) }),
      ...(data.vigenteHasta === undefined
        ? {}
        : { vigenteHasta: data.vigenteHasta === null ? null : aDate(data.vigenteHasta) }),
      ...(data.diaCobro === undefined ? {} : { diaCobro: data.diaCobro }),
    },
  });

const ajustes = async () =>
  (await pedir('GET', '/v1/plataforma/ajustes')).json<AjustesPlataforma>();
const fijarDiaPlataforma = (diaCobro: number) =>
  pedir('PUT', '/v1/plataforma/ajustes', { diaCobro });

describe('asignar un plan', () => {
  it('guarda inicio y día de cobro (por defecto, hoy y el de la plataforma)', async () => {
    const { gimnasio, suscripcion } = await conSuscripcion();
    expect(suscripcion).toMatchObject({ inicio: hoy, diaCobro: 25 });
    const guardada = await fila(gimnasio.id);
    expect(guardada.inicio?.toISOString().slice(0, 10)).toBe(hoy);
    expect(guardada.diaCobro).toBe(25);
  });

  it('usa el día de cobro de la plataforma que esté vigente', async () => {
    expect((await fijarDiaPlataforma(20)).statusCode).toBe(200);
    try {
      const { suscripcion } = await conSuscripcion();
      expect(suscripcion.diaCobro).toBe(20);
    } finally {
      await fijarDiaPlataforma(25);
    }
  });

  it('acepta un inicio y un día propios, y el 31', async () => {
    const { plan, gimnasio, suscripcion } = await conSuscripcion({
      inicio: '2026-01-15',
      diaCobro: 10,
    });
    expect(suscripcion).toMatchObject({ inicio: '2026-01-15', diaCobro: 10 });
    const otro = await suscribir(gimnasio.id, plan.id, { inicio: '2026-01-15', diaCobro: 31 });
    expect(otro.diaCobro).toBe(31);
  });

  it('al editar, sin inicio ni día no los cambia; inicio nulo lo quita', async () => {
    const { plan, gimnasio } = await conSuscripcion({ inicio: '2026-01-15', diaCobro: 10 });
    const sinCambios = await suscribir(gimnasio.id, plan.id, { notas: 'Solo una nota' });
    expect(sinCambios).toMatchObject({ inicio: '2026-01-15', diaCobro: 10 });
    const sinInicio = await suscribir(gimnasio.id, plan.id, { inicio: null });
    expect(sinInicio).toMatchObject({ inicio: null, diaCobro: 10 });
  });

  it('rechaza un día de cobro fuera de 1 a 31', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    for (const diaCobro of [0, 32]) {
      const respuesta = await guardarSuscripcion(gimnasio.id, plan.id, { diaCobro });
      expect(respuesta.statusCode, String(diaCobro)).toBe(400);
    }
  });
});

describe('el cobro de un pago', () => {
  it('el primer pago desde el inicio cobra el tramo proporcional hasta el 25', async () => {
    const corto = await conSuscripcion({ inicio: '2026-01-15', diaCobro: 25 });
    const { pago, suscripcion } = await pagarBien(corto.gimnasio.id, { fechaPago: '2026-01-15' });
    expect(pago).toMatchObject({ monto: 13_330, meses: 1, vigenteHasta: '2026-01-25' });
    expect(suscripcion.vigenteHasta).toBe('2026-01-25');

    const tres = await conSuscripcion({ inicio: '2026-01-22', diaCobro: 25 });
    const unMesMas = await pagarBien(tres.gimnasio.id, { fechaPago: '2026-01-22' });
    expect(unMesMas.pago).toMatchObject({ monto: 43_989, vigenteHasta: '2026-02-25' });
  });

  it('un monto propio reemplaza al calculado', async () => {
    const { gimnasio } = await conSuscripcion({ inicio: '2026-01-15', diaCobro: 25 });
    const { pago } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-15', monto: 9_000 });
    expect(pago).toMatchObject({ monto: 9_000, vigenteHasta: '2026-01-25' });
  });

  it('empezar el día de cobro y pagar 2 meses cobra meses completos', async () => {
    const { gimnasio } = await conSuscripcion({ inicio: '2026-01-25', diaCobro: 25 });
    const { pago } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-25', meses: 2 });
    expect(pago).toMatchObject({ monto: 79_980, vigenteHasta: '2026-03-25' });
  });

  it('un pago atrasado no cambia el día de cobro', async () => {
    const { gimnasio } = await conSuscripcion({ inicio: '2026-01-15', diaCobro: 25 });
    await forzar(gimnasio.id, { vigenteHasta: '2026-01-25' });
    const { pago, suscripcion } = await pagarBien(gimnasio.id, { fechaPago: '2026-02-03' });
    expect(pago).toMatchObject({
      monto: 29_326,
      vencimientoAnterior: '2026-01-25',
      vigenteHasta: '2026-02-25',
    });
    expect(suscripcion.diaCobro).toBe(25);
    expect((await fila(gimnasio.id)).diaCobro).toBe(25);
  });

  it('un gimnasio con día 10 que paga a tiempo sigue igual que antes', async () => {
    // Un gimnasio que ya existía: sin inicio y con el día de su primer pago.
    const { gimnasio } = await conSuscripcion({ diaCobro: 10 });
    await forzar(gimnasio.id, { inicio: null, vigenteHasta: '2026-01-10' });
    const { pago, suscripcion } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-08' });
    expect(pago).toMatchObject({
      monto: PRECIO,
      meses: 1,
      vencimientoAnterior: '2026-01-10',
      vigenteHasta: '2026-02-10',
    });
    expect(suscripcion.diaCobro).toBe(10);
    const dos = await pagarBien(gimnasio.id, { fechaPago: '2026-01-09', meses: 2 });
    expect(dos.pago).toMatchObject({ monto: 2 * PRECIO, vigenteHasta: '2026-04-10' });
  });

  it('un gimnasio sin día de cobro lo toma de la plataforma en su primer pago', async () => {
    const { gimnasio } = await conSuscripcion();
    await forzar(gimnasio.id, { inicio: null, diaCobro: null });
    const { suscripcion } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-15' });
    expect(suscripcion.diaCobro).toBe(25);
    expect(suscripcion.vigenteHasta).toBe('2026-01-25');
  });

  it('anular el pago devuelve vigencia y día de cobro', async () => {
    const { gimnasio } = await conSuscripcion({ inicio: '2026-01-15' });
    await forzar(gimnasio.id, { inicio: null, diaCobro: null });
    const { pago } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-15' });
    expect((await fila(gimnasio.id)).diaCobro).toBe(25);

    const anulado = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${pago.id}/anular`,
      { motivo: 'Se registró por error' },
    );
    expect(anulado.statusCode, anulado.body).toBe(200);
    const restaurada = await fila(gimnasio.id);
    expect(restaurada.vigenteHasta).toBeNull();
    expect(restaurada.diaCobro).toBeNull();
  });

  it('anular un pago a tiempo deja el día de cobro que ya tenía', async () => {
    const { gimnasio } = await conSuscripcion({ diaCobro: 10 });
    await forzar(gimnasio.id, { inicio: null, vigenteHasta: '2026-01-10' });
    const { pago } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-08' });
    const anulado = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${pago.id}/anular`,
      { motivo: 'Se registró por error' },
    );
    expect(anulado.statusCode, anulado.body).toBe(200);
    const restaurada = await fila(gimnasio.id);
    expect(restaurada.vigenteHasta?.toISOString().slice(0, 10)).toBe('2026-01-10');
    expect(restaurada.diaCobro).toBe(10);
  });

  it('anular un pago no deshace un cambio posterior del día de cobro', async () => {
    const { plan, gimnasio } = await conSuscripcion({ diaCobro: 10 });
    await forzar(gimnasio.id, { inicio: null, vigenteHasta: '2026-01-10' });
    const { pago } = await pagarBien(gimnasio.id, { fechaPago: '2026-01-08' });
    await suscribir(gimnasio.id, plan.id, { diaCobro: 25 });
    const anulado = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${pago.id}/anular`,
      { motivo: 'Se registró por error' },
    );
    expect(anulado.statusCode, anulado.body).toBe(200);
    const restaurada = await fila(gimnasio.id);
    expect(restaurada.vigenteHasta?.toISOString().slice(0, 10)).toBe('2026-01-10');
    expect(restaurada.diaCobro).toBe(25);
  });
});

describe('el ajuste del día de cobro', () => {
  it('parte en 25 y solo acepta de 1 a 28', async () => {
    expect((await ajustes()).diaCobro).toBe(25);
    for (const diaCobro of [0, 29]) {
      expect((await fijarDiaPlataforma(diaCobro)).statusCode, String(diaCobro)).toBe(400);
    }
    expect((await fijarDiaPlataforma(1.5)).statusCode).toBe(400);
    expect((await ajustes()).diaCobro).toBe(25);
    const bien = await fijarDiaPlataforma(28);
    try {
      expect(bien.statusCode, bien.body).toBe(200);
      expect(bien.json<AjustesPlataforma>().diaCobro).toBe(28);
      expect((await ajustes()).diaCobro).toBe(28);
    } finally {
      await fijarDiaPlataforma(25);
    }
  });

  it('solo lo edita el superadmin', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    const tokenAdmin = accessTokenDe(
      await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
    );
    expect(
      (await pedir('PUT', '/v1/plataforma/ajustes', { diaCobro: 10 }, tokenAdmin)).statusCode,
    ).toBe(403);
    expect((await ajustes()).diaCobro).toBe(25);
  });

  it('la auditoría deja el día de cobro antes y después (y no solo el largo)', async () => {
    expect((await fijarDiaPlataforma(20)).statusCode).toBe(200);
    try {
      const filas = await migrador.prisma.auditoria.findMany({
        where: { accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR },
        orderBy: { id: 'desc' },
        take: 1,
      });
      expect(filas[0]?.datos).toEqual({ clave: 'dia_cobro', diaCobro: { antes: 25, despues: 20 } });
    } finally {
      await fijarDiaPlataforma(25);
    }
  });

  it('guardarlo conserva los otros ajustes', async () => {
    await pedir('PUT', '/v1/plataforma/ajustes', { datosTransferencia: 'Banco de Prueba 1' });
    await fijarDiaPlataforma(25);
    expect(await ajustes()).toMatchObject({
      datosTransferencia: 'Banco de Prueba 1',
      diaCobro: 25,
    });
  });
});

describe('Mi suscripción', () => {
  async function conAdmin(cambios: object = {}) {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    const plan = await crearPlan();
    await suscribir(gimnasio.id, plan.id, cambios);
    const tokenAdmin = accessTokenDe(
      await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
    );
    return { gimnasio, tokenAdmin };
  }
  const mia = async (t: string) =>
    (await pedir('GET', '/v1/suscripcion', undefined, t)).json<MiSuscripcion>();

  it('muestra el próximo pago y hasta cuándo cubre', async () => {
    const dia = diaDe(hoy);
    const { gimnasio, tokenAdmin } = await conAdmin({ diaCobro: dia });
    await forzar(gimnasio.id, { inicio: null, vigenteHasta: null });
    const proximo = (await mia(tokenAdmin)).suscripcion?.proximoPago;
    const esperado = cobroDeSuscripcion({
      vigenteHasta: null,
      pruebaHasta: null,
      inicio: null,
      diaCobro: dia,
      fechaPago: hoy,
      meses: 1,
      precio: PRECIO,
    });
    expect(proximo).toEqual({ monto: PRECIO, cubreHasta: esperado.vigenteHasta });
  });

  it('con una mensualidad pagada, el próximo pago sigue desde su vencimiento', async () => {
    const { gimnasio, tokenAdmin } = await conAdmin({ inicio: '2026-01-15', diaCobro: 25 });
    await forzar(gimnasio.id, { vigenteHasta: '2999-01-25' });
    expect((await mia(tokenAdmin)).suscripcion?.proximoPago).toEqual({
      monto: PRECIO,
      cubreHasta: '2999-02-25',
    });
  });

  it('un gimnasio con tramo proporcional ve el monto del tramo', async () => {
    const { gimnasio, tokenAdmin } = await conAdmin({ inicio: '2026-01-15', diaCobro: 25 });
    await forzar(gimnasio.id, { vigenteHasta: null });
    const proximo = (await mia(tokenAdmin)).suscripcion?.proximoPago;
    const esperado = cobroDeSuscripcion({
      vigenteHasta: null,
      pruebaHasta: null,
      inicio: '2026-01-15' as FechaISO,
      diaCobro: 25,
      fechaPago: hoy,
      meses: 1,
      precio: PRECIO,
    });
    expect(proximo).toEqual({ monto: esperado.monto, cubreHasta: esperado.vigenteHasta });
  });

  it('un gimnasio sin pagos con un inicio viejo ve un próximo pago que cubre una fecha futura', async () => {
    const { gimnasio, tokenAdmin } = await conAdmin({ inicio: '2026-01-15', diaCobro: 25 });
    await forzar(gimnasio.id, { vigenteHasta: null });
    const miSuscripcion = (await mia(tokenAdmin)).suscripcion;
    expect(miSuscripcion?.estado).toBe('sin_pago');
    const proximo = miSuscripcion?.proximoPago;
    // Cuenta desde hoy, no desde un inicio de meses atrás: lo contrario lo dejaría vencido.
    const esperado = cobroDeSuscripcion({
      vigenteHasta: null,
      pruebaHasta: null,
      inicio: null,
      diaCobro: 25,
      fechaPago: hoy,
      meses: 1,
      precio: PRECIO,
    });
    expect(proximo).toEqual({ monto: esperado.monto, cubreHasta: esperado.vigenteHasta });
    expect((proximo?.cubreHasta ?? '') >= hoy).toBe(true);
  });

  it('suspendida o cancelada no tiene próximo pago', async () => {
    const { gimnasio, tokenAdmin } = await conAdmin();
    expect((await mia(tokenAdmin)).suscripcion?.proximoPago).not.toBeNull();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: gimnasio.id },
      data: { suspendidaEn: new Date(), motivoSuspension: 'Prueba' },
    });
    expect((await mia(tokenAdmin)).suscripcion?.proximoPago).toBeNull();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: gimnasio.id },
      data: {
        suspendidaEn: null,
        motivoSuspension: null,
        canceladaEn: new Date(),
        motivoCancelacion: 'Prueba',
      },
    });
    expect((await mia(tokenAdmin)).suscripcion?.proximoPago).toBeNull();
  });
});
