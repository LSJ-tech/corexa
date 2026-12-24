import { createHmac, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  type EstadoCobro,
  type EstadoCuentaCorexa,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cifrar, descifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { hashDeNonce } from '../../../src/modules/cobro-en-linea/cuenta.js';
import { contextoDeCorexa } from '../../../src/modules/pago-corexa/contexto.js';
import {
  bloquearCuentaParaCobrar,
  pagoCorexaEncendido,
  tokenCorexa,
} from '../../../src/modules/pago-corexa/cuenta.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../../apoyo/config.js';
import { crearCobroCorexa, crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * La cuenta de Mercado Pago de la plataforma: conectarla por OAuth, encender o apagar los pagos
 * de COREXA, desconectarla y obtener un token vigente. Solo el superadmin.
 */

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let superadmin: { id: string; token: string };
let gimnasio: { id: string; adminId: string; adminToken: string };

async function conSesion(gimnasioId: string | null, rol: 'superadmin' | 'admin') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const token = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  return { id: usuario.id, token };
}

/** La cuenta y los cobros son globales: cada prueba parte sin ninguno. */
async function limpiar() {
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  superadmin = await conSesion(null, 'superadmin');
  const creado = await crearGimnasio(migrador.prisma);
  const plan = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: ['cobro_en_linea'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: creado.id, planId: plan.id, precioMensual: 30_000 },
  });
  const admin = await conSesion(creado.id, 'admin');
  gimnasio = { id: creado.id, adminId: admin.id, adminToken: admin.token };
});

beforeEach(limpiar);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  prueba.pagos.vendedorId = '111';
});

afterAll(async () => {
  await limpiar();
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';

const pedirEn = (base: string, metodo: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url: `${base}${url}`,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });
const pedir = (metodo: Metodo, url: string, payload?: object, token = superadmin.token) =>
  pedirEn('/v1/plataforma/pago-corexa', metodo, url, token, payload);
const pedirGimnasio = (metodo: Metodo, url: string, payload?: object) =>
  pedirEn('/v1/cobro-en-linea', metodo, url, gimnasio.adminToken, payload);

type Respuesta = Awaited<ReturnType<typeof pedir>>;

const stateDe = (respuesta: Respuesta): string => {
  expect(respuesta.statusCode).toBe(200);
  const state = new URL(respuesta.json<{ url: string }>().url).searchParams.get('state');
  if (state === null) throw new Error('La URL no trae state.');
  return state;
};
const iniciar = async () => stateDe(await pedir('POST', '/conexion'));
const volver = (state: string, token?: string) =>
  pedir('POST', '/conexion/vuelta', { code: 'codigo-de-prueba', state }, token);
const conectar = async () => {
  const respuesta = await volver(await iniciar());
  expect(respuesta.statusCode).toBe(200);
  return respuesta;
};
const encender = (encendido: boolean) => pedir('PUT', '/encendido', { encendido });
const estado = async () => (await pedir('GET', '/cuenta')).json<EstadoCuentaCorexa>();
const cuenta = () => migrador.prisma.cuentaCorexa.findUniqueOrThrow({ where: { id: 1 } });
const mensajeDe = (respuesta: Respuesta) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

const dependencias = () => ({
  prisma: app.prisma,
  proveedor: prueba.pagos,
  config: prueba.config,
  ahora: new Date(),
});
const encendidoEnBase = () => enContexto(app.prisma, contextoDeCorexa(null), pagoCorexaEncendido);

const porVencer = () =>
  migrador.prisma.cuentaCorexa.update({
    where: { id: 1 },
    data: {
      refreshTokenCifrado: cifrar('refresh-viejo', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000),
    },
  });

const auditoria = () =>
  migrador.prisma.auditoria.findMany({
    where: { entidad: 'cuenta_corexa' },
    orderBy: { creadoEn: 'asc' },
  });
/** La auditoría no se borra: se cuenta solo lo nuevo de cada prueba. */
async function auditadoDesde(antes: number) {
  return (await auditoria()).slice(antes);
}

describe('permisos', () => {
  it('un administrador recibe 403 en todas las rutas', async () => {
    const respuestas = await Promise.all([
      pedir('GET', '/cuenta', undefined, gimnasio.adminToken),
      pedir('POST', '/conexion', undefined, gimnasio.adminToken),
      pedir('POST', '/conexion/vuelta', { code: 'x', state: 'y' }, gimnasio.adminToken),
      pedir('PUT', '/encendido', { encendido: true }, gimnasio.adminToken),
      pedir('DELETE', '/conexion', undefined, gimnasio.adminToken),
    ]);
    for (const respuesta of respuestas) {
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
        CODIGOS_ERROR.PROHIBIDO,
      );
    }
    expect(await migrador.prisma.cuentaCorexa.count()).toBe(0);
  });
});

describe('conexión', () => {
  it('sin cuenta, el estado dice que está disponible y nada más', async () => {
    expect(await estado()).toEqual({
      disponible: true,
      conectada: false,
      encendido: false,
      debeReconectar: false,
      enCurso: 0,
    });
    expect(await encendidoEnBase()).toBe(false);
    expect(await tokenCorexa(dependencias())).toBeNull();
  });

  it('sin servicio de pagos no está disponible y no se puede conectar', async () => {
    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const pedirApagada = (method: 'GET' | 'POST', url: string) =>
        apagada.app.inject({
          method,
          url: `/v1/plataforma/pago-corexa${url}`,
          headers: conToken(superadmin.token),
        });
      expect((await pedirApagada('GET', '/cuenta')).json()).toMatchObject({ disponible: false });
      expect((await pedirApagada('POST', '/conexion')).statusCode).toBe(409);
    } finally {
      await apagada.cerrar();
    }
  });

  it('conectar guarda los tokens cifrados, deja apagado y no los muestra en ninguna parte', async () => {
    const antes = (await auditoria()).length;
    const inicio = await pedir('POST', '/conexion');
    expect(inicio.json<{ url: string }>().url).toContain(
      encodeURIComponent('https://panel.example.com/configuracion/cobro-en-linea/conectado'),
    );
    const vuelta = await volver(stateDe(inicio));
    expect(vuelta.statusCode).toBe(200);
    expect(vuelta.json()).toEqual({
      disponible: true,
      conectada: true,
      encendido: false,
      debeReconectar: false,
      enCurso: 0,
    });

    const guardada = await cuenta();
    expect(guardada).toMatchObject({
      vendedorId: '111',
      encendido: false,
      conectadaPorId: superadmin.id,
      stateHash: null,
    });
    expect(descifrar(guardada.accessTokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe(
      'token-simulado',
    );
    expect(descifrar(guardada.refreshTokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe(
      'refresh-simulado',
    );

    const lectura = await pedir('GET', '/cuenta');
    const nuevos = await auditadoDesde(antes);
    expect(nuevos).toMatchObject([
      {
        gimnasioId: null,
        usuarioId: superadmin.id,
        accion: ACCIONES_AUDITORIA.PAGO_COREXA_CONECTAR,
        datos: {},
      },
    ]);
    const visible = JSON.stringify([vuelta.body, lectura.body, nuevos, prueba.lineasLog]);
    for (const secreto of ['token-simulado', 'refresh-simulado', 'codigo-de-prueba']) {
      expect(visible).not.toContain(secreto);
    }
    for (const texto of [vuelta.body, lectura.body]) {
      expect(texto).not.toContain('vendedor');
      expect(texto).not.toContain('111');
    }
  });

  it('el state de un gimnasio no sirve aquí ni al revés, y ninguno sirve dos veces', async () => {
    const delGimnasio = stateDe(await pedirGimnasio('POST', '/conexion'));
    const deCorexa = await iniciar();

    const aqui = await volver(delGimnasio);
    expect(aqui.statusCode).toBe(400);
    expect(aqui.json<{ error: { codigo: string } }>().error.codigo).toBe(
      CODIGOS_ERROR.SOLICITUD_INVALIDA,
    );
    const alla = await pedirGimnasio('POST', '/conexion/vuelta', { code: 'x', state: deCorexa });
    expect(alla.statusCode).toBe(400);
    expect((await cuenta()).vendedorId).toBeNull();

    // Ninguno se gastó al probarlo donde no era; cada uno sirve una sola vez donde sí.
    expect((await volver(deCorexa)).statusCode).toBe(200);
    expect((await volver(deCorexa)).statusCode).toBe(400);
    const vuelta = { code: 'x', state: delGimnasio };
    expect((await pedirGimnasio('POST', '/conexion/vuelta', vuelta)).statusCode).toBe(200);
    expect((await pedirGimnasio('POST', '/conexion/vuelta', vuelta)).statusCode).toBe(400);
  });

  it('el state está atado al superadmin que lo pidió y vence a los 10 minutos', async () => {
    const otro = await conSesion(null, 'superadmin');
    const state = await iniciar();
    expect((await volver(state, otro.token)).statusCode).toBe(400);
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: { stateExpiraEn: new Date(Date.now() - 1_000) },
    });
    expect((await volver(state)).statusCode).toBe(400);
  });

  it('un state sin ámbito se rechaza aunque esté bien firmado', async () => {
    await pedirGimnasio('POST', '/conexion');
    const nonce = 'nonce-de-prueba-sin-ambito';
    const carga = Buffer.from(
      JSON.stringify({ g: gimnasio.id, u: gimnasio.adminId, e: Date.now() + 60_000, n: nonce }),
    ).toString('base64url');
    const firma = createHmac('sha256', CONFIG_MINIMA.JWT_ACCESS_SECRET)
      .update(`mp-state.v1.${carga}`)
      .digest('base64url');
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: gimnasio.id },
      data: { stateHash: hashDeNonce(nonce), stateExpiraEn: new Date(Date.now() + 60_000) },
    });

    const respuesta = await pedirGimnasio('POST', '/conexion/vuelta', {
      code: 'x',
      state: `${carga}.${firma}`,
    });

    expect(respuesta.statusCode).toBe(400);
  });
});

describe('encender y desconectar', () => {
  it('encender sin cuenta responde 409', async () => {
    expect((await encender(true)).statusCode).toBe(409);
    await iniciar(); // hay fila, pero sin cuenta
    expect((await encender(true)).statusCode).toBe(409);
    expect((await cuenta()).encendido).toBe(false);
  });

  it('enciende, apaga y desconecta, anotando cada cambio una sola vez', async () => {
    const antes = (await auditoria()).length;
    await conectar();
    expect((await encender(true)).json()).toMatchObject({ conectada: true, encendido: true });
    await encender(true);
    expect(await encendidoEnBase()).toBe(true);
    expect((await encender(false)).json()).toMatchObject({ encendido: false });
    expect(await encendidoEnBase()).toBe(false);
    await encender(true);

    expect((await pedir('DELETE', '/conexion')).statusCode).toBe(204);
    expect((await pedir('DELETE', '/conexion')).statusCode).toBe(204);

    expect(await cuenta()).toMatchObject({
      encendido: false,
      vendedorId: null,
      accessTokenCifrado: null,
      refreshTokenCifrado: null,
      tokenExpiraEn: null,
      conectadaPorId: null,
      conectadaEn: null,
    });
    expect(await estado()).toMatchObject({ conectada: false, encendido: false });
    const nuevos = await auditadoDesde(antes);
    expect(nuevos.map((a) => a.accion)).toEqual([
      ACCIONES_AUDITORIA.PAGO_COREXA_CONECTAR,
      ACCIONES_AUDITORIA.PAGO_COREXA_ENCENDER,
      ACCIONES_AUDITORIA.PAGO_COREXA_APAGAR,
      ACCIONES_AUDITORIA.PAGO_COREXA_ENCENDER,
      ACCIONES_AUDITORIA.PAGO_COREXA_DESCONECTAR,
    ]);
    expect(nuevos.map((a) => a.datos)).toEqual([{}, {}, {}, {}, {}]);
  });

  it('reconectar la misma cuenta mantiene el encendido; otra cuenta lo apaga', async () => {
    await conectar();
    await encender(true);
    await conectar();
    expect((await cuenta()).encendido).toBe(true);

    prueba.pagos.vendedorId = '222';
    await conectar();
    expect(await cuenta()).toMatchObject({ vendedorId: '222', encendido: false });
  });

  it('con un cobro creado no se desconecta ni se cambia de cuenta; la misma sí se reconecta', async () => {
    await conectar();
    await encender(true);
    const antes = await cuenta();
    await crearCobroCorexa(migrador.prisma, {
      gimnasioId: gimnasio.id,
      creadoPorId: gimnasio.adminId,
    });
    const EN_CURSO = 'Hay pagos en curso. Intenta de nuevo más tarde.';
    expect(await estado()).toMatchObject({ enCurso: 1 });

    const desconectar = await pedir('DELETE', '/conexion');
    expect(desconectar.statusCode).toBe(409);
    expect(mensajeDe(desconectar)).toBe(EN_CURSO);

    prueba.pagos.vendedorId = '222';
    const otra = await volver(await iniciar());
    expect(otra.statusCode).toBe(409);
    expect(mensajeDe(otra)).toBe(EN_CURSO);
    expect(await cuenta()).toMatchObject({
      vendedorId: '111',
      encendido: true,
      accessTokenCifrado: antes.accessTokenCifrado,
    });

    prueba.pagos.vendedorId = '111';
    await conectar();
    expect((await cuenta()).encendido).toBe(true);
  });

  const cobroVencidoHace = async (
    estadoCobro: EstadoCobro,
    horas: number,
    urlPago: string | null = 'https://pago.simulado/pref-1',
  ) => {
    const cobro = await crearCobroCorexa(migrador.prisma, {
      gimnasioId: gimnasio.id,
      creadoPorId: gimnasio.adminId,
      estado: estadoCobro,
    });
    await migrador.prisma.cobroCorexa.update({
      where: { id: cobro.id },
      data: { expiraEn: new Date(Date.now() - horas * 3_600_000), urlPago },
    });
  };

  it('un cobro rechazado todavía en plazo cuenta como en curso: se puede pagar con otra tarjeta', async () => {
    await conectar();
    // Venció hace 1 hora: todavía se espera su aviso.
    await cobroVencidoHace('rechazado', 1);
    expect(await estado()).toMatchObject({ enCurso: 1 });

    const desconectar = await pedir('DELETE', '/conexion');
    expect(desconectar.statusCode).toBe(409);
    expect(mensajeDe(desconectar)).toBe('Hay pagos en curso. Intenta de nuevo más tarde.');

    prueba.pagos.vendedorId = '222';
    expect((await volver(await iniciar())).statusCode).toBe(409);
    expect((await cuenta()).vendedorId).toBe('111');
  });

  it('un cobro creado cuenta aunque haya pasado su plazo', async () => {
    await conectar();
    await cobroVencidoHace('creado', 48);
    expect(await estado()).toMatchObject({ enCurso: 1 });
    expect((await pedir('DELETE', '/conexion')).statusCode).toBe(409);
  });

  it('un cobro vencido que nunca tuvo dirección de pago no lo impide: nadie pudo pagarlo', async () => {
    await conectar();
    await cobroVencidoHace('creado', -1, null);
    expect(await estado()).toMatchObject({ enCurso: 1 });
    await cobroVencidoHace('creado', 0.1, null);
    expect(await estado()).toMatchObject({ enCurso: 1 });
  });

  it('si no se pudo renovar el acceso, un cobro creado deja de contar pasado su plazo', async () => {
    await conectar();
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: { encendido: false, renovacionFallidaEn: new Date() },
    });
    // Venció hace 1 hora: todavía se espera su aviso.
    await cobroVencidoHace('creado', 1);
    await cobroVencidoHace('creado', 2.1);
    expect(await estado()).toMatchObject({ enCurso: 1 });

    await migrador.prisma.cobroCorexa.updateMany({
      data: { expiraEn: new Date(Date.now() - 2.1 * 3_600_000) },
    });
    expect(await estado()).toMatchObject({ enCurso: 0 });
    prueba.pagos.vendedorId = '222';
    await conectar();
  });

  it('un rechazado fuera de plazo o un cobro ya terminado no lo impiden', async () => {
    await conectar();
    await cobroVencidoHace('rechazado', 2.1);
    await cobroVencidoHace('vencido', -1);
    await cobroVencidoHace('por_revisar', -1);
    expect(await estado()).toMatchObject({ enCurso: 0 });
    expect((await pedir('DELETE', '/conexion')).statusCode).toBe(204);
  });
});

/** Un respiro para que una solicitud llegue hasta el bloqueo de la fila. */
const esperar = () => new Promise((listo) => setTimeout(listo, 300));

describe('cambios simultáneos', () => {
  it('encender a la vez que se desconecta no falla ni deja encendido sin cuenta', async () => {
    await conectar();
    // Con la fila tomada, las dos solicitudes quedan en fila: primero la desconexión.
    const solicitudes = await migrador.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM cuenta_corexa WHERE id = 1 FOR UPDATE`;
      const desconexion = pedir('DELETE', '/conexion').then((r) => r);
      await esperar();
      const encendido = encender(true).then((r) => r);
      await esperar();
      return [desconexion, encendido] as const;
    });
    const [desconexion, encendido] = await Promise.all(solicitudes);

    expect(desconexion.statusCode).toBe(204);
    expect(encendido.statusCode).toBe(409);
    expect(await cuenta()).toMatchObject({ encendido: false, vendedorId: null });
  });

  it('bloquearCuentaParaCobrar dice si se puede cobrar y retiene la cuenta hasta terminar', async () => {
    const enCobro = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
      enContexto(app.prisma, contextoDeCorexa(gimnasio.id), operacion);
    expect(await enCobro(bloquearCuentaParaCobrar)).toBe(false);
    await conectar();
    expect(await enCobro(bloquearCuentaParaCobrar)).toBe(false);
    await encender(true);

    // La desconexión espera a que el cobro exista, y entonces lo ve.
    const { desconexion } = await enCobro(async (tx) => {
      expect(await bloquearCuentaParaCobrar(tx)).toBe(true);
      const desconexion = pedir('DELETE', '/conexion').then((r) => r);
      await esperar();
      await tx.cobroCorexa.create({
        data: {
          gimnasioId: gimnasio.id,
          creadoPorId: gimnasio.adminId,
          monto: 30_000,
          fecha: new Date(),
          cubreHasta: new Date(),
          expiraEn: new Date(Date.now() + 3_600_000),
        },
      });
      return { desconexion };
    });

    expect((await desconexion).statusCode).toBe(409);
    expect((await cuenta()).vendedorId).toBe('111');
  });
});

describe('tokenCorexa', () => {
  it('entrega el token aunque los pagos estén apagados, sin renovar mientras falta tiempo', async () => {
    await conectar();
    const renovar = vi.spyOn(prueba.pagos, 'renovar');
    expect(await tokenCorexa(dependencias())).toEqual({
      token: 'token-simulado',
      vendedorId: '111',
    });
    expect(renovar).not.toHaveBeenCalled();
  });

  it('dos lecturas simultáneas de un token por vencer lo renuevan una sola vez', async () => {
    await conectar();
    await porVencer();
    const renovar = vi.spyOn(prueba.pagos, 'renovar');

    const resultados = await Promise.all([
      tokenCorexa(dependencias()),
      tokenCorexa(dependencias()),
    ]);

    expect(resultados.map((r) => r?.token)).toEqual(['token-simulado', 'token-simulado']);
    expect(renovar).toHaveBeenCalledExactlyOnceWith('refresh-viejo');
    const guardada = await cuenta();
    expect(descifrar(guardada.refreshTokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe(
      'refresh-simulado',
    );
    expect(guardada.tokenExpiraEn?.getTime()).toBeGreaterThan(Date.now() + 8 * 24 * 3_600_000);
  });

  it('si Mercado Pago rechaza la renovación devuelve null, pide reconectar y apaga', async () => {
    await conectar();
    await encender(true);
    await porVencer();
    const antes = (await auditoria()).length;
    const renovar = vi.spyOn(prueba.pagos, 'renovar');

    prueba.pagos.fallarProximo(false);
    expect(await tokenCorexa(dependencias())).toBeNull();

    expect(await estado()).toMatchObject({
      conectada: true,
      encendido: false,
      debeReconectar: true,
    });
    expect(await auditadoDesde(antes)).toMatchObject([
      {
        gimnasioId: null,
        usuarioId: null,
        accion: ACCIONES_AUDITORIA.PAGO_COREXA_APAGAR,
        datos: { motivo: 'renovacion_fallida' },
      },
    ]);
    // No se insiste con un token rechazado, ni se puede encender sin reconectar.
    expect(await tokenCorexa(dependencias())).toBeNull();
    expect(renovar).toHaveBeenCalledTimes(1);
    expect((await encender(true)).statusCode).toBe(409);

    await conectar();
    expect(await estado()).toMatchObject({ debeReconectar: false, encendido: false });
    expect((await cuenta()).renovacionFallidaEn).toBeNull();
  });

  it('si Mercado Pago no responde, lanza y no marca nada', async () => {
    await conectar();
    await encender(true);
    await porVencer();

    prueba.pagos.fallarProximo(true);
    await expect(tokenCorexa(dependencias())).rejects.toMatchObject({
      name: 'ErrorProveedorPagos',
      transitorio: true,
    });

    expect(await cuenta()).toMatchObject({ encendido: true, renovacionFallidaEn: null });
    expect(await estado()).toMatchObject({ debeReconectar: false });
  });
});
