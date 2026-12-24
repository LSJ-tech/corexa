import { randomUUID } from 'node:crypto';
import {
  CODIGOS_ERROR,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type MiSuscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { conToken, crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import { crearCuentaCobro } from '../../apoyo/fabricas.js';
import {
  abrirCobro,
  conectarCuentaCorexa,
  crearGimnasioConSuscripcion,
  DIA_DE_COBRO,
  iniciarSesion,
  pagarEnLinea,
  PRECIO_COREXA,
  revisarPago,
  type DatosSuscripcion,
} from '../../apoyo/pago-corexa.js';

/** El botón "Pagar" de Mi suscripción: cuándo se puede y qué cobro queda abierto. */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let superadmin: { id: string; token: string };

/** La cuenta y los cobros son globales: cada prueba parte sin cobros y con la cuenta encendida. */
async function limpiar() {
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  superadmin = await iniciarSesion(prueba, migrador.prisma, null, 'superadmin');
});

beforeEach(async () => {
  await limpiar();
  await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId);
  prueba.pagos.preferencias.length = 0;
});

afterAll(async () => {
  await limpiar();
  await prueba.cerrar();
  await migrador.cerrar();
});

const escenario = (datos?: DatosSuscripcion) =>
  crearGimnasioConSuscripcion(prueba, migrador.prisma, datos);

type Escenario = Awaited<ReturnType<typeof escenario>>;

const miSuscripcion = async (token: string) => {
  const respuesta = await prueba.app.inject({
    method: 'GET',
    url: '/v1/suscripcion',
    remoteAddress: ipNueva(),
    headers: conToken(token),
  });
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<MiSuscripcion>();
};

const cobrosDe = (e: Escenario) =>
  migrador.prisma.cobroCorexa.findMany({
    where: { gimnasioId: e.gimnasio.id },
    orderBy: { id: 'asc' },
  });

const urlDe = (respuesta: Awaited<ReturnType<typeof pagarEnLinea>>) =>
  respuesta.json<{ urlPago: string }>().urlPago;

async function esperarQueNoSePuedaPagar(e: Escenario) {
  expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual({
    puede: false,
    enRevision: false,
  });
  const respuesta = await pagarEnLinea(prueba, e.admin.token);
  expect(respuesta.statusCode, respuesta.body).toBe(409);
  expect(await cobrosDe(e)).toHaveLength(0);
  expect(prueba.pagos.preferencias).toHaveLength(0);
}

describe('crear el cobro', () => {
  it('crea una preferencia de 39.990 con la cuenta de la plataforma, aunque el gimnasio tenga la suya', async () => {
    const e = await escenario();
    await crearCuentaCobro(migrador.prisma, e.gimnasio.id, {
      conectada: true,
      vendedorId: '999999',
    });
    const cuenta = await migrador.prisma.cuentaCorexa.findUniqueOrThrow({ where: { id: 1 } });
    expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual({
      puede: true,
      enRevision: false,
    });

    const respuesta = await pagarEnLinea(prueba, e.admin.token);

    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const [cobro] = await cobrosDe(e);
    if (cobro === undefined) throw new Error('No quedó el cobro.');
    const vigente = sumarMesesConDia(hoyEnChile(), 1, DIA_DE_COBRO);
    expect(cobro).toMatchObject({
      monto: PRECIO_COREXA,
      estado: 'creado',
      creadoPorId: e.admin.id,
      urlPago: urlDe(respuesta),
    });
    expect(dateAFecha(cobro.fecha)).toBe(hoyEnChile());
    expect(dateAFecha(cobro.vigenteDesde as Date)).toBe(vigente);
    expect(dateAFecha(cobro.cubreHasta)).toBe(sumarMesesConDia(vigente, 1, DIA_DE_COBRO));
    expect(cobro.expiraEn.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(cobro.expiraEn.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000);

    expect(prueba.pagos.preferencias).toEqual([
      expect.objectContaining({
        referencia: `corexa-${cobro.id}`,
        titulo: `COREXA Gym · ${e.plan.nombre}`,
        monto: PRECIO_COREXA,
        expiraEn: cobro.expiraEn,
        urlVuelta: `${prueba.config.APP_URL}/suscripcion?cobro=${cobro.id}`,
        urlAviso: `${prueba.config.API_URL}/v1/pago-corexa/avisos/${cuenta.codigoAviso}`,
      }),
    ]);
  });

  it.each([
    ['en prueba', { vigenteHasta: null, pruebaHasta: sumarDias(hoyEnChile(), 10) }],
    ['vencido', { vigenteHasta: sumarDias(hoyEnChile(), -20) }],
  ])('%s cobra lo que muestra el próximo pago', async (_caso, datos) => {
    const e = await escenario(datos);
    const { suscripcion, pagoEnLinea } = await miSuscripcion(e.admin.token);
    expect(pagoEnLinea).toEqual({ puede: true, enRevision: false });

    const cobro = await abrirCobro(prueba, migrador.prisma, e);

    expect(cobro.monto).toBe(suscripcion?.proximoPago?.monto);
    expect(dateAFecha(cobro.cubreHasta)).toBe(suscripcion?.proximoPago?.cubreHasta);
    expect(prueba.pagos.preferencias.at(-1)?.monto).toBe(cobro.monto);
  });

  it('dos pedidos a la vez dejan un cobro y la misma dirección de pago', async () => {
    const e = await escenario();

    const [una, otra] = await Promise.all([
      pagarEnLinea(prueba, e.admin.token),
      pagarEnLinea(prueba, e.admin.token),
    ]);

    expect([una.statusCode, otra.statusCode]).toEqual([200, 200]);
    expect(urlDe(una)).toBe(urlDe(otra));
    expect(await cobrosDe(e)).toHaveLength(1);
  });

  it('al repetir reutiliza el cobro; si cambió el precio, crea otro', async () => {
    const e = await escenario();
    const primera = await pagarEnLinea(prueba, e.admin.token);
    expect(urlDe(await pagarEnLinea(prueba, e.admin.token))).toBe(urlDe(primera));
    expect(await cobrosDe(e)).toHaveLength(1);
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: e.gimnasio.id },
      data: { precioMensual: 45_000 },
    });

    const segunda = await pagarEnLinea(prueba, e.admin.token);

    expect(urlDe(segunda)).not.toBe(urlDe(primera));
    expect((await cobrosDe(e)).map((cobro) => cobro.monto)).toEqual([PRECIO_COREXA, 45_000]);
  });

  it.each([
    [9, 2],
    [11, 1],
  ])('a un cobro con %i minutos por delante le siguen %i cobro(s)', async (minutos, cuantos) => {
    const e = await escenario();
    const cobro = await abrirCobro(prueba, migrador.prisma, e);
    await migrador.prisma.cobroCorexa.update({
      where: { id: cobro.id },
      data: { expiraEn: new Date(Date.now() + minutos * 60_000) },
    });

    await abrirCobro(prueba, migrador.prisma, e);

    expect(await cobrosDe(e)).toHaveLength(cuantos);
  });

  it('un cobro que ya venció no se reutiliza', async () => {
    const e = await escenario();
    const cobro = await abrirCobro(prueba, migrador.prisma, e);
    await migrador.prisma.cobroCorexa.update({
      where: { id: cobro.id },
      data: { expiraEn: new Date(Date.now() - 1_000) },
    });

    await abrirCobro(prueba, migrador.prisma, e);

    expect(await cobrosDe(e)).toHaveLength(2);
  });

  it('si Mercado Pago no responde da 503 y al repetir sigue con el mismo cobro', async () => {
    const e = await escenario();
    prueba.pagos.fallarSiguiente(true);

    const fallida = await pagarEnLinea(prueba, e.admin.token);

    expect(fallida.statusCode, fallida.body).toBe(503);
    const [pendiente] = await cobrosDe(e);
    expect(pendiente).toMatchObject({ estado: 'creado', urlPago: null });

    const repetida = await pagarEnLinea(prueba, e.admin.token);
    expect(repetida.statusCode, repetida.body).toBe(200);
    expect(await cobrosDe(e)).toEqual([
      expect.objectContaining({ id: pendiente?.id, urlPago: urlDe(repetida) }),
    ]);
  });
});

describe('cuándo no se puede pagar', () => {
  it('con los pagos apagados', async () => {
    const e = await escenario();
    await migrador.prisma.cuentaCorexa.update({ where: { id: 1 }, data: { encendido: false } });
    await esperarQueNoSePuedaPagar(e);
  });

  it('sin cuenta conectada', async () => {
    const e = await escenario();
    await migrador.prisma.cuentaCorexa.deleteMany();
    await esperarQueNoSePuedaPagar(e);
  });

  it.each([
    ['suspendida', { suspendidaEn: new Date(), motivoSuspension: 'Prueba' }],
    ['cancelada', { canceladaEn: new Date(), motivoCancelacion: 'Prueba' }],
  ])('con la suscripción %s', async (_caso, cambios) => {
    const e = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: e.gimnasio.id },
      data: cambios,
    });
    await esperarQueNoSePuedaPagar(e);
  });

  it('sin nada que cobrar (precio cero)', async () => {
    const e = await escenario({ precioMensual: 0 });
    await esperarQueNoSePuedaPagar(e);
  });

  it('con un aviso de transferencia pendiente', async () => {
    const e = await escenario();
    await migrador.prisma.avisoPagoSuscripcion.create({
      data: {
        gimnasioId: e.gimnasio.id,
        fechaPago: fechaADate(hoyEnChile()),
        monto: PRECIO_COREXA,
        meses: 1,
        reportadoPorId: e.admin.id,
      },
    });
    await esperarQueNoSePuedaPagar(e);
  });

  it('con un pedido de Pro pendiente', async () => {
    const e = await escenario();
    const pro = await migrador.prisma.planComercial.create({
      data: { nombre: `Pro ${randomUUID().slice(0, 8)}`, precioMensual: 59_990 },
    });
    await migrador.prisma.solicitudPlan.create({
      data: {
        gimnasioId: e.gimnasio.id,
        planPedidoId: pro.id,
        tipo: 'sin_cobro',
        monto: 0,
        meses: 0,
        dias: 0,
        planAnteriorId: e.plan.id,
        precioAnterior: PRECIO_COREXA,
        pedidoPorId: e.admin.id,
      },
    });
    await esperarQueNoSePuedaPagar(e);
  });

  it('encendido pero sin un token que sirva: 409', async () => {
    const e = await escenario();
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: {
        refreshTokenCifrado: cifrar('refresco-viejo', CLAVE_CIFRADO_PRUEBA),
        tokenExpiraEn: new Date(Date.now() + 3_600_000),
      },
    });
    prueba.pagos.fallarSiguiente(false);

    const respuesta = await pagarEnLinea(prueba, e.admin.token);

    expect(respuesta.statusCode, respuesta.body).toBe(409);
    expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
      CODIGOS_ERROR.CONFLICTO,
    );
    expect(prueba.pagos.preferencias).toHaveLength(0);
  });
});

describe('con un pago por revisar', () => {
  it('no se puede pagar otra vez hasta que se resuelve, y todos ven que está en revisión', async () => {
    const e = await escenario();
    const otro = await escenario();
    const cobro = await abrirCobro(prueba, migrador.prisma, e);
    const motivo = 'Ya cambió el vencimiento';
    await migrador.prisma.cobroCorexa.update({
      where: { id: cobro.id },
      data: { estado: 'por_revisar', motivo },
    });
    const enRevision = { puede: false, enRevision: true };

    expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual(enRevision);
    const respuesta = await pagarEnLinea(prueba, e.admin.token);
    expect(respuesta.statusCode, respuesta.body).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Recibimos tu pago y lo estamos revisando. No pagues de nuevo.',
    );
    expect(await cobrosDe(e)).toHaveLength(1);
    // El de otro gimnasio no lo afecta.
    expect((await miSuscripcion(otro.admin.token)).pagoEnLinea).toEqual({
      puede: true,
      enRevision: false,
    });

    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${e.gimnasio.id}`,
      headers: conToken(superadmin.token),
    });
    const soporte = entrada.json<{ accessToken: string }>().accessToken;
    expect((await miSuscripcion(soporte)).pagoEnLinea).toEqual(enRevision);

    // Se avisa aunque los pagos estén apagados.
    await migrador.prisma.cuentaCorexa.update({ where: { id: 1 }, data: { encendido: false } });
    expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual(enRevision);
    await migrador.prisma.cuentaCorexa.update({ where: { id: 1 }, data: { encendido: true } });

    const resuelto = await prueba.app.inject({
      method: 'POST',
      url: `/v1/plataforma/pago-corexa/cobros/${cobro.id}/resolver`,
      remoteAddress: ipNueva(),
      headers: conToken(superadmin.token),
      payload: { nota: 'Lo devolví', motivo },
    });
    expect(resuelto.statusCode, resuelto.body).toBe(204);
    expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual({
      puede: true,
      enRevision: false,
    });
    expect((await pagarEnLinea(prueba, e.admin.token)).statusCode).toBe(200);
  });
});

describe('con un pago ya aplicado que hay que revisar', () => {
  it.each(['una devolución', 'un contracargo', 'un segundo pago'] as const)(
    '%s no dice que está en revisión ni impide pagar',
    async (caso) => {
      const e = await escenario();
      const cobro = await abrirCobro(prueba, migrador.prisma, e);
      const referencia = `corexa-${cobro.id}`;
      const pago = prueba.pagos.aprobar(referencia);
      await revisarPago(prueba, e.admin.token, cobro.id, { pagoProveedorId: pago.id });
      let avisado = pago.id;
      if (caso === 'una devolución') prueba.pagos.devolver(pago.id);
      else if (caso === 'un contracargo') prueba.pagos.contracargar(pago.id);
      else avisado = prueba.pagos.aprobar(referencia).id;
      await revisarPago(prueba, e.admin.token, cobro.id, { pagoProveedorId: avisado });
      const [revisado] = await cobrosDe(e);
      expect(revisado).toMatchObject({ estado: 'por_revisar' });
      expect(revisado?.pagoId).not.toBeNull();

      expect((await miSuscripcion(e.admin.token)).pagoEnLinea).toEqual({
        puede: true,
        enRevision: false,
      });
      const respuesta = await pagarEnLinea(prueba, e.admin.token);
      expect(respuesta.statusCode, respuesta.body).toBe(200);
      expect(await cobrosDe(e)).toHaveLength(2);
    },
  );
});

describe('quién puede pagar', () => {
  it('staff, entrenador y soporte reciben 403; soporte no ve el botón', async () => {
    const e = await escenario();
    const staff = await iniciarSesion(prueba, migrador.prisma, e.gimnasio.id, 'staff');
    const entrenador = await iniciarSesion(prueba, migrador.prisma, e.gimnasio.id, 'entrenador');
    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${e.gimnasio.id}`,
      headers: conToken(superadmin.token),
    });
    expect(entrada.statusCode, entrada.body).toBe(200);
    const soporte = entrada.json<{ accessToken: string }>().accessToken;

    for (const token of [staff.token, entrenador.token, soporte]) {
      const respuestas = await Promise.all([
        pagarEnLinea(prueba, token),
        revisarPago(prueba, token, randomUUID()),
      ]);
      expect(respuestas.map((respuesta) => respuesta.statusCode)).toEqual([403, 403]);
    }
    expect(await cobrosDe(e)).toHaveLength(0);
    expect((await miSuscripcion(soporte)).pagoEnLinea).toEqual({ puede: false, enRevision: false });
  });
});
