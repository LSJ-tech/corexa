import { createHmac, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  fechaADate,
  MENSAJES_WHATSAPP,
  parsearFechaISO,
  sumarDias,
  TEXTO_PROBLEMA_WHATSAPP,
  type EstadoWhatsapp,
  type FechaISO,
  type FuncionPlan,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { descifrar } from '../../../src/lib/cifrado.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { ErrorProveedorWhatsapp } from '../../../src/modules/whatsapp/errores.js';
import { envioFallido } from '../../../src/modules/whatsapp/proveedor.js';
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
import { canalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearGimnasio, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { darFunciones, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * Conectar, probar, encender y desconectar el WhatsApp de un gimnasio (diseño 2026-12-25, §6).
 * Todo es inventado y nunca se llama a Meta.
 */

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let tokenSuperadmin: string;
let contador = 0;

const SECRETO_META = 'secreto-de-prueba-de-meta';
const CELULAR = '+56 9 8765 4321';
const CELULAR_E164 = '+56987654321';
const CODIGO = 'codigo-de-meta-secreto';
const PRUEBA = 'corexa_vence_hoy_v1';

beforeAll(async () => {
  prueba = await crearAppDePrueba(undefined, {
    META_APP_SECRET: SECRETO_META,
    WHATSAPP_AVISOS_CLAVE: 'clave-de-verificacion-ficticia',
    CONECTAR_URL: 'https://conectar.example.com',
  });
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
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

/** Identificadores como los de Meta: solo dígitos. */
function idMeta(): string {
  contador += 1;
  return `${Date.now()}${contador}`;
}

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

/** Un gimnasio con su administrador y un número propio en una cuenta de Meta. */
async function nuevoGimnasio(opciones: { funciones?: FuncionPlan[]; wabaId?: string } = {}) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  await darFunciones(migrador.prisma, gimnasio.id, opciones.funciones ?? ['whatsapp_automatico']);
  const wabaId = opciones.wabaId ?? idMeta();
  const numero = prueba.whatsapp.agregarNumero(wabaId, { id: idMeta() });
  return { id: gimnasio.id, admin: await conSesion(gimnasio.id, 'admin'), wabaId, numero };
}

type Gimnasio = Awaited<ReturnType<typeof nuevoGimnasio>>;
type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';

const pedir = (metodo: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url: `/v1/whatsapp${url}`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });

type Respuesta = Awaited<ReturnType<typeof pedir>>;

const mensajeDe = (respuesta: Respuesta) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

async function iniciar(g: Gimnasio): Promise<string> {
  const respuesta = await pedir('POST', '/conexion', g.admin.token);
  expect(respuesta.statusCode).toBe(200);
  const url = new URL(respuesta.json<{ url: string }>().url);
  expect(url.origin).toBe('https://conectar.example.com');
  return url.hash.slice(1);
}

interface Destino {
  wabaId?: string;
  phoneNumberId?: string;
  token?: string;
}

const volver = (g: Gimnasio, state: string, destino: Destino = {}) =>
  pedir('POST', '/conexion/vuelta', destino.token ?? g.admin.token, {
    state,
    code: CODIGO,
    wabaId: destino.wabaId ?? g.wabaId,
    phoneNumberId: destino.phoneNumberId ?? g.numero.id,
  });

async function conectar(g: Gimnasio, destino: Destino = {}): Promise<EstadoWhatsapp> {
  const respuesta = await volver(g, await iniciar(g), destino);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<EstadoWhatsapp>();
}

const estadoDe = async (g: Gimnasio) =>
  (await pedir('GET', '/estado', g.admin.token)).json<EstadoWhatsapp>();
const filaDe = (g: Gimnasio) =>
  migrador.prisma.cuentaWhatsapp.findUnique({ where: { gimnasioId: g.id } });
const mensajesDe = (g: Gimnasio) =>
  migrador.prisma.mensajeWhatsapp.findMany({
    where: { gimnasioId: g.id },
    orderBy: { nombre: 'asc' },
  });
const auditoriaDe = (g: Gimnasio) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId: g.id, entidad: 'cuenta_whatsapp' },
    orderBy: { creadoEn: 'asc' },
  });

/** Meta aprueba todos los mensajes de la cuenta y el gimnasio los relee. */
async function aprobar(g: Gimnasio, wabaId = g.wabaId) {
  for (const { nombre } of MENSAJES_WHATSAPP) {
    prueba.whatsapp.cambiarMensaje(wabaId, nombre, { estado: 'aprobado' });
  }
  const respuesta = await pedir('POST', '/mensajes/revisar', g.admin.token);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<EstadoWhatsapp>();
}

const probar = (g: Gimnasio, celular = CELULAR) =>
  pedir('POST', '/prueba', g.admin.token, { celular });
const encender = (g: Gimnasio, encendida = true) =>
  pedir('PUT', '/encendida', g.admin.token, { encendida });
const desconectar = (g: Gimnasio) => pedir('DELETE', '/conexion', g.admin.token);

/** El aviso de Meta sobre la prueba. */
async function entregar(
  g: Gimnasio,
  opciones: { momento?: number; status?: string; codigo?: number } = {},
) {
  const cuenta = await filaDe(g);
  const cuerpo = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: cuenta?.wabaId,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: cuenta?.phoneNumberId },
              statuses: [
                {
                  id: `wamid.${randomUUID()}`,
                  status: opciones.status ?? 'delivered',
                  timestamp: String(opciones.momento ?? Math.floor(Date.now() / 1000)),
                  biz_opaque_callback_data: `prueba:${cuenta?.id ?? ''}`,
                  ...(opciones.codigo === undefined ? {} : { errors: [{ code: opciones.codigo }] }),
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/whatsapp/avisos',
    remoteAddress: ipNueva(),
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${createHmac('sha256', SECRETO_META).update(cuerpo).digest('hex')}`,
    },
    payload: cuerpo,
  });
  expect(respuesta.statusCode).toBe(200);
  await prueba.esperarSegundoPlano();
}

/** Conectado, con los mensajes aprobados y la prueba entregada. */
async function listo(opciones: Parameters<typeof nuevoGimnasio>[0] = {}) {
  const g = await nuevoGimnasio(opciones);
  await conectar(g);
  await aprobar(g);
  expect((await probar(g)).statusCode).toBe(200);
  await entregar(g);
  return g;
}

const enviosDe = (g: Gimnasio) =>
  prueba.whatsapp.enviados.filter((envio) => envio.phoneNumberId === g.numero.id);

// ---------------------------------------------------------------------------
describe('el recorrido completo', () => {
  it('conecta, aprueba, prueba, enciende, apaga y desconecta', async () => {
    const g = await nuevoGimnasio();
    expect(await estadoDe(g)).toEqual({
      incluida: true,
      disponible: true,
      conectada: false,
      numero: null,
      encendida: false,
      problema: null,
      mensajes: { aprobados: 0, total: 2, rechazados: 0, promocion: 0 },
      prueba: 'falta',
      mes: { entregados: 0, noLlegaron: 0 },
    });

    const conectado = await conectar(g);
    expect(conectado).toMatchObject({
      conectada: true,
      numero: g.numero.numeroVisible,
      encendida: false,
      mensajes: { aprobados: 0, total: 2, rechazados: 0, promocion: 0 },
    });
    expect(prueba.whatsapp.suscritas.has(g.wabaId)).toBe(true);
    const fila = await filaDe(g);
    expect(fila).toMatchObject({
      wabaId: g.wabaId,
      phoneNumberId: g.numero.id,
      conectadaPorId: g.admin.usuario.id,
      stateHash: null,
      desconectadaEn: null,
    });
    expect(descifrar(fila?.tokenCifrado ?? '', CLAVE_CIFRADO_PRUEBA)).toBe(
      'token-whatsapp-simulado',
    );
    const pin = prueba.whatsapp.registrados.get(g.numero.id);
    expect(pin).toMatch(/^\d{6}$/);
    expect(fila?.pinCifrado).not.toContain(pin);
    expect(await mensajesDe(g)).toHaveLength(4);

    expect((await aprobar(g)).mensajes).toEqual({
      aprobados: 2,
      total: 2,
      rechazados: 0,
      promocion: 0,
    });

    const probada = await probar(g);
    expect(probada.statusCode).toBe(200);
    expect(probada.json<EstadoWhatsapp>().prueba).toBe('enviada');
    expect(enviosDe(g)).toMatchObject([
      { destino: CELULAR_E164, mensaje: PRUEBA, referencia: `prueba:${fila?.id ?? ''}` },
    ]);
    await entregar(g);
    expect((await estadoDe(g)).prueba).toBe('entregada');

    const encendida = await encender(g);
    expect(encendida.json<EstadoWhatsapp>().encendida).toBe(true);
    await encender(g);
    expect((await encender(g, false)).json<EstadoWhatsapp>().encendida).toBe(false);

    expect((await desconectar(g)).statusCode).toBe(204);
    expect(await filaDe(g)).toMatchObject({
      tokenCifrado: null,
      encendida: false,
      problema: null,
      pruebaEnviadaEn: null,
      pruebaEntregadaEn: null,
    });
    expect(prueba.whatsapp.suscritas.has(g.wabaId)).toBe(false);
    expect(await estadoDe(g)).toMatchObject({ conectada: false, numero: null, prueba: 'falta' });
    expect((await desconectar(g)).statusCode).toBe(204);

    const auditoria = await auditoriaDe(g);
    expect(auditoria.map((fila) => fila.accion)).toEqual([
      ACCIONES_AUDITORIA.WHATSAPP_CONECTAR,
      ACCIONES_AUDITORIA.WHATSAPP_ENCENDER,
      ACCIONES_AUDITORIA.WHATSAPP_APAGAR,
      ACCIONES_AUDITORIA.WHATSAPP_DESCONECTAR,
    ]);
    expect(auditoria.every((fila) => fila.usuarioId === g.admin.usuario.id)).toBe(true);
  });

  it('ni la respuesta, ni los registros, ni la auditoría llevan secretos o teléfonos', async () => {
    const respuestas: string[] = [];
    const g = await nuevoGimnasio();
    const state = await iniciar(g);
    respuestas.push((await volver(g, state)).body);
    await aprobar(g);
    respuestas.push((await probar(g)).body);
    vi.spyOn(prueba.whatsapp, 'enviar').mockResolvedValueOnce(envioFallido('socio', 131026));
    respuestas.push((await probar(g)).body);
    respuestas.push((await pedir('GET', '/estado', g.admin.token)).body);
    const pin = prueba.whatsapp.registrados.get(g.numero.id) ?? 'sin pin';
    const fila = await filaDe(g);

    const todo = [...respuestas, ...prueba.lineasLog, JSON.stringify(await auditoriaDe(g))].join(
      '\n',
    );
    for (const secreto of [
      'token-whatsapp-simulado',
      CODIGO,
      state,
      fila?.tokenCifrado ?? 'sin clave',
      CELULAR_E164.slice(1),
      CELULAR,
      'ignora este mensaje',
    ]) {
      expect(todo).not.toContain(secreto);
    }
    // El PIN son seis dígitos: que no aparezca suelto en ninguna parte.
    expect(todo).not.toMatch(new RegExp(`(?<![\\w-])${pin}(?![\\w-])`));
  });
});

// ---------------------------------------------------------------------------
describe('el permiso de conexión', () => {
  const sinConectar = async (g: Gimnasio, respuesta: Respuesta) => {
    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta)).toContain('WhatsApp');
    expect((await estadoDe(g)).conectada).toBe(false);
  };

  it('vence a los 10 minutos', async () => {
    const g = await nuevoGimnasio();
    const state = await iniciar(g);
    const expira = (await filaDe(g))?.stateExpiraEn?.getTime() ?? 0;
    expect(expira - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(expira - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { stateExpiraEn: new Date(Date.now() - 1000) },
    });

    await sinConectar(g, await volver(g, state));
  });

  it('sirve una sola vez, aunque después falle', async () => {
    const g = await nuevoGimnasio();
    const state = await iniciar(g);
    vi.spyOn(prueba.whatsapp, 'canjearCodigo').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('rechazado', 100),
    );

    expect((await volver(g, state)).statusCode).toBe(400);
    await sinConectar(g, await volver(g, state));
  });

  it('dos vueltas a la vez con el mismo permiso: solo una conecta', async () => {
    const g = await nuevoGimnasio();
    const state = await iniciar(g);

    const respuestas = await Promise.all([volver(g, state), volver(g, state)]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    expect(await auditoriaDe(g)).toHaveLength(1);
    expect(await mensajesDe(g)).toHaveLength(4);
  });

  it('no sirve para otro usuario ni para otro gimnasio', async () => {
    const g = await nuevoGimnasio();
    const otro = await nuevoGimnasio();
    const colega = await conSesion(g.id, 'admin');
    const state = await iniciar(g);

    await sinConectar(g, await volver(g, state, { token: colega.token }));
    await sinConectar(otro, await volver(otro, state));
    expect((await volver(g, state)).statusCode).toBe(200);
  });

  it('el de Mercado Pago no sirve aquí, ni este allá', async () => {
    const g = await nuevoGimnasio({ funciones: ['whatsapp_automatico', 'cobro_en_linea'] });
    const cobro = (metodo: Metodo, url: string, payload?: object) =>
      prueba.app.inject({
        method: metodo,
        url: `/v1/cobro-en-linea${url}`,
        headers: conToken(g.admin.token),
        ...(payload === undefined ? {} : { payload }),
      });
    const delCobro = await cobro('POST', '/conexion');
    expect(delCobro.statusCode).toBe(200);
    const stateCobro =
      new URL(delCobro.json<{ url: string }>().url).searchParams.get('state') ?? '';
    const stateWhatsapp = await iniciar(g);

    await sinConectar(g, await volver(g, stateCobro));
    const cruzado = await cobro('POST', '/conexion/vuelta', {
      code: 'codigo-de-prueba',
      state: stateWhatsapp,
    });
    expect(cruzado.statusCode).toBe(400);
    expect((await volver(g, stateWhatsapp)).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------
describe('el número', () => {
  async function sinNada(g: Gimnasio) {
    expect((await filaDe(g))?.tokenCifrado).toBeNull();
    expect((await filaDe(g))?.pinCifrado).toBeNull();
    expect((await estadoDe(g)).conectada).toBe(false);
    expect(prueba.whatsapp.registrados.has(g.numero.id)).toBe(false);
    expect(prueba.whatsapp.suscritas.has(g.wabaId)).toBe(false);
    expect(await mensajesDe(g)).toEqual([]);
  }

  it('que no es de la cuenta se rechaza', async () => {
    const g = await nuevoGimnasio();

    const respuesta = await volver(g, await iniciar(g), { phoneNumberId: idMeta() });

    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta)).toContain('no es de esa cuenta');
    await sinNada(g);
  });

  it('que ya se usa en el celular se rechaza sin registrarlo', async () => {
    const g = await nuevoGimnasio();
    const enCelular = prueba.whatsapp.agregarNumero(g.wabaId, {
      id: idMeta(),
      enAppDelCelular: true,
    });

    const respuesta = await volver(g, await iniciar(g), { phoneNumberId: enCelular.id });

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toContain('WhatsApp Business del celular');
    expect(prueba.whatsapp.registrados.has(enCelular.id)).toBe(false);
    await sinNada(g);
  });

  it('que ya tiene otro gimnasio da 409', async () => {
    const primero = await nuevoGimnasio();
    await conectar(primero);
    const segundo = await nuevoGimnasio({ wabaId: primero.wabaId });
    const antes = prueba.whatsapp.registrados.get(primero.numero.id);

    const respuesta = await volver(segundo, await iniciar(segundo), {
      phoneNumberId: primero.numero.id,
    });

    expect(respuesta.statusCode).toBe(409);
    expect(prueba.whatsapp.registrados.get(primero.numero.id)).toBe(antes);
    expect((await estadoDe(segundo)).conectada).toBe(false);
    expect((await estadoDe(primero)).conectada).toBe(true);
  });

  it('dos gimnasios a la vez por el mismo número: solo uno lo queda', async () => {
    const primero = await nuevoGimnasio();
    const segundo = await nuevoGimnasio({ wabaId: primero.wabaId });
    const estados = [await iniciar(primero), await iniciar(segundo)];

    const respuestas = await Promise.all([
      volver(primero, estados[0] ?? ''),
      volver(segundo, estados[1] ?? '', { phoneNumberId: primero.numero.id }),
    ]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });
});

// ---------------------------------------------------------------------------
describe('los números anteriores', () => {
  const otroNumero = (g: Gimnasio) => prueba.whatsapp.agregarNumero(g.wabaId, { id: idMeta() }).id;
  const anterioresDe = async (g: Gimnasio) => (await filaDe(g))?.numerosAnteriores;

  it('al conectar otro se guarda el anterior, sin repetir ni incluir el vigente', async () => {
    const g = await nuevoGimnasio();
    const primero = g.numero.id;
    const segundo = otroNumero(g);
    await conectar(g);
    expect(await anterioresDe(g)).toEqual([]);

    await conectar(g, { phoneNumberId: segundo });
    await conectar(g, { phoneNumberId: segundo });
    expect(await anterioresDe(g)).toEqual([primero]);

    await conectar(g);
    expect(await anterioresDe(g)).toEqual([segundo]);
  });

  it('también al reconectar con otro después de desconectar', async () => {
    const g = await nuevoGimnasio();
    const segundo = otroNumero(g);
    await conectar(g);
    expect((await desconectar(g)).statusCode).toBe(204);

    await conectar(g, { phoneNumberId: segundo });

    expect(await anterioresDe(g)).toEqual([g.numero.id]);
  });

  it('un número que conecta otro gimnasio deja de ser de quien lo tuvo', async () => {
    const antiguo = await nuevoGimnasio();
    const segundo = otroNumero(antiguo);
    await conectar(antiguo);
    await conectar(antiguo, { phoneNumberId: segundo });
    const nuevo = await nuevoGimnasio({ wabaId: antiguo.wabaId });

    await conectar(nuevo, { phoneNumberId: antiguo.numero.id });

    expect(await anterioresDe(antiguo)).toEqual([]);
    expect((await filaDe(antiguo))?.phoneNumberId).toBe(segundo);
  });
});

// ---------------------------------------------------------------------------
describe('Revisar mensajes con un problema de la cuenta', () => {
  it.each([
    [190, 'clave'],
    [131042, 'pago'],
    [368, 'restringida'],
  ] as const)('el código %i lo anota como "%s" y avisa una vez', async (codigo, problema) => {
    const g = await nuevoGimnasio();
    await conectar(g);
    const alertas = () =>
      prueba.canales.correo.correos.filter((c) => c.destino === g.admin.usuario.email);

    for (let vez = 0; vez < 2; vez += 1) {
      prueba.whatsapp.fallarProximo({ codigo, estado: 400 });
      const respuesta = await pedir('POST', '/mensajes/revisar', g.admin.token);

      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(TEXTO_PROBLEMA_WHATSAPP[problema]);
    }
    await prueba.esperarSegundoPlano();

    expect((await estadoDe(g)).problema).toBe(problema);
    expect(alertas()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe('una falla de Meta a mitad de camino', () => {
  it.each([
    'canjearCodigo',
    'numerosDeLaCuenta',
    'estaEnAppDelCelular',
    'registrarNumero',
    'suscribir',
  ] as const)('en %s no deja una conexión a medias y se puede repetir', async (llamada) => {
    const g = await nuevoGimnasio();
    vi.spyOn(prueba.whatsapp, llamada).mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    const respuesta = await volver(g, await iniciar(g));

    expect(respuesta.statusCode).toBe(502);
    expect((await estadoDe(g)).conectada).toBe(false);
    expect((await filaDe(g))?.tokenCifrado).toBeNull();
    expect(await mensajesDe(g)).toEqual([]);
    expect(await auditoriaDe(g)).toEqual([]);
    expect((await conectar(g)).conectada).toBe(true);
  });

  it('al repetir usa el mismo PIN con el mismo número', async () => {
    const g = await nuevoGimnasio();
    const registrar = vi.spyOn(prueba.whatsapp, 'registrarNumero');
    vi.spyOn(prueba.whatsapp, 'suscribir').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    expect((await volver(g, await iniciar(g))).statusCode).toBe(502);
    await conectar(g);

    expect(registrar).toHaveBeenCalledTimes(2);
    expect(registrar.mock.calls[0]?.[2]).toBe(registrar.mock.calls[1]?.[2]);
  });

  it('con otro número que falla, la conexión anterior y su PIN siguen intactos', async () => {
    const g = await listo();
    await encender(g);
    const antes = await filaDe(g);
    const pin = prueba.whatsapp.registrados.get(g.numero.id);
    const otro = prueba.whatsapp.agregarNumero(g.wabaId, { id: idMeta() });
    vi.spyOn(prueba.whatsapp, 'suscribir').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    expect((await volver(g, await iniciar(g), { phoneNumberId: otro.id })).statusCode).toBe(502);

    expect(await filaDe(g)).toMatchObject({
      phoneNumberId: g.numero.id,
      tokenCifrado: antes?.tokenCifrado,
      encendida: true,
    });
    const registrar = vi.spyOn(prueba.whatsapp, 'registrarNumero');
    await conectar(g);
    expect(registrar.mock.calls[0]?.[2]).toBe(pin);
  });

  it.each([
    [133005, 409, 'verificación en dos pasos'],
    [133016, 409, '72 horas'],
  ])('el código %i al registrar dice qué hacer', async (codigo, estado, texto) => {
    const g = await nuevoGimnasio();
    vi.spyOn(prueba.whatsapp, 'registrarNumero').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('rechazado', codigo),
    );

    const respuesta = await volver(g, await iniciar(g));

    expect(respuesta.statusCode).toBe(estado);
    expect(mensajeDe(respuesta)).toContain(texto);
  });
});

// ---------------------------------------------------------------------------
describe('los mensajes', () => {
  it('si fallan al conectar, la conexión queda y revisar los completa', async () => {
    const g = await nuevoGimnasio();
    vi.spyOn(prueba.whatsapp, 'mensajes').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    expect((await conectar(g)).conectada).toBe(true);
    expect(await mensajesDe(g)).toEqual([]);

    expect((await pedir('POST', '/mensajes/revisar', g.admin.token)).statusCode).toBe(200);
    expect(await mensajesDe(g)).toHaveLength(4);
  });

  it('uno que Meta no acepta no impide crear los demás', async () => {
    const g = await nuevoGimnasio();
    const crear = vi
      .spyOn(prueba.whatsapp, 'crearMensaje')
      .mockRejectedValueOnce(new ErrorProveedorWhatsapp('rechazado', 100));

    await conectar(g);

    expect(crear).toHaveBeenCalledTimes(4);
    expect(await mensajesDe(g)).toHaveLength(3);
  });

  it('revisar relee estado, categoría y motivo, y avisa si Meta no responde', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    prueba.whatsapp.cambiarMensaje(g.wabaId, PRUEBA, {
      estado: 'rechazado',
      motivo: 'INVALID_FORMAT',
      categoria: 'MARKETING',
    });

    const revisado = await pedir('POST', '/mensajes/revisar', g.admin.token);

    expect(revisado.json<EstadoWhatsapp>().mensajes.rechazados).toBe(1);
    expect((await mensajesDe(g)).find((m) => m.nombre === PRUEBA)).toMatchObject({
      estado: 'rechazado',
      motivo: 'INVALID_FORMAT',
      categoria: 'MARKETING',
    });
    vi.spyOn(prueba.whatsapp, 'mensajes').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );
    expect((await pedir('POST', '/mensajes/revisar', g.admin.token)).statusCode).toBe(502);
  });

  it('dos gimnasios con la misma cuenta de Meta los comparten y cada uno queda con su número', async () => {
    const primero = await nuevoGimnasio();
    await conectar(primero);
    const segundo = await nuevoGimnasio({ wabaId: primero.wabaId });
    const crear = vi.spyOn(prueba.whatsapp, 'crearMensaje');

    await conectar(segundo);

    expect(crear).not.toHaveBeenCalled();
    expect(await mensajesDe(segundo)).toHaveLength(4);
    expect((await filaDe(primero))?.phoneNumberId).toBe(primero.numero.id);
    expect((await filaDe(segundo))?.phoneNumberId).toBe(segundo.numero.id);
  });

  it('dos gimnasios de la misma cuenta que conectan a la vez quedan con los 4', async () => {
    const primero = await nuevoGimnasio();
    const segundo = await nuevoGimnasio({ wabaId: primero.wabaId });

    await Promise.all([conectar(primero), conectar(segundo)]);

    expect(await mensajesDe(primero)).toHaveLength(4);
    expect(await mensajesDe(segundo)).toHaveLength(4);
  });

  it('revisar tiene límite por gimnasio y exige estar conectado', async () => {
    const g = await nuevoGimnasio();
    expect((await pedir('POST', '/mensajes/revisar', g.admin.token)).statusCode).toBe(409);
    await conectar(g);
    const codigos: number[] = [];
    for (let vez = 0; vez < 12; vez += 1) {
      codigos.push((await pedir('POST', '/mensajes/revisar', g.admin.token)).statusCode);
    }
    expect(codigos.at(-1)).toBe(429);
  });
});

// ---------------------------------------------------------------------------
describe('la prueba', () => {
  it('exige la conexión, el mensaje aprobado y un celular', async () => {
    const g = await nuevoGimnasio();
    expect((await probar(g)).statusCode).toBe(409);
    await conectar(g);
    expect((await probar(g)).statusCode).toBe(409);
    await aprobar(g);
    for (const celular of ['+56 2 2123 4567', 'hola', '']) {
      expect((await probar(g, celular)).statusCode).toBe(400);
    }
    expect(enviosDe(g)).toEqual([]);
  });

  it('la sexta en una hora da 429, y es por gimnasio', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    await aprobar(g);
    const otro = await nuevoGimnasio();
    await conectar(otro);
    await aprobar(otro);

    for (let vez = 0; vez < 5; vez += 1) expect((await probar(g)).statusCode).toBe(200);

    expect((await probar(g)).statusCode).toBe(429);
    expect((await probar(otro)).statusCode).toBe(200);
    expect(enviosDe(g)).toHaveLength(5);
  });

  it('se permite con un problema y al entregarse lo limpia', async () => {
    const g = await listo();
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { problema: 'pago', problemaDesde: new Date() },
    });

    expect((await probar(g)).statusCode).toBe(200);
    expect((await estadoDe(g)).problema).toBe('pago');
    await entregar(g);

    expect(await filaDe(g)).toMatchObject({ problema: null, problemaDesde: null });
  });

  it('la entrega repetida de una prueba vieja no limpia el problema', async () => {
    const g = await listo();
    const antes = Math.floor(Date.now() / 1000) - 3600;
    expect((await probar(g)).statusCode).toBe(200);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { problema: 'pago', problemaDesde: new Date() },
    });

    await entregar(g, { momento: antes });

    expect((await filaDe(g))?.problema).toBe('pago');
    expect((await estadoDe(g)).prueba).toBe('enviada');
  });

  it('un aviso de entrega que llega antes de que termine el envío no se pierde', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    await aprobar(g);
    vi.spyOn(prueba.whatsapp, 'enviar').mockImplementationOnce(async () => {
      await entregar(g);
      return { ok: true, proveedorId: 'wamid.rapido' };
    });

    const respuesta = await probar(g);

    expect(respuesta.json<EstadoWhatsapp>().prueba).toBe('entregada');
  });

  it('si Meta la rechaza, no queda como enviada; con la cuenta mala, lo anota', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    await aprobar(g);
    const enviar = vi.spyOn(prueba.whatsapp, 'enviar');
    enviar.mockResolvedValueOnce(envioFallido('socio', 131026));

    expect((await probar(g)).statusCode).toBe(409);
    expect((await estadoDe(g)).prueba).toBe('falta');

    enviar.mockResolvedValueOnce(envioFallido('cuenta', 131042));
    expect((await probar(g)).statusCode).toBe(409);
    expect(await estadoDe(g)).toMatchObject({ prueba: 'falta', problema: 'pago' });

    enviar.mockResolvedValueOnce(envioFallido('dudoso', null));
    expect((await probar(g)).statusCode).toBe(502);
    expect((await estadoDe(g)).prueba).toBe('enviada');
  });
});

// ---------------------------------------------------------------------------
describe('encender', () => {
  it('exige la prueba entregada, los mensajes necesarios, sin problema y la función', async () => {
    const g = await nuevoGimnasio();
    const rechaza = async (texto: string) => {
      const respuesta = await encender(g);
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toContain(texto);
    };

    await rechaza('conecta');
    await conectar(g);
    await rechaza('aprobados');
    await aprobar(g);
    await rechaza('prueba');
    await probar(g);
    await rechaza('prueba');
    await entregar(g);
    await migrador.prisma.mensajeWhatsapp.updateMany({
      where: { gimnasioId: g.id, nombre: PRUEBA },
      data: { estado: 'pausado' },
    });
    await rechaza('aprobados');
    await aprobar(g);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { problema: 'pago' },
    });
    await rechaza('Meta no pudo cobrar');
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { problema: null },
    });

    await darFunciones(migrador.prisma, g.id, []);
    expect((await encender(g)).statusCode).toBe(403);
    await darFunciones(migrador.prisma, g.id, ['whatsapp_automatico']);
    expect((await encender(g)).statusCode).toBe(200);
  });

  it('uno que Meta pasó a promoción no impide encender', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    await aprobar(g);
    await probar(g);
    await entregar(g);
    await migrador.prisma.mensajeWhatsapp.updateMany({
      where: { gimnasioId: g.id, nombre: 'corexa_pendiente_v1' },
      data: { categoria: 'MARKETING' },
    });

    const encendida = await encender(g);
    expect(encendida.statusCode).toBe(200);
    expect(encendida.json<EstadoWhatsapp>().mensajes).toMatchObject({ aprobados: 2, promocion: 1 });
  });

  it('no manda nada atrasado', async () => {
    const g = await listo();
    const hoy = parsearFechaISO('2026-12-10') as FechaISO;
    const plan = await migrador.prisma.plan.create({
      data: { gimnasioId: g.id, nombre: 'Mensual', precio: 25_000, duracionDias: 30 },
    });
    const agregar = async (vence: number, correo: boolean) => {
      const socio = await crearSocio(migrador.prisma, g.id);
      await migrador.prisma.socio.update({
        where: { id: socio.id },
        data: {
          aceptaWhatsapp: true,
          aceptaWhatsappEn: new Date(),
          aceptaCorreo: correo,
          aceptaCorreoEn: correo ? new Date() : null,
          email: correo ? `socio-${randomUUID()}@example.com` : null,
        },
      });
      const vencimiento = sumarDias(hoy, vence);
      await migrador.prisma.membresia.create({
        data: {
          gimnasioId: g.id,
          socioId: socio.id,
          planId: plan.id,
          creadoPorId: g.admin.usuario.id,
          inicio: fechaADate(sumarDias(vencimiento, -30)),
          vencimiento: fechaADate(vencimiento),
        },
      });
    };
    await agregar(-1, false);
    await agregar(-1, true);
    await agregar(2, false);
    const envio = envioWhatsappDePrueba();
    const ejecutar = (hora: string) => {
      const ahora = new Date(`${hoy}T${hora}:00Z`);
      return ejecutarRecordatorios({
        prisma: app.prisma,
        enlaces: ENLACES_PRUEBA,
        canales: canalesFake(),
        whatsapp: envio,
        ahora,
        reloj: () => ahora,
        bloquear: () => app.intentarBloqueo('prueba:whatsapp-cuenta'),
      });
    };

    const enviados = () => envio.proveedor.enviados.filter((e) => e.phoneNumberId === g.numero.id);

    await ejecutar('13:00');
    const antes = await migrador.prisma.recordatorio.count({ where: { gimnasioId: g.id } });
    expect((await encender(g)).statusCode).toBe(200);
    await ejecutar('15:00');

    expect(antes).toBe(3);
    expect(enviados()).toEqual([]);
    // Lo que corresponde desde ahora sí sale por WhatsApp: primero queda el aviso previo
    // (omitido, sin correo) y en la pasada siguiente el refuerzo del día que vence.
    await agregar(0, false);
    await ejecutar('16:00');
    await ejecutar('17:00');
    expect(enviados()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe('reconectar', () => {
  it('el mismo número conserva el encendido y la prueba, y limpia solo el problema de la clave', async () => {
    const g = await listo();
    await encender(g);
    const problema = (valor: string) =>
      migrador.prisma.cuentaWhatsapp.update({
        where: { gimnasioId: g.id },
        data: { problema: valor },
      });

    await problema('clave');
    expect(await conectar(g)).toMatchObject({
      encendida: true,
      prueba: 'entregada',
      problema: null,
    });

    await problema('pago');
    expect(await conectar(g)).toMatchObject({ problema: 'pago' });
  });

  it('otro número de otra cuenta parte de cero y desuscribe la anterior', async () => {
    const g = await listo();
    await encender(g);
    const wabaId = idMeta();
    const numero = prueba.whatsapp.agregarNumero(wabaId, { id: idMeta() });

    const estado = await conectar(g, { wabaId, phoneNumberId: numero.id });

    expect(estado).toMatchObject({
      encendida: false,
      prueba: 'falta',
      problema: null,
      mensajes: { aprobados: 0, total: 2, rechazados: 0, promocion: 0 },
    });
    expect(prueba.whatsapp.suscritas.has(g.wabaId)).toBe(false);
    expect(prueba.whatsapp.suscritas.has(wabaId)).toBe(true);
  });

  it('a otra cuenta, si Meta no crea los mensajes, no arrastra los estados anteriores', async () => {
    const g = await listo();
    const wabaId = idMeta();
    const numero = prueba.whatsapp.agregarNumero(wabaId, { id: idMeta() });
    vi.spyOn(prueba.whatsapp, 'mensajes').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    const estado = await conectar(g, { wabaId, phoneNumberId: numero.id });

    expect(estado.mensajes.aprobados).toBe(0);
    expect((await mensajesDe(g)).every((m) => m.estado === 'pendiente' && m.metaId === null)).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------
describe('desconectar', () => {
  it('no desuscribe si otro gimnasio usa la misma cuenta, y sí cuando es el último', async () => {
    const primero = await nuevoGimnasio();
    await conectar(primero);
    const segundo = await nuevoGimnasio({ wabaId: primero.wabaId });
    await conectar(segundo);

    await desconectar(primero);
    expect(prueba.whatsapp.suscritas.has(primero.wabaId)).toBe(true);
    expect((await estadoDe(segundo)).conectada).toBe(true);

    await desconectar(segundo);
    expect(prueba.whatsapp.suscritas.has(primero.wabaId)).toBe(false);
  });

  it('borra la clave aunque Meta no responda, y sin la función en el plan', async () => {
    const g = await nuevoGimnasio();
    await conectar(g);
    await darFunciones(migrador.prisma, g.id, []);
    vi.spyOn(prueba.whatsapp, 'desuscribir').mockRejectedValueOnce(
      new ErrorProveedorWhatsapp('dudoso', null),
    );

    expect((await desconectar(g)).statusCode).toBe(204);

    expect((await filaDe(g))?.tokenCifrado).toBeNull();
  });

  it('conserva el PIN cifrado: sin él Meta no deja volver a registrar el mismo número', async () => {
    const g = await nuevoGimnasio();
    const registrar = vi.spyOn(prueba.whatsapp, 'registrarNumero');
    await conectar(g);
    await desconectar(g);
    await conectar(g);

    expect(registrar).toHaveBeenCalledTimes(2);
    expect(registrar.mock.calls[0]?.[2]).toBe(registrar.mock.calls[1]?.[2]);
  });
});

// ---------------------------------------------------------------------------
describe('quién puede', () => {
  const rutas = (token: string) =>
    Promise.all([
      pedir('GET', '/estado', token),
      pedir('POST', '/conexion', token),
      pedir('POST', '/conexion/vuelta', token, {
        state: 'x',
        code: 'y',
        wabaId: '1',
        phoneNumberId: '2',
      }),
      pedir('POST', '/mensajes/revisar', token),
      pedir('POST', '/prueba', token, { celular: CELULAR }),
      pedir('PUT', '/encendida', token, { encendida: false }),
      pedir('DELETE', '/conexion', token),
    ]);

  it('staff, entrenador y soporte reciben 403', async () => {
    const g = await nuevoGimnasio();
    const staff = await conSesion(g.id, 'staff');
    const entrenador = await conSesion(g.id, 'entrenador');
    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${g.id}`,
      headers: conToken(tokenSuperadmin),
    });
    const soporte = entrada.json<{ accessToken: string }>().accessToken;

    for (const token of [staff.token, entrenador.token, soporte]) {
      for (const respuesta of await rutas(token)) expect(respuesta.statusCode).toBe(403);
    }
    expect(mensajeDe(await pedir('POST', '/conexion', soporte))).toContain('WhatsApp');
  });

  it('sin la función en el plan: estado y apagar sí; conectar, probar y encender no', async () => {
    const g = await nuevoGimnasio({ funciones: [] });

    // `disponible` habla de la instalación, no del plan.
    expect(await estadoDe(g)).toMatchObject({ incluida: false, disponible: true });
    const [, conexion, vuelta, revisar, sinPrueba] = await rutas(g.admin.token);
    for (const respuesta of [conexion, vuelta, revisar, sinPrueba, await encender(g)]) {
      expect(respuesta.statusCode).toBe(403);
    }
    expect((await encender(g, false)).statusCode).toBe(200);
    expect((await desconectar(g)).statusCode).toBe(204);
  });

  it('con WhatsApp apagado en la instalación no está disponible, con o sin plan', async () => {
    const con = await nuevoGimnasio();
    const sin = await nuevoGimnasio({ funciones: [] });
    const apagada = await crearAppDePrueba(undefined, { WHATSAPP_MODO: 'apagado' });
    try {
      for (const [g, incluida] of [
        [con, true],
        [sin, false],
      ] as const) {
        const respuesta = await apagada.app.inject({
          method: 'GET',
          url: '/v1/whatsapp/estado',
          remoteAddress: ipNueva(),
          headers: conToken(g.admin.token),
        });
        expect(respuesta.json()).toMatchObject({ incluida, disponible: false });
      }
    } finally {
      await apagada.cerrar();
    }
  });

  it('cada gimnasio ve solo lo suyo', async () => {
    const a = await nuevoGimnasio();
    await conectar(a);
    const b = await nuevoGimnasio();

    expect(await estadoDe(b)).toMatchObject({ conectada: false, numero: null });
    await desconectar(b);
    await encender(b, false);
    expect((await estadoDe(a)).conectada).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('lo del mes', () => {
  it('cuenta entregados y los que no llegaron, también los que pasaron a correo', async () => {
    const g = await nuevoGimnasio();
    const socio = await crearSocio(migrador.prisma, g.id);
    const plan = await migrador.prisma.plan.create({
      data: { gimnasioId: g.id, nombre: 'Mensual', precio: 25_000, duracionDias: 30 },
    });
    const membresia = await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: socio.id,
        planId: plan.id,
        creadoPorId: g.admin.usuario.id,
        inicio: new Date(),
        vencimiento: new Date(),
      },
    });
    let ciclo = 0;
    const fila = (datos: {
      enviadoEn: Date;
      entregadoEn?: Date;
      falloEntrega?: string;
      canal?: 'whatsapp' | 'correo';
    }) =>
      migrador.prisma.recordatorio.create({
        data: {
          gimnasioId: g.id,
          membresiaId: membresia.id,
          tipo: 'preventivo',
          numero: 1,
          canal: datos.canal ?? 'whatsapp',
          estado: 'enviado',
          fechaObjetivo: new Date(),
          // Un ciclo por fila: el número de aviso no se repite.
          cicloVencimiento: new Date(Date.UTC(2026, 0, (ciclo += 1))),
          claveIdempotencia: randomUUID(),
          enviadoEn: datos.enviadoEn,
          entregadoEn: datos.entregadoEn ?? null,
          falloEntrega: datos.falloEntrega ?? null,
        },
      });
    const ahora = new Date();
    const hace40 = new Date(ahora.getTime() - 40 * 24 * 3_600_000);
    await fila({ enviadoEn: ahora, entregadoEn: ahora });
    await fila({ enviadoEn: ahora, falloEntrega: 'socio', canal: 'correo' });
    await fila({ enviadoEn: hace40, entregadoEn: hace40 });
    await fila({ enviadoEn: hace40, falloEntrega: 'socio' });

    expect((await estadoDe(g)).mes).toEqual({ entregados: 1, noLlegaron: 1 });
  });
});
