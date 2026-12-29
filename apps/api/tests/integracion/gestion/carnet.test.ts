import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  contenidoQr,
  fechaADate,
  hoyEnChile,
  LADOS_ICONO,
  sumarDias,
  type Carnet,
  type CodigoSocio,
  type RespuestaTablet,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { iconoDeCorexa } from '../../../src/modules/carnet/icono.js';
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
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
  rutFicticio,
} from '../../apoyo/fabricas.js';
import { pngLiso } from '../../apoyo/png.js';

/**
 * Mi carnet: la ruta pública del enlace personal, el cambio de código y los correos que lo llevan.
 * Sin sesión, el gimnasio y el socio salen del código.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const PRECIO = 25_000;

interface Opciones {
  /** La función de Mi carnet encendida (por defecto, sí). */
  carnet?: boolean;
  /** El plan comercial incluye `cobro_en_linea`, con la cuenta conectada y encendida. */
  pro?: boolean;
  /** Días para el vencimiento (negativo: ya venció). `null`: sin membresía. */
  dias?: number | null;
  estado?: 'activa' | 'congelada';
  activo?: boolean;
  aceptaCorreo?: boolean;
}

/** Un gimnasio con su admin y su entrenador, un plan mensual y un socio. */
async function escenario(opciones: Opciones = {}) {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma);
  await migrador.prisma.gimnasio.update({
    where: { id: gimnasio.id },
    data: { carnetSocio: opciones.carnet ?? true },
  });
  const comercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: opciones.pro === true ? ['cobro_en_linea'] : [],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: comercial.id, precioMensual: 30_000 },
  });
  if (opciones.pro === true) {
    const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { id: cuenta.id },
      data: { accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA) },
    });
  }
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const creado = await crearSocio(migrador.prisma, gimnasio.id);
  const acepta = opciones.aceptaCorreo ?? true;
  const socio = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      nombre: 'Ana María',
      email: `socio.${randomUUID()}@example.com`,
      aceptaCorreo: acepta,
      aceptaCorreoEn: acepta ? new Date() : null,
      activo: opciones.activo ?? true,
    },
  });
  const dias = opciones.dias === undefined ? 30 : opciones.dias;
  const vencimiento = sumarDias(hoyEnChile(), dias ?? 0);
  if (dias !== null) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: admin.id,
      estado: opciones.estado,
    });
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: {
        inicio: fechaADate(sumarDias(vencimiento, -30)),
        vencimiento: fechaADate(vencimiento),
      },
    });
  }
  return { gimnasio, admin, plan, socio, vencimiento };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

async function tokenDe(e: Escenario, rol: 'admin' | 'entrenador' = 'admin') {
  if (rol === 'admin') return accessTokenDe(await login(prueba.app, e.admin.email));
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId: e.gimnasio.id, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return accessTokenDe(await login(prueba.app, usuario.email));
}

const ver = (codigo: string, ip = ipNueva(), en = prueba) =>
  en.app.inject({
    method: 'GET',
    url: `/v1/carnet/${codigo}`,
    headers: { origin: origen },
    remoteAddress: ip,
  });

const pedir = (metodo: 'GET' | 'POST', url: string, token: string) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(token) });

const enBase = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const enlacesDe = (socioId: string) => migrador.prisma.enlacePago.findMany({ where: { socioId } });
const correosA = (email: string | null) =>
  prueba.canales.correo.correos.filter((c) => c.destino === email);
const urlDelCarnet = (codigo: string) => `${prueba.config.APP_URL}/carnet/${codigo}`;

describe('GET /v1/carnet/:codigo', () => {
  it.each([
    ['al día', 30, 'vigente'],
    ['por vencer', 2, 'vigente'],
    ['que vence hoy', 0, 'vigente'],
    ['que venció ayer', -1, 'vencido'],
    ['moroso', -20, 'vencido'],
  ] as const)('socio %s: QR y su vencimiento', async (_caso, dias, estado) => {
    const e = await escenario({ dias });

    const respuesta = await ver(e.socio.codigoCarnet);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers['cache-control']).toBe('no-store');
    expect(respuesta.json<Carnet>()).toEqual({
      tipo: 'carnet',
      gimnasio: e.gimnasio.nombre,
      nombre: 'Ana',
      contenido: contenidoQr(e.socio.codigoAcceso),
      plan: { estado, vencimiento: e.vencimiento },
      pagar: null,
      conLogo: false,
    });
    // Ni apellido, RUT, teléfono, correo ni montos.
    for (const privado of [
      e.socio.apellido,
      e.socio.rut,
      e.socio.telefono ?? '',
      e.socio.email ?? '',
      'María',
      String(PRECIO),
      '25.000',
      e.socio.codigoCarnet,
    ]) {
      expect(respuesta.body).not.toContain(privado);
    }
  });

  it.each([
    ['congelado', { estado: 'congelada' }],
    ['sin plan', { dias: null }],
  ] as const)('socio %s: QR sin vencimiento ni botón de pagar', async (_caso, opciones) => {
    const e = await escenario({ ...opciones, pro: true });

    expect((await ver(e.socio.codigoCarnet)).json<Carnet>()).toEqual({
      tipo: 'carnet',
      gimnasio: e.gimnasio.nombre,
      nombre: 'Ana',
      contenido: contenidoQr(e.socio.codigoAcceso),
      plan: null,
      pagar: null,
      conLogo: false,
    });
    expect(await enlacesDe(e.socio.id)).toEqual([]);
  });

  it('socio inactivo: sin QR', async () => {
    const e = await escenario({ activo: false, pro: true, dias: -1 });

    const respuesta = await ver(e.socio.codigoCarnet);

    expect(respuesta.json<Carnet>()).toEqual({
      tipo: 'recepcion',
      gimnasio: e.gimnasio.nombre,
      nombre: 'Ana',
      conLogo: false,
    });
    expect(respuesta.body).not.toContain(e.socio.codigoAcceso);
    expect(await enlacesDe(e.socio.id)).toEqual([]);
  });

  it('todo lo que no está disponible responde igual', async () => {
    const e = await escenario();
    const apagada = await escenario({ carnet: false });
    const eliminado = await escenario();
    await migrador.prisma.socio.update({
      where: { id: eliminado.socio.id },
      data: { eliminadoEn: new Date(), activo: false },
    });
    const desactivado = await escenario();
    await migrador.prisma.gimnasio.update({
      where: { id: desactivado.gimnasio.id },
      data: { activo: false },
    });
    const enlace = await crearEnlacePago(migrador.prisma, e.gimnasio.id, e.socio.id);

    const codigos = [
      'x'.repeat(22),
      'corto',
      'x'.repeat(90),
      apagada.socio.codigoCarnet,
      eliminado.socio.codigoCarnet,
      desactivado.socio.codigoCarnet,
      // Ni el código del QR ni el del enlace de pago abren el carnet.
      e.socio.codigoAcceso,
      enlace.codigo,
    ];
    for (const codigo of codigos) {
      const respuesta = await ver(codigo);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json()).toEqual({ tipo: 'no_disponible' });
    }
  });

  it('solo responde al origen del panel', async () => {
    const e = await escenario();

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/carnet/${e.socio.codigoCarnet}`,
      remoteAddress: ipNueva(),
    });

    expect(respuesta.statusCode).toBe(403);
  });

  it('300 solicitudes desde el mismo wifi pasan y la 301 responde 429', async () => {
    const ip = ipNueva();
    const estados = new Set<number>();
    for (let i = 0; i < 300; i += 1) estados.add((await ver('corto', ip)).statusCode);

    expect([...estados]).toEqual([200]);
    expect((await ver('corto', ip)).statusCode).toBe(429);
    expect((await ver('corto')).statusCode).toBe(200);
  });
});

/** Guarda un logo de un solo color, distinto en cada gimnasio, y lo devuelve. */
async function ponerLogo(e: Escenario, color: [number, number, number] = [20, 90, 200]) {
  const logo = { 192: pngLiso(192, color), 512: pngLiso(512, color) };
  const datos = { icono192: new Uint8Array(logo[192]), icono512: new Uint8Array(logo[512]) };
  await migrador.prisma.logoGimnasio.upsert({
    where: { gimnasioId: e.gimnasio.id },
    create: { gimnasioId: e.gimnasio.id, ...datos },
    update: datos,
  });
  return logo;
}

/** Como lo pide el teléfono: sin `Origin`. */
const verIcono = (codigo: string, lado: number | string = 192, ip = ipNueva()) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/carnet/${codigo}/icono/${lado}`,
    remoteAddress: ip,
  });

/** La respuesta del ícono: siempre igual de cabeceras, sea de quien sea la imagen. */
function esperarIcono(respuesta: Awaited<ReturnType<typeof verIcono>>, imagen: Buffer) {
  expect(respuesta.statusCode).toBe(200);
  expect(respuesta.headers).toMatchObject({
    'content-type': 'image/png',
    'cache-control': 'private, max-age=300',
    'cross-origin-resource-policy': 'same-site',
    'x-content-type-options': 'nosniff',
  });
  expect(respuesta.rawPayload.equals(imagen)).toBe(true);
}

describe('GET /v1/carnet/:codigo/icono/:lado', () => {
  it.each(LADOS_ICONO)('con logo entrega el guardado de %i', async (lado) => {
    const e = await escenario();
    const logo = await ponerLogo(e);

    esperarIcono(await verIcono(e.socio.codigoCarnet, lado), logo[lado]);
    expect((await ver(e.socio.codigoCarnet)).json()).toMatchObject({ conLogo: true });
  });

  it('un socio inactivo también lo ve', async () => {
    const e = await escenario({ activo: false });
    const logo = await ponerLogo(e);

    esperarIcono(await verIcono(e.socio.codigoCarnet), logo[192]);
    expect((await ver(e.socio.codigoCarnet)).json()).toMatchObject({
      tipo: 'recepcion',
      conLogo: true,
    });
  });

  it.each(LADOS_ICONO)('sin logo o con el logo quitado, el de COREXA de %i', async (lado) => {
    const sinLogo = await escenario();
    const quitado = await escenario();
    await ponerLogo(quitado);
    await migrador.prisma.logoGimnasio.update({
      where: { gimnasioId: quitado.gimnasio.id },
      data: { icono192: null, icono512: null },
    });

    for (const e of [sinLogo, quitado]) {
      esperarIcono(await verIcono(e.socio.codigoCarnet, lado), iconoDeCorexa(lado));
      expect((await ver(e.socio.codigoCarnet)).json()).toMatchObject({ conLogo: false });
    }
  });

  it('un código que no sirve recibe el de COREXA, sin decir de qué gimnasio era', async () => {
    const apagada = await escenario({ carnet: false });
    const desactivado = await escenario();
    const cambiado = await escenario();
    const eliminado = await escenario();
    for (const e of [apagada, desactivado, cambiado, eliminado]) await ponerLogo(e);
    await migrador.prisma.gimnasio.update({
      where: { id: desactivado.gimnasio.id },
      data: { activo: false },
    });
    await migrador.prisma.$executeRaw`
      UPDATE socios SET codigo_carnet = generar_codigo_acceso()
      WHERE id = ${cambiado.socio.id}::uuid`;
    await migrador.prisma.socio.update({
      where: { id: eliminado.socio.id },
      data: { eliminadoEn: new Date(), activo: false },
    });

    for (const codigo of [
      'x'.repeat(22),
      'corto',
      'x'.repeat(90),
      apagada.socio.codigoCarnet,
      desactivado.socio.codigoCarnet,
      cambiado.socio.codigoCarnet,
      eliminado.socio.codigoCarnet,
    ]) {
      esperarIcono(await verIcono(codigo), iconoDeCorexa(192));
    }
  });

  it('cada código entrega el logo de su gimnasio, y reemplazarlo cambia la respuesta', async () => {
    const a = await escenario();
    const b = await escenario();
    const sinLogo = await escenario();
    const deA = await ponerLogo(a, [200, 0, 0]);
    const deB = await ponerLogo(b, [0, 200, 0]);

    esperarIcono(await verIcono(a.socio.codigoCarnet), deA[192]);
    esperarIcono(await verIcono(b.socio.codigoCarnet), deB[192]);
    esperarIcono(await verIcono(sinLogo.socio.codigoCarnet), iconoDeCorexa(192));

    const nuevo = await ponerLogo(a, [0, 0, 200]);

    esperarIcono(await verIcono(a.socio.codigoCarnet), nuevo[192]);
  });

  it.each(['100', '192.0', 'grande'])('el tamaño %s no existe', async (lado) => {
    const e = await escenario();

    expect((await verIcono(e.socio.codigoCarnet, lado)).statusCode).toBe(400);
    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoCarnet);
  });

  it('el código no queda en los registros: solo el patrón de la ruta', async () => {
    const e = await escenario();
    await ponerLogo(e);

    await verIcono(e.socio.codigoCarnet);

    const registrado = prueba.lineasLog.join('');
    expect(registrado).toContain('/v1/carnet/:codigo/icono/:lado');
    expect(registrado).not.toContain(e.socio.codigoCarnet);
  });

  it('si la base falla al buscar el logo, es un error y no el ícono de COREXA', async () => {
    const e = await escenario();
    await ponerLogo(e);
    await migrador.prisma.$executeRawUnsafe(
      'REVOKE SELECT ON logos_gimnasio FROM corexa_aplicacion',
    );
    try {
      const respuesta = await verIcono(e.socio.codigoCarnet);

      expect(respuesta.statusCode).toBe(500);
      expect(respuesta.headers['cache-control']).toBeUndefined();
    } finally {
      await migrador.prisma.$executeRawUnsafe(
        'GRANT SELECT ON logos_gimnasio TO corexa_aplicacion',
      );
    }
    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoCarnet);
  });

  it('300 desde el mismo wifi pasan y la 301 responde 429, con contador propio', async () => {
    const ip = ipNueva();
    const estados = new Set<number>();
    for (let i = 0; i < 300; i += 1) {
      estados.add((await verIcono('corto', 192, ip)).statusCode);
    }

    expect([...estados]).toEqual([200]);
    expect((await verIcono('corto', 192, ip)).statusCode).toBe(429);
    // Los íconos no gastan las solicitudes del carnet.
    expect((await ver('corto', ip)).statusCode).toBe(200);
  });
});

describe('el botón de pagar del carnet', () => {
  it.each([
    ['por vencer', 2],
    ['vencido', -1],
    ['moroso', -20],
  ])('%s con cobro en línea: lleva a su enlace de pago, que se crea si falta', async (_c, dias) => {
    const e = await escenario({ pro: true, dias });

    const primera = (await ver(e.socio.codigoCarnet)).json<Carnet>();
    const segunda = (await ver(e.socio.codigoCarnet)).json<Carnet>();

    const enlaces = await enlacesDe(e.socio.id);
    expect(enlaces).toHaveLength(1);
    const pagar = `${prueba.config.APP_URL}/pagar/${enlaces[0]?.codigo ?? ''}`;
    expect(primera).toMatchObject({ tipo: 'carnet', pagar });
    expect(segunda).toMatchObject({ pagar });
  });

  it('dos aperturas a la vez, sin enlace todavía: un solo enlace y el QR en las dos', async () => {
    const e = await escenario({ pro: true, dias: -1 });

    const respuestas = await Promise.all([ver(e.socio.codigoCarnet), ver(e.socio.codigoCarnet)]);

    for (const respuesta of respuestas) {
      expect(respuesta.json()).toMatchObject({
        tipo: 'carnet',
        contenido: contenidoQr(e.socio.codigoAcceso),
      });
    }
    expect(await enlacesDe(e.socio.id)).toHaveLength(1);
  });

  it('al día o sin la función de cobro no hay botón ni se crea un enlace', async () => {
    for (const e of [await escenario({ pro: true, dias: 30 }), await escenario({ dias: -1 })]) {
      expect((await ver(e.socio.codigoCarnet)).json()).toMatchObject({ pagar: null });
      expect(await enlacesDe(e.socio.id)).toEqual([]);
    }
  });

  it.each([
    ['activa', 2, false],
    ['activa', -1, false],
    ['pausada', 2, false],
    ['pendiente', 2, true],
    ['cancelada', -1, true],
  ] as const)('con el cobro automático en %s y a %i días', async (estado, dias, hayBoton) => {
    const e = await escenario({ pro: true, dias });
    const enlace = await crearEnlacePago(migrador.prisma, e.gimnasio.id, e.socio.id);
    const membresia = await migrador.prisma.membresia.findFirstOrThrow({
      where: { socioId: e.socio.id },
    });
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado,
    });

    expect((await ver(e.socio.codigoCarnet)).json()).toMatchObject({
      tipo: 'carnet',
      pagar: hayBoton ? `${prueba.config.APP_URL}/pagar/${enlace.codigo}` : null,
    });
  });

  it('con PAGOS_MODO apagado no hay botón', async () => {
    const e = await escenario({ pro: true, dias: -1 });
    const sinPagos = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const respuesta = await ver(e.socio.codigoCarnet, ipNueva(), sinPagos);
      expect(respuesta.json()).toMatchObject({ tipo: 'carnet', pagar: null });
    } finally {
      await sinPagos.cerrar();
    }
  });

  it('si crear el enlace falla, el QR se ve igual', async () => {
    const e = await escenario({ pro: true, dias: -1 });
    await migrador.prisma.$executeRawUnsafe(`
      CREATE FUNCTION falla_de_prueba() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'falla de prueba'; END $$`);
    try {
      await migrador.prisma.$executeRawUnsafe(`
        CREATE TRIGGER falla_de_prueba BEFORE INSERT ON enlaces_pago
        FOR EACH ROW EXECUTE FUNCTION falla_de_prueba()`);
      const respuesta = await ver(e.socio.codigoCarnet);

      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json()).toMatchObject({
        tipo: 'carnet',
        contenido: contenidoQr(e.socio.codigoAcceso),
        pagar: null,
      });
    } finally {
      await migrador.prisma.$executeRawUnsafe('DROP FUNCTION falla_de_prueba() CASCADE');
    }
    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoCarnet);
  });
});

describe('el código del socio con el carnet', () => {
  const urlCodigo = (e: Escenario) => `/v1/socios/${e.socio.id}/codigo`;

  it('entrega el enlace del carnet solo con la función encendida', async () => {
    const e = await escenario();
    const apagada = await escenario({ carnet: false });

    const con = await pedir('GET', urlCodigo(e), await tokenDe(e, 'entrenador'));
    const sin = await pedir('GET', urlCodigo(apagada), await tokenDe(apagada));

    expect(con.json<CodigoSocio>().enlaceCarnet).toBe(urlDelCarnet(e.socio.codigoCarnet));
    expect(sin.json<CodigoSocio>().enlaceCarnet).toBeNull();
    expect(sin.body).not.toContain(apagada.socio.codigoCarnet);
  });

  it('sin sesión o desde otro gimnasio no se ve el enlace', async () => {
    const e = await escenario();
    const otro = await escenario();

    expect((await prueba.app.inject({ method: 'GET', url: urlCodigo(e) })).statusCode).toBe(401);
    expect((await pedir('GET', urlCodigo(e), await tokenDe(otro))).statusCode).toBe(404);
  });

  it.each([true, false])(
    'cambiarlo renueva los dos códigos y borra las dos marcas (función %s)',
    async (encendida) => {
      const e = await escenario({ carnet: encendida });
      await migrador.prisma.socio.update({
        where: { id: e.socio.id },
        data: { codigoAccesoEnviadoEn: new Date(), carnetEnviadoEn: new Date() },
      });
      const token = await tokenDe(e, 'entrenador');

      const respuesta = await pedir('POST', `${urlCodigo(e)}/regenerar`, token);

      expect(respuesta.statusCode).toBe(200);
      const despues = await enBase(e.socio.id);
      expect(despues.codigoAcceso).not.toBe(e.socio.codigoAcceso);
      expect(despues.codigoCarnet).not.toBe(e.socio.codigoCarnet);
      expect(despues.codigoAccesoEnviadoEn).toBeNull();
      expect(despues.carnetEnviadoEn).toBeNull();
      expect(respuesta.json<CodigoSocio>().enlaceCarnet).toBe(
        encendida ? urlDelCarnet(despues.codigoCarnet) : null,
      );
      expect((await ver(e.socio.codigoCarnet)).json()).toEqual({ tipo: 'no_disponible' });
      const auditoria = JSON.stringify(
        await migrador.prisma.auditoria.findMany({ where: { gimnasioId: e.gimnasio.id } }),
      );
      for (const codigo of [e.socio.codigoCarnet, despues.codigoCarnet, despues.codigoAcceso]) {
        expect(auditoria).not.toContain(codigo);
        expect(prueba.lineasLog.join('')).not.toContain(codigo);
      }
    },
  );
});

describe('cambiar solo el QR', () => {
  const COOKIE_TABLET = 'corexa_tablet';
  const cambiar = (e: Escenario, token: string, payload?: object) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/codigo/regenerar`,
      headers: conToken(token),
      ...(payload === undefined ? {} : { payload }),
    });
  const auditoriaDe = (e: Escenario) =>
    migrador.prisma.auditoria.findMany({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_REGENERAR_CODIGO },
    });
  const marcarEnviados = (e: Escenario) =>
    migrador.prisma.socio.update({
      where: { id: e.socio.id },
      data: { codigoAccesoEnviadoEn: new Date(), carnetEnviadoEn: new Date() },
    });

  /** Activa una tablet y devuelve cómo leer un QR con ella. */
  async function tablet(e: Escenario) {
    const activada = await prueba.app.inject({
      method: 'POST',
      url: '/v1/asistencia/dispositivos',
      headers: conToken(await tokenDe(e)),
      payload: { nombre: 'Tablet entrada' },
    });
    const valor = activada.cookies.find((c) => c.name === COOKIE_TABLET)?.value ?? '';
    return async (codigoAcceso: string) => {
      const respuesta = await prueba.app.inject({
        method: 'POST',
        url: '/v1/asistencia/tablet/ingresos',
        headers: { origin: origen },
        cookies: { [COOKIE_TABLET]: valor },
        payload: { codigo: contenidoQr(codigoAcceso) },
      });
      return respuesta.json<RespuestaTablet>().resultado;
    };
  }

  it('el enlace y su marca siguen, y el QR anterior deja de servir', async () => {
    const e = await escenario();
    await marcarEnviados(e);
    const antes = await enBase(e.socio.id);
    const leer = await tablet(e);
    const token = await tokenDe(e, 'entrenador');

    const respuesta = await cambiar(e, token, { alcance: 'qr' });

    expect(respuesta.statusCode).toBe(200);
    const despues = await enBase(e.socio.id);
    expect(despues.codigoAcceso).not.toBe(antes.codigoAcceso);
    expect(despues.codigoAccesoCreadoEn.getTime()).toBeGreaterThan(
      antes.codigoAccesoCreadoEn.getTime(),
    );
    expect(despues.codigoAccesoEnviadoEn).toBeNull();
    expect(despues.codigoCarnet).toBe(antes.codigoCarnet);
    expect(despues.carnetEnviadoEn).toEqual(antes.carnetEnviadoEn);
    expect(respuesta.json<CodigoSocio>().enlaceCarnet).toBe(urlDelCarnet(antes.codigoCarnet));
    expect((await ver(antes.codigoCarnet)).json()).toMatchObject({
      tipo: 'carnet',
      contenido: contenidoQr(despues.codigoAcceso),
    });
    expect(await leer(antes.codigoAcceso)).toBe('no_registrado');
    expect(await leer(despues.codigoAcceso)).toBe('registrado');

    const auditoria = await auditoriaDe(e);
    expect(auditoria.map((fila) => fila.datos)).toEqual([{ alcance: 'qr' }]);
    const todo = JSON.stringify(auditoria) + prueba.lineasLog.join('');
    for (const codigo of [antes.codigoAcceso, despues.codigoAcceso, antes.codigoCarnet]) {
      expect(todo).not.toContain(codigo);
    }
  });

  it.each([
    ['sin cuerpo', undefined],
    ['con un cuerpo vacío', {}],
    ['con qr_y_enlace', { alcance: 'qr_y_enlace' }],
  ] as const)('%s cambian los dos', async (_caso, payload) => {
    const e = await escenario();

    const respuesta = await cambiar(e, await tokenDe(e), payload);

    expect(respuesta.statusCode).toBe(200);
    const despues = await enBase(e.socio.id);
    expect(despues.codigoAcceso).not.toBe(e.socio.codigoAcceso);
    expect(despues.codigoCarnet).not.toBe(e.socio.codigoCarnet);
    expect((await auditoriaDe(e)).map((fila) => fila.datos)).toEqual([{ alcance: 'qr_y_enlace' }]);
  });

  it('con la función apagada cambian los dos aunque pidan solo el QR', async () => {
    const e = await escenario({ carnet: false });
    await marcarEnviados(e);

    expect((await cambiar(e, await tokenDe(e), { alcance: 'qr' })).statusCode).toBe(200);

    const despues = await enBase(e.socio.id);
    expect(despues.codigoAcceso).not.toBe(e.socio.codigoAcceso);
    expect(despues.codigoCarnet).not.toBe(e.socio.codigoCarnet);
    expect(despues.codigoAccesoEnviadoEn).toBeNull();
    expect(despues.carnetEnviadoEn).toBeNull();
    expect((await auditoriaDe(e)).map((fila) => fila.datos)).toEqual([{ alcance: 'qr_y_enlace' }]);
  });

  it('un alcance desconocido o de otro gimnasio no cambia nada', async () => {
    const e = await escenario();
    const otro = await escenario();
    const antes = await enBase(e.socio.id);

    const invalido = await cambiar(e, await tokenDe(e), { alcance: 'enlace' });
    const ajeno = await cambiar(e, await tokenDe(otro), { alcance: 'qr' });

    expect(invalido.statusCode).toBe(400);
    expect(ajeno.statusCode).toBe(404);
    const despues = await enBase(e.socio.id);
    expect(despues.codigoAcceso).toBe(antes.codigoAcceso);
    expect(despues.codigoCarnet).toBe(antes.codigoCarnet);
    expect(await auditoriaDe(e)).toEqual([]);
  });
});

describe('los correos con el carnet', () => {
  const enviar = (e: Escenario, token: string) =>
    pedir('POST', `/v1/socios/${e.socio.id}/codigo/enviar`, token);
  const enviarTodos = async (token: string) => {
    const respuesta = await pedir('POST', '/v1/asistencia/enviar-codigos', token);
    await prueba.esperarSegundoPlano();
    return respuesta;
  };

  it('el envío individual lleva el botón y anota las dos marcas', async () => {
    const e = await escenario();
    const url = urlDelCarnet(e.socio.codigoCarnet);

    expect((await enviar(e, await tokenDe(e, 'entrenador'))).statusCode).toBe(200);

    const [correo] = correosA(e.socio.email);
    expect(correo?.html).toContain('Abrir mi carnet');
    expect(correo?.html).toContain(url);
    expect(correo?.texto).toContain(url);
    const despues = await enBase(e.socio.id);
    expect(despues.codigoAccesoEnviadoEn).not.toBeNull();
    expect(despues.carnetEnviadoEn).not.toBeNull();
    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoCarnet);
  });

  it('con la función apagada no lleva el enlace ni anota el carnet', async () => {
    const e = await escenario({ carnet: false });

    await enviar(e, await tokenDe(e));

    const [correo] = correosA(e.socio.email);
    expect(correo?.html).not.toContain('carnet/');
    expect(correo?.html).not.toContain('Abrir mi carnet');
    expect(correo?.texto).not.toContain('carnet');
    const despues = await enBase(e.socio.id);
    expect(despues.codigoAccesoEnviadoEn).not.toBeNull();
    expect(despues.carnetEnviadoEn).toBeNull();
  });

  it.each(['individual', 'masivo'] as const)(
    'si cambian el código durante el envío %s, no queda marcado',
    async (envio) => {
      const e = await escenario();
      const token = await tokenDe(e);
      const { correo } = prueba.canales;
      const original = correo.enviarCorreo.bind(correo);
      const espia = vi.spyOn(correo, 'enviarCorreo').mockImplementationOnce(async (mensaje) => {
        await pedir('POST', `/v1/socios/${e.socio.id}/codigo/regenerar`, token);
        return original(mensaje);
      });
      try {
        if (envio === 'individual') await enviar(e, token);
        else await enviarTodos(token);
      } finally {
        espia.mockRestore();
      }

      expect(correosA(e.socio.email)).toHaveLength(1);
      const despues = await enBase(e.socio.id);
      expect(despues.codigoAccesoEnviadoEn).toBeNull();
      expect(despues.carnetEnviadoEn).toBeNull();
    },
  );

  const cambiarSoloElQr = (e: Escenario, token: string) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/codigo/regenerar`,
      headers: conToken(token),
      payload: { alcance: 'qr' },
    });

  it('tras cambiar solo el QR, el envío a todos no le escribe a quien ya tenía el enlace', async () => {
    const e = await escenario();
    const token = await tokenDe(e);
    await enviarTodos(token);
    const otro = await crearSocio(migrador.prisma, e.gimnasio.id);
    const email = `socio.${randomUUID()}@example.com`;
    await migrador.prisma.socio.update({
      where: { id: otro.id },
      data: { email, aceptaCorreo: true, aceptaCorreoEn: new Date() },
    });
    expect((await cambiarSoloElQr(e, token)).statusCode).toBe(200);

    expect((await enviarTodos(token)).json()).toEqual({ encolados: 1 });

    expect(correosA(e.socio.email)).toHaveLength(1);
    expect(correosA(email)).toHaveLength(1);
  });

  it('si cambian solo el QR durante el envío a todos, queda pendiente y usa otra clave', async () => {
    const e = await escenario();
    const token = await tokenDe(e);
    const { correo } = prueba.canales;
    const original = correo.enviarCorreo.bind(correo);
    const espia = vi.spyOn(correo, 'enviarCorreo').mockImplementationOnce(async (mensaje) => {
      await cambiarSoloElQr(e, token);
      return original(mensaje);
    });
    try {
      await enviarTodos(token);
    } finally {
      espia.mockRestore();
    }
    const pendiente = await enBase(e.socio.id);
    expect(pendiente.codigoAccesoEnviadoEn).toBeNull();
    expect(pendiente.carnetEnviadoEn).toBeNull();

    expect((await enviarTodos(token)).json()).toEqual({ encolados: 1 });

    const correos = correosA(e.socio.email);
    expect(correos).toHaveLength(2);
    expect(correos[1]?.claveIdempotencia).not.toBe(correos[0]?.claveIdempotencia);
    expect((await enBase(e.socio.id)).carnetEnviadoEn).not.toBeNull();
  });

  it('el envío a todos llega también a quien ya tenía el QR, y no repite', async () => {
    const e = await escenario({ carnet: false });
    const token = await tokenDe(e);
    await enviarTodos(token);
    const [soloQr] = correosA(e.socio.email);
    // Apagada, a quien ya recibió el QR no se le vuelve a mandar.
    expect((await enviarTodos(token)).json()).toEqual({ encolados: 0 });

    await migrador.prisma.gimnasio.update({
      where: { id: e.gimnasio.id },
      data: { carnetSocio: true },
    });
    expect((await enviarTodos(token)).json()).toEqual({ encolados: 1 });
    expect((await enviarTodos(token)).json()).toEqual({ encolados: 0 });

    const correos = correosA(e.socio.email);
    expect(correos).toHaveLength(2);
    expect(correos[1]?.texto).toContain(urlDelCarnet(e.socio.codigoCarnet));
    // Otra clave, para que el proveedor no descarte el correo nuevo; y sin el código.
    expect(correos[1]?.claveIdempotencia).not.toBe(soloQr?.claveIdempotencia);
    expect(correos[1]?.claveIdempotencia).not.toContain(e.socio.codigoCarnet);
    expect((await enBase(e.socio.id)).carnetEnviadoEn).not.toBeNull();
    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoCarnet);
  });

  it('si se agota el cupo de correos se detiene, y los que faltan siguen pendientes', async () => {
    const e = await escenario();
    const token = await tokenDe(e);
    const otro = await crearSocio(migrador.prisma, e.gimnasio.id);
    await migrador.prisma.socio.update({
      where: { id: otro.id },
      data: {
        email: `socio.${randomUUID()}@example.com`,
        aceptaCorreo: true,
        aceptaCorreoEn: new Date(),
      },
    });
    const { correo } = prueba.canales;
    correo.programarFallo({ error: 'sin cupo', reintentable: true, sinCupo: true });
    const intentos = vi.spyOn(correo, 'enviarCorreo');
    try {
      expect((await enviarTodos(token)).json()).toEqual({ encolados: 2 });
      expect(intentos).toHaveBeenCalledTimes(1);
    } finally {
      intentos.mockRestore();
    }

    expect((await enviarTodos(token)).json()).toEqual({ encolados: 2 });
    expect((await enviarTodos(token)).json()).toEqual({ encolados: 0 });
  });

  it.each([true, false])('la bienvenida, con la función %s', async (encendida) => {
    const e = await escenario({ carnet: encendida });
    const email = `nuevo.${randomUUID()}@example.com`;

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/socios',
      headers: conToken(await tokenDe(e)),
      payload: {
        rut: rutFicticio(),
        nombre: 'Camila',
        apellido: 'Rojas',
        telefono: '+56912345678',
        email,
        fechaNacimiento: null,
        aceptaWhatsapp: false,
        aceptaCorreo: true,
        membresia: { planId: e.plan.id, inicio: hoyEnChile() },
      },
    });
    expect(respuesta.statusCode).toBe(201);
    await prueba.esperarSegundoPlano();

    const nuevo = await enBase(respuesta.json<{ socio: { id: string } }>().socio.id);
    const [correo] = correosA(email);
    expect(correo?.texto.includes(urlDelCarnet(nuevo.codigoCarnet))).toBe(encendida);
    expect(correo?.html?.includes('Abrir mi carnet')).toBe(encendida);
    expect(nuevo.codigoAccesoEnviadoEn).not.toBeNull();
    expect(nuevo.carnetEnviadoEn !== null).toBe(encendida);
    expect(respuesta.body).not.toContain(nuevo.codigoCarnet);
  });
});

describe('el código del carnet no sale en otras respuestas', () => {
  it('ni en la ficha, la lista, las exportaciones ni al eliminar los datos', async () => {
    const e = await escenario();
    const token = await tokenDe(e);
    const codigo = e.socio.codigoCarnet;

    for (const url of [`/v1/socios/${e.socio.id}`, '/v1/socios?activo=todos']) {
      const respuesta = await pedir('GET', url, token);
      expect(respuesta.body).toContain(e.socio.id);
      expect(respuesta.body).not.toContain(codigo);
      expect(respuesta.body).not.toContain('codigoCarnet');
    }
    const socios = await pedir('GET', '/v1/exportaciones/socios', token);
    const asistencia = await pedir('GET', '/v1/exportaciones/asistencia', token);
    for (const respuesta of [socios, asistencia]) {
      expect(respuesta.statusCode).toBe(200);
      const hojas = JSON.stringify(await readXlsxFile(respuesta.rawPayload));
      expect(hojas).not.toContain(codigo);
    }
    // La papelera no tiene ruta: lo que responde es la eliminación que la llena.
    const eliminado = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/eliminar-datos`,
      headers: conToken(token),
      payload: { rut: e.socio.rut },
    });
    expect(eliminado.statusCode).toBe(200);
    expect(eliminado.body).not.toContain(codigo);
  });
});
