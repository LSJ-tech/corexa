import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  type EstadoCobro,
  type EstadoCobroEnLinea,
  type RespuestaSesion,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar, descifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { tokenVigente } from '../../../src/modules/cobro-en-linea/cuenta.js';
import { contextoDeSistema } from '../../../src/modules/recordatorios/generar.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * Conectar la cuenta de Mercado Pago del gimnasio (OAuth), encender o apagar el cobro,
 * desconectarla y obtener un token vigente. Solo el administrador, y solo con el plan Pro.
 */

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let tokenSuperadmin: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  tokenSuperadmin = accessTokenDe(
    await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

async function conSesion(gimnasioId: string, rol: 'admin' | 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const token = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  return { usuario, token };
}

/** Un gimnasio con sus tres roles; con el plan Pro (función `cobro_en_linea`) o sin ella. */
async function gimnasioDePrueba(pro: boolean) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const plan = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: pro ? ['cobro_en_linea'] : [],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: plan.id, precioMensual: 30_000 },
  });
  return {
    gimnasio,
    admin: await conSesion(gimnasio.id, 'admin'),
    staff: await conSesion(gimnasio.id, 'staff'),
    entrenador: await conSesion(gimnasio.id, 'entrenador'),
  };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

const pedir = (
  metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  token: string,
  payload?: object,
) =>
  prueba.app.inject({
    method: metodo,
    url: `/v1/cobro-en-linea${url}`,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });

/** El `state` que Mercado Pago devolvería: el que va en la URL de autorización. */
async function iniciar(token: string): Promise<string> {
  const respuesta = await pedir('POST', '/conexion', token);
  expect(respuesta.statusCode).toBe(200);
  const state = new URL(respuesta.json<{ url: string }>().url).searchParams.get('state');
  if (state === null) throw new Error('La URL no trae state.');
  return state;
}

const volver = (token: string, state: string, code = 'codigo-de-prueba') =>
  pedir('POST', '/conexion/vuelta', token, { code, state });

async function conectar(g: Gimnasio) {
  const respuesta = await volver(g.admin.token, await iniciar(g.admin.token));
  expect(respuesta.statusCode).toBe(200);
}

const cuentaDe = (gimnasioId: string) =>
  migrador.prisma.cuentaCobro.findUniqueOrThrow({ where: { gimnasioId } });

/** `tokenVigente` abre su propia transacción: aquí se llama como lo haría un usuario del gimnasio. */
const conTokenVigente = (g: Gimnasio, opciones?: { incluirApagada?: boolean }) =>
  tokenVigente(
    app.prisma,
    contextoDe(g.admin.usuario.id, g.gimnasio.id),
    prueba.pagos,
    CLAVE_CIFRADO_PRUEBA,
    opciones,
  );

describe('plan y permisos', () => {
  it('sin cobro_en_linea en el plan, todas las rutas salvo GET /estado responden 403 FUNCION_NO_INCLUIDA', async () => {
    const g = await gimnasioDePrueba(false);

    const estado = await pedir('GET', '/estado', g.admin.token);
    expect(estado.statusCode).toBe(200);
    expect(estado.json<EstadoCobroEnLinea>()).toEqual({
      incluida: false,
      disponible: false,
      conectada: false,
      encendido: false,
      conectadaEn: null,
      automatico: {
        incluida: false,
        encendido: false,
        vivos: 0,
        sinTerminar: 0,
        // Sin cuenta conectada no hay cómo hablar con Mercado Pago.
        llegaAMercadoPago: false,
      },
    });

    const rutas = [
      pedir('POST', '/conexion', g.admin.token),
      pedir('POST', '/conexion/vuelta', g.admin.token, { code: 'x', state: 'y' }),
      pedir('PUT', '/encendido', g.admin.token, { encendido: true }),
      pedir('DELETE', '/conexion', g.admin.token),
    ];
    for (const respuesta of await Promise.all(rutas)) {
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
        CODIGOS_ERROR.FUNCION_NO_INCLUIDA,
      );
    }
    expect(await migrador.prisma.cuentaCobro.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(
      0,
    );
  });

  it('con el plan Pro, el estado dice que está disponible', async () => {
    const g = await gimnasioDePrueba(true);
    const estado = await pedir('GET', '/estado', g.admin.token);
    expect(estado.json<EstadoCobroEnLinea>()).toMatchObject({
      incluida: true,
      disponible: true,
      conectada: false,
    });
  });

  it('con el plan Pro y el servicio apagado, lo incluye pero no está disponible', async () => {
    const g = await gimnasioDePrueba(true);
    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const estado = await apagada.app.inject({
        method: 'GET',
        url: '/v1/cobro-en-linea/estado',
        headers: conToken(g.admin.token),
      });
      expect(estado.json<EstadoCobroEnLinea>()).toMatchObject({
        incluida: true,
        disponible: false,
      });
    } finally {
      await apagada.cerrar();
    }
  });

  it('staff, entrenador y soporte reciben 403', async () => {
    const g = await gimnasioDePrueba(true);
    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${g.gimnasio.id}`,
      headers: conToken(tokenSuperadmin),
    });
    expect(entrada.statusCode).toBe(200);
    const soporte = entrada.json<RespuestaSesion>().accessToken;

    for (const token of [g.staff.token, g.entrenador.token, soporte]) {
      const respuestas = await Promise.all([
        pedir('GET', '/estado', token),
        pedir('POST', '/conexion', token),
        pedir('POST', '/conexion/vuelta', token, { code: 'x', state: 'y' }),
        pedir('PUT', '/encendido', token, { encendido: true }),
        pedir('DELETE', '/conexion', token),
      ]);
      for (const respuesta of respuestas) {
        expect(respuesta.statusCode).toBe(403);
        expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
          CODIGOS_ERROR.PROHIBIDO,
        );
      }
    }
    expect(await migrador.prisma.cuentaCobro.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(
      0,
    );
  });
});

describe('conexión con Mercado Pago', () => {
  it('el state es de un solo uso, vence a los 10 minutos y está atado al gimnasio y al usuario; otro gimnasio no puede usarlo', async () => {
    const a = await gimnasioDePrueba(true);
    const b = await gimnasioDePrueba(true);
    const otroAdminDeA = await conSesion(a.gimnasio.id, 'admin');

    // Un solo uso.
    const state = await iniciar(a.admin.token);
    expect((await volver(a.admin.token, state)).statusCode).toBe(200);
    const repetido = await volver(a.admin.token, state);
    expect(repetido.statusCode).toBe(400);
    expect(repetido.json<{ error: { codigo: string } }>().error.codigo).toBe(
      CODIGOS_ERROR.SOLICITUD_INVALIDA,
    );

    // Atado al gimnasio: el administrador de otro gimnasio no lo puede usar, ni gasta el de A.
    const ajeno = await iniciar(a.admin.token);
    expect((await volver(b.admin.token, ajeno)).statusCode).toBe(400);
    expect(await migrador.prisma.cuentaCobro.count({ where: { gimnasioId: b.gimnasio.id } })).toBe(
      0,
    );

    // Atado al usuario: otro administrador del mismo gimnasio tampoco.
    expect((await volver(otroAdminDeA.token, ajeno)).statusCode).toBe(400);
    // Y el de A, que no se gastó, sigue sirviendo.
    expect((await volver(a.admin.token, ajeno)).statusCode).toBe(200);

    // Alterado o inventado.
    const [carga = '', firma = ''] = (await iniciar(a.admin.token)).split('.');
    expect((await volver(a.admin.token, `${carga}.${firma.slice(0, -2)}AA`)).statusCode).toBe(400);
    expect((await volver(a.admin.token, 'cualquier-cosa')).statusCode).toBe(400);

    // Un state nuevo reemplaza al anterior.
    const primero = await iniciar(a.admin.token);
    const segundo = await iniciar(a.admin.token);
    expect((await volver(a.admin.token, primero)).statusCode).toBe(400);
    expect((await volver(a.admin.token, segundo)).statusCode).toBe(200);
  });

  it('el state vence a los 10 minutos', async () => {
    const g = await gimnasioDePrueba(true);
    const state = await iniciar(g.admin.token);
    const cuenta = await cuentaDe(g.gimnasio.id);
    const minutos = (cuenta.stateExpiraEn?.getTime() ?? 0) - Date.now();
    expect(minutos).toBeGreaterThan(9 * 60_000);
    expect(minutos).toBeLessThanOrEqual(10 * 60_000);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 + 1_000 });
    const tarde = await volver(g.admin.token, state);
    vi.useRealTimers();
    expect(tarde.statusCode).toBe(400);
    expect((await cuentaDe(g.gimnasio.id)).vendedorId).toBeNull();

    // También cuenta el plazo guardado en la base.
    const otro = await iniciar(g.admin.token);
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { stateExpiraEn: new Date(Date.now() - 1_000) },
    });
    expect((await volver(g.admin.token, otro)).statusCode).toBe(400);
  });

  it('la vuelta guarda los tokens cifrados (en la base no aparece el token en claro) y nunca los devuelve', async () => {
    const g = await gimnasioDePrueba(true);
    const { url } = (await pedir('POST', '/conexion', g.admin.token)).json<{ url: string }>();
    expect(url).toContain(
      encodeURIComponent('https://panel.example.com/configuracion/cobro-en-linea/conectado'),
    );
    const state = new URL(url).searchParams.get('state') ?? '';

    const vuelta = await volver(g.admin.token, state);
    expect(vuelta.statusCode).toBe(200);
    expect(vuelta.json<EstadoCobroEnLinea>()).toMatchObject({
      disponible: true,
      conectada: true,
      encendido: false,
    });
    const estado = await pedir('GET', '/estado', g.admin.token);

    const cuenta = await cuentaDe(g.gimnasio.id);
    expect(cuenta.vendedorId).toBe(prueba.pagos.vendedorId);
    expect(cuenta.conectadaPorId).toBe(g.admin.usuario.id);
    expect(cuenta.stateHash).toBeNull();
    expect(cuenta.accessTokenCifrado).not.toContain('token-simulado');
    expect(cuenta.refreshTokenCifrado).not.toContain('refresh-simulado');
    expect(descifrar(cuenta.accessTokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe('token-simulado');
    expect(descifrar(cuenta.refreshTokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe(
      'refresh-simulado',
    );

    // Ni las respuestas, ni los registros, ni la auditoría llevan los tokens.
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id },
    });
    const todo = JSON.stringify([vuelta.body, estado.body, auditoria, prueba.lineasLog]);
    for (const secreto of ['token-simulado', 'refresh-simulado', 'codigo-de-prueba']) {
      expect(todo).not.toContain(secreto);
    }
    expect(auditoria.map((a) => a.accion)).toContain(ACCIONES_AUDITORIA.COBRO_EN_LINEA_CONECTAR);
  });

  it('si Mercado Pago rechaza el código, no queda conectada y el state ya no sirve', async () => {
    const g = await gimnasioDePrueba(true);
    const state = await iniciar(g.admin.token);
    prueba.pagos.fallarProximo(false);
    const rechazada = await volver(g.admin.token, state);
    expect(rechazada.statusCode).toBe(400);
    expect((await cuentaDe(g.gimnasio.id)).vendedorId).toBeNull();

    prueba.pagos.fallarProximo(true);
    const caida = await volver(g.admin.token, await iniciar(g.admin.token));
    expect(caida.statusCode).toBe(502);
    expect((await cuentaDe(g.gimnasio.id)).vendedorId).toBeNull();
  });
});

describe('encender, apagar y desconectar', () => {
  it('no se puede encender sin cuenta conectada', async () => {
    const g = await gimnasioDePrueba(true);
    const sinFila = await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    expect(sinFila.statusCode).toBe(409);

    await iniciar(g.admin.token); // hay fila, pero sin cuenta
    const sinCuenta = await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    expect(sinCuenta.statusCode).toBe(409);
    expect((await cuentaDe(g.gimnasio.id)).encendido).toBe(false);
  });

  it('enciende y apaga con la cuenta conectada, y lo audita una sola vez por cambio', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);

    const encendida = await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    expect(encendida.json<EstadoCobroEnLinea>()).toMatchObject({
      conectada: true,
      encendido: true,
    });
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    const apagada = await pedir('PUT', '/encendido', g.admin.token, { encendido: false });
    expect(apagada.json<EstadoCobroEnLinea>().encendido).toBe(false);

    const acciones = (
      await migrador.prisma.auditoria.findMany({
        where: { gimnasioId: g.gimnasio.id },
        orderBy: { creadoEn: 'asc' },
      })
    ).map((a) => a.accion);
    expect(acciones).toEqual([
      ACCIONES_AUDITORIA.COBRO_EN_LINEA_CONECTAR,
      ACCIONES_AUDITORIA.COBRO_EN_LINEA_ENCENDER,
      ACCIONES_AUDITORIA.COBRO_EN_LINEA_APAGAR,
    ]);
  });

  it('reconectar la misma cuenta mantiene el cobro encendido; otra cuenta lo apaga', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });

    await conectar(g);
    expect(await cuentaDe(g.gimnasio.id).then((c) => c.encendido)).toBe(true);

    prueba.pagos.vendedorId = '222';
    try {
      await conectar(g);
    } finally {
      prueba.pagos.vendedorId = '111';
    }
    const cuenta = await cuentaDe(g.gimnasio.id);
    expect(cuenta.vendedorId).toBe('222');
    expect(cuenta.encendido).toBe(false);
  });

  it('desconectar borra los tokens y apaga el cobro', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });

    const respuesta = await pedir('DELETE', '/conexion', g.admin.token);
    expect(respuesta.statusCode).toBe(204);

    const cuenta = await cuentaDe(g.gimnasio.id);
    expect(cuenta).toMatchObject({
      encendido: false,
      vendedorId: null,
      accessTokenCifrado: null,
      refreshTokenCifrado: null,
      tokenExpiraEn: null,
      conectadaEn: null,
    });
    expect(cuenta.desconectadaEn).not.toBeNull();
    const estado = await pedir('GET', '/estado', g.admin.token);
    expect(estado.json<EstadoCobroEnLinea>()).toMatchObject({ conectada: false, encendido: false });
    const acciones = (
      await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.gimnasio.id } })
    ).map((a) => a.accion);
    expect(acciones).toContain(ACCIONES_AUDITORIA.COBRO_EN_LINEA_DESCONECTAR);

    // Desconectar otra vez no falla ni vuelve a anotar nada.
    expect((await pedir('DELETE', '/conexion', g.admin.token)).statusCode).toBe(204);
  });
});

describe('el cobro automático se apaga junto con el cobro en línea', () => {
  /** Conecta, enciende el cobro en línea y, directo en la base, también el automático. */
  async function conAmbosEncendidos() {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { automaticoEncendido: true },
    });
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: true,
      automaticoEncendido: true,
    });
    return g;
  }

  it('apagar el cobro apaga también el automático', async () => {
    const g = await conAmbosEncendidos();
    const respuesta = await pedir('PUT', '/encendido', g.admin.token, { encendido: false });
    expect(respuesta.statusCode).toBe(200);
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: false,
      automaticoEncendido: false,
    });
  });

  it('desconectar la cuenta apaga también el automático', async () => {
    const g = await conAmbosEncendidos();
    expect((await pedir('DELETE', '/conexion', g.admin.token)).statusCode).toBe(204);
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: false,
      automaticoEncendido: false,
    });
  });

  it('conectar otra cuenta apaga también el automático; la misma lo mantiene', async () => {
    const g = await conAmbosEncendidos();
    await conectar(g);
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: true,
      automaticoEncendido: true,
    });

    prueba.pagos.vendedorId = '333';
    try {
      await conectar(g);
    } finally {
      prueba.pagos.vendedorId = '111';
    }
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: false,
      automaticoEncendido: false,
    });
  });

  it('una renovación rechazada apaga también el automático', async () => {
    const g = await conAmbosEncendidos();
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });
    prueba.pagos.fallarProximo(false);
    expect(await conTokenVigente(g)).toBeNull();
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      encendido: false,
      automaticoEncendido: false,
    });
  });
});

/** Un socio con su enlace: sobre él se anotan cobros directo en la base. */
async function socioConEnlace(g: Gimnasio) {
  const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: g.admin.usuario.id,
  });
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
  return { plan, membresia, enlace };
}

const HORA_MS = 3_600_000;

interface DatosCobro {
  estado?: EstadoCobro;
  /** Horas desde que venció (negativo: todavía no vence). */
  vencioHace?: number;
  conDireccion?: boolean;
}

async function crearCobro(g: Gimnasio, datos: DatosCobro = {}) {
  const s = await socioConEnlace(g);
  return migrador.prisma.cobroEnLinea.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: s.membresia.id,
      enlaceId: s.enlace.id,
      planId: s.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: s.membresia.vencimiento,
      estado: datos.estado ?? 'creado',
      urlPago: datos.conDireccion === false ? null : `https://pago.simulado/${randomUUID()}`,
      expiraEn: new Date(Date.now() - (datos.vencioHace ?? -1) * HORA_MS),
    },
  });
}

const PAGOS_EN_CURSO = 'Hay pagos en curso. Apaga el cobro y vuelve a intentarlo en unas horas.';

const mensajeDe = (respuesta: Awaited<ReturnType<typeof pedir>>) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

describe('con pagos en curso', () => {
  it('no se puede desconectar mientras el socio pudo haber pagado, ni apagando el cobro', async () => {
    for (const datos of [
      { estado: 'creado' },
      { estado: 'rechazado' },
      // Venció hace 1 hora: todavía se espera su aviso.
      { estado: 'creado', vencioHace: 1 },
    ] as const) {
      const g = await gimnasioDePrueba(true);
      await conectar(g);
      await crearCobro(g, datos);
      await pedir('PUT', '/encendido', g.admin.token, { encendido: false });

      const respuesta = await pedir('DELETE', '/conexion', g.admin.token);

      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(PAGOS_EN_CURSO);
      expect((await cuentaDe(g.gimnasio.id)).vendedorId).toBe(prueba.pagos.vendedorId);
    }
  });

  it('un cobro pasado de plazo, ya resuelto o que no llegó a Mercado Pago no lo impide', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await crearCobro(g, { vencioHace: 2.1 });
    await crearCobro(g, { estado: 'rechazado', vencioHace: 2.1 });
    await crearCobro(g, { conDireccion: false });
    for (const estado of ['aplicado', 'vencido', 'por_revisar', 'resuelto'] as const) {
      await crearCobro(g, { estado });
    }
    // El de otro gimnasio no cuenta.
    await crearCobro(await gimnasioDePrueba(true));

    expect((await pedir('DELETE', '/conexion', g.admin.token)).statusCode).toBe(204);
  });

  it('con la cuenta ya conectada no se puede iniciar otra conexión', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await crearCobro(g);

    const respuesta = await pedir('POST', '/conexion', g.admin.token);

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(PAGOS_EN_CURSO);
  });

  it('a la vuelta, otra cuenta no reemplaza a la que tiene pagos en curso; la misma sí se renueva', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    const antes = await cuentaDe(g.gimnasio.id);
    // El socio empieza a pagar después de que el administrador salió a Mercado Pago.
    const state = await iniciar(g.admin.token);
    await crearCobro(g);

    prueba.pagos.vendedorId = '222';
    let otra;
    try {
      otra = await volver(g.admin.token, state);
    } finally {
      prueba.pagos.vendedorId = '111';
    }

    expect(otra.statusCode).toBe(409);
    expect(mensajeDe(otra)).toBe(PAGOS_EN_CURSO);
    expect(await cuentaDe(g.gimnasio.id)).toMatchObject({
      vendedorId: '111',
      encendido: true,
      accessTokenCifrado: antes.accessTokenCifrado,
    });

    // La misma cuenta: el state se toma antes de que aparezca el cobro.
    await migrador.prisma.cobroEnLinea.deleteMany({ where: { gimnasioId: g.gimnasio.id } });
    const otroState = await iniciar(g.admin.token);
    await crearCobro(g);
    expect((await volver(g.admin.token, otroState)).statusCode).toBe(200);
    expect((await cuentaDe(g.gimnasio.id)).encendido).toBe(true);
  });
});

describe('tokenVigente', () => {
  const encender = async (g: Gimnasio, encendido: boolean) => {
    const respuesta = await pedir('PUT', '/encendido', g.admin.token, { encendido });
    expect(respuesta.statusCode).toBe(200);
  };
  /** Le queda un día al token: la próxima petición lo renueva. */
  const porVencer = (g: Gimnasio) =>
    migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });
  /** Mercado Pago rechaza la renovación (también se intenta con el cobro apagado). */
  const rechazar = async (g: Gimnasio) => {
    prueba.pagos.fallarProximo(false);
    expect(await conTokenVigente(g, { incluirApagada: true })).toBeNull();
  };
  const rechazosAnotados = (g: Gimnasio) =>
    migrador.prisma.auditoria.count({
      where: {
        gimnasioId: g.gimnasio.id,
        accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
      },
    });

  const clave = CLAVE_CIFRADO_PRUEBA;

  it('entrega el token sin renovar mientras falta tiempo, y null sin cuenta o con el cobro apagado', async () => {
    const g = await gimnasioDePrueba(true);
    const renovar = vi.spyOn(prueba.pagos, 'renovar');
    expect(await conTokenVigente(g)).toBeNull();

    await conectar(g);
    expect(await conTokenVigente(g)).toBeNull();
    expect(await conTokenVigente(g, { incluirApagada: true })).toEqual({
      token: 'token-simulado',
      vendedorId: prueba.pagos.vendedorId,
    });

    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    expect(await conTokenVigente(g)).toEqual({
      token: 'token-simulado',
      vendedorId: prueba.pagos.vendedorId,
    });
    expect(renovar).not.toHaveBeenCalled();
  });

  it('tokenVigente renueva cerca del vencimiento y guarda el refresh nuevo', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    const vence = new Date(Date.now() + 3 * 24 * 3_600_000);
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: {
        accessTokenCifrado: cifrar('acceso-viejo', clave),
        refreshTokenCifrado: cifrar('refresh-viejo', clave),
        tokenExpiraEn: vence,
      },
    });
    const renovar = vi.spyOn(prueba.pagos, 'renovar');

    const token = await conTokenVigente(g);
    expect(token).toEqual({ token: 'token-simulado', vendedorId: prueba.pagos.vendedorId });
    expect(renovar).toHaveBeenCalledExactlyOnceWith('refresh-viejo');

    const cuenta = await cuentaDe(g.gimnasio.id);
    expect(descifrar(cuenta.accessTokenCifrado ?? '', clave)).toBe('token-simulado');
    expect(descifrar(cuenta.refreshTokenCifrado ?? '', clave)).toBe('refresh-simulado');
    expect(cuenta.tokenExpiraEn?.getTime()).toBeGreaterThan(vence.getTime() + 24 * 3_600_000);
    expect(cuenta.encendido).toBe(true);

    // Ya renovado, la siguiente llamada no vuelve a pedirlo.
    await conTokenVigente(g);
    expect(renovar).toHaveBeenCalledTimes(1);
  });

  it('dos renovaciones a la vez piden el token una sola vez', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });
    const renovar = vi.spyOn(prueba.pagos, 'renovar');

    const resultados = await Promise.all([conTokenVigente(g), conTokenVigente(g)]);
    expect(resultados.every((r) => r?.token === 'token-simulado')).toBe(true);
    expect(renovar).toHaveBeenCalledTimes(1);
  });

  it('una renovación rechazada apaga el cobro y audita', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });

    prueba.pagos.fallarProximo(false);
    expect(await conTokenVigente(g)).toBeNull();

    expect((await cuentaDe(g.gimnasio.id)).encendido).toBe(false);
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: {
        gimnasioId: g.gimnasio.id,
        accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
      },
    });
    expect(auditoria).toHaveLength(1);
    expect(JSON.stringify(auditoria)).not.toContain('refresh');
  });

  it('si quien llama falla después de recibir el token, el refresh nuevo igual queda guardado', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: {
        refreshTokenCifrado: cifrar('refresh-viejo', clave),
        tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000),
      },
    });

    // Quien llama (crear una preferencia, aplicar un pago) revienta con el token en la mano.
    await expect(
      enContexto(app.prisma, contextoDe(g.admin.usuario.id, g.gimnasio.id), async () => {
        const token = await conTokenVigente(g);
        expect(token).not.toBeNull();
        throw new Error('falla del llamador');
      }),
    ).rejects.toThrow('falla del llamador');

    const cuenta = await cuentaDe(g.gimnasio.id);
    expect(descifrar(cuenta.refreshTokenCifrado ?? '', clave)).toBe('refresh-simulado');
    expect(cuenta.tokenExpiraEn?.getTime()).toBeGreaterThan(Date.now() + 24 * 3_600_000 * 7);
  });

  it('una renovación rechazada deja el cobro apagado y auditado aunque quien llama falle después', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });

    prueba.pagos.fallarProximo(false);
    await expect(
      enContexto(app.prisma, contextoDe(g.admin.usuario.id, g.gimnasio.id), async () => {
        await conTokenVigente(g);
        throw new Error('falla del llamador');
      }),
    ).rejects.toThrow('falla del llamador');

    expect((await cuentaDe(g.gimnasio.id)).encendido).toBe(false);
    expect(
      await migrador.prisma.auditoria.count({
        where: {
          gimnasioId: g.gimnasio.id,
          accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
        },
      }),
    ).toBe(1);
  });

  it('los reintentos rechazados no repiten la fila de auditoría', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await encender(g, true);
    await porVencer(g);

    await rechazar(g);
    await rechazar(g);

    expect(await rechazosAnotados(g)).toBe(1);
  });

  it('apagada por el gimnasio y rechazada, queda una sola fila', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await encender(g, true);
    await encender(g, false);
    await porVencer(g);

    await rechazar(g);
    await rechazar(g);

    expect(await rechazosAnotados(g)).toBe(1);
  });

  it('vuelta a encender y rechazada, se anota otra vez', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await encender(g, true);
    await porVencer(g);
    await rechazar(g);

    await encender(g, true);
    await rechazar(g);

    expect(await rechazosAnotados(g)).toBe(2);
  });

  it('reconectada y rechazada, se anota otra vez', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await encender(g, true);
    await porVencer(g);
    await rechazar(g);

    // La misma cuenta se reconecta y sigue apagada: la anotación anterior ya no cuenta.
    await conectar(g);
    await porVencer(g);
    await rechazar(g);

    expect(await rechazosAnotados(g)).toBe(2);
  });

  it('una tarea sin usuario lo pide con el contexto de sistema', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    expect(
      await tokenVigente(app.prisma, contextoDeSistema(g.gimnasio.id), prueba.pagos, clave),
    ).toEqual({ token: 'token-simulado', vendedorId: prueba.pagos.vendedorId });
  });

  it('una falla pasajera no apaga el cobro: el error sigue de largo', async () => {
    const g = await gimnasioDePrueba(true);
    await conectar(g);
    await pedir('PUT', '/encendido', g.admin.token, { encendido: true });
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });

    prueba.pagos.fallarProximo(true);
    await expect(conTokenVigente(g)).rejects.toMatchObject({
      name: 'ErrorProveedorPagos',
      transitorio: true,
    });

    expect((await cuentaDe(g.gimnasio.id)).encendido).toBe(true);
    expect(
      await migrador.prisma.auditoria.count({
        where: {
          gimnasioId: g.gimnasio.id,
          accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
        },
      }),
    ).toBe(0);
  });

  it('el token de una cuenta creada a mano (sin conectar) no se entrega', async () => {
    const g = await gimnasioDePrueba(true);
    await crearCuentaCobro(migrador.prisma, g.gimnasio.id);
    expect(await conTokenVigente(g)).toBeNull();
  });
});
