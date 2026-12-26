import { describe, expect, it, vi } from 'vitest';
import { MENSAJES_WHATSAPP, mensajeWhatsapp, type MensajeWhatsapp } from '@corexa/shared';
import { cargarConfig } from '../../src/config/env.js';
import { opcionesLogger } from '../../src/lib/logger.js';
import { ErrorProveedorWhatsapp } from '../../src/modules/whatsapp/errores.js';
import { crearProveedorWhatsapp } from '../../src/modules/whatsapp/fabrica.js';
import { MetaWhatsapp } from '../../src/modules/whatsapp/meta.js';
import type { DatosEnvio } from '../../src/modules/whatsapp/proveedor.js';
import { ProveedorWhatsappSimulado } from '../../src/modules/whatsapp/simulado.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../apoyo/config.js';

// Ningún test sale a internet: Meta recibe un fetch falso.

const APP_ID = '100000000000001';
const SECRETO = 'secreto-de-la-app-de-prueba';
const CODIGO = 'codigo-de-un-solo-uso-de-prueba';
const TOKEN = 'token-secreto-de-prueba';
const WABA = '200000000000002';
const NUMERO = '300000000000003';
const TELEFONO = '+56900000000';
const BASE = 'https://graph.facebook.com/v23.0';

function respuesta(estado: number, cuerpo: unknown): Response {
  return new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), {
    status: estado,
  });
}

/** Contesta cada llamada con la siguiente respuesta de la lista (la última se repite). */
function responde(...respuestas: [estado: number, cuerpo: unknown][]) {
  let turno = 0;
  return vi.fn<typeof fetch>(() => {
    const [estado, cuerpo] = respuestas[Math.min(turno++, respuestas.length - 1)] ?? [500, null];
    return Promise.resolve(respuesta(estado, cuerpo));
  });
}

/** Un fetch que nunca contesta: solo termina cuando se cancela. */
const sinRespuesta: typeof fetch = (_url, opciones) =>
  new Promise<Response>((_resolver, rechazar) => {
    opciones?.signal?.addEventListener('abort', () => {
      rechazar(new Error('cancelado'));
    });
  });

const sinRed: typeof fetch = (url) =>
  Promise.reject(new TypeError(`fetch failed ${url as string} ${TOKEN} ${TELEFONO}`));

function meta(falso: typeof fetch, esperaMs?: number) {
  return new MetaWhatsapp({
    appId: APP_ID,
    appSecret: SECRETO,
    version: 'v23.0',
    appUrl: 'https://app.example.com',
    fetch: falso,
    esperaMs,
  });
}

function llamada(falso: ReturnType<typeof responde>, indice = 0) {
  const [url, opciones] = falso.mock.calls[indice] ?? [];
  const cuerpo = opciones?.body;
  return {
    url: url as string,
    metodo: opciones?.method,
    cabeceras: new Headers(opciones?.headers),
    cuerpo: typeof cuerpo === 'string' ? (JSON.parse(cuerpo) as unknown) : undefined,
    senal: opciones?.signal,
  };
}

function definicion(nombre: string): MensajeWhatsapp {
  const mensaje = mensajeWhatsapp(nombre);
  if (!mensaje) throw new Error(`No existe ${nombre}`);
  return mensaje;
}

const envio: DatosEnvio = {
  destino: TELEFONO,
  mensaje: 'corexa_vencido_v1',
  variables: ['Camila', 'Gimnasio Ejemplo', '05-12-2026'],
  referencia: 'recordatorio-1',
};

const cuerpoDelEnvio = {
  type: 'body',
  parameters: [
    { type: 'text', text: 'Camila' },
    { type: 'text', text: 'Gimnasio Ejemplo' },
    { type: 'text', text: '05-12-2026' },
  ],
};

describe('MetaWhatsapp: conectar', () => {
  it('canjea el código por la clave del gimnasio', async () => {
    const falso = responde([200, { access_token: TOKEN, token_type: 'bearer' }]);
    expect(await meta(falso).canjearCodigo(CODIGO)).toBe(TOKEN);
    const { url, metodo, cabeceras } = llamada(falso);
    const destino = new URL(url);
    expect(`${destino.origin}${destino.pathname}`).toBe(`${BASE}/oauth/access_token`);
    expect(Object.fromEntries(destino.searchParams)).toEqual({
      client_id: APP_ID,
      client_secret: SECRETO,
      code: CODIGO,
    });
    expect(metodo).toBe('GET');
    expect(cabeceras.has('authorization')).toBe(false);
  });

  it.each([
    ['rechazo', responde([400, { error: { code: 100, message: `${SECRETO} ${CODIGO}` } }])],
    ['sin clave en la respuesta', responde([200, {}])],
    ['sin red', sinRed],
  ])('el error del canje (%s) no lleva el secreto ni el código', async (_caso, falso) => {
    const error: unknown = await meta(falso)
      .canjearCodigo(CODIGO)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorProveedorWhatsapp);
    const texto = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`;
    expect(texto).not.toContain(SECRETO);
    expect(texto).not.toContain(CODIGO);
    expect((error as Error).cause).toBeUndefined();
  });

  it('lista los números de todas las páginas sin pedir el detalle de cada uno', async () => {
    const falso = responde(
      [
        200,
        {
          data: [{ id: NUMERO, display_phone_number: '+56 9 0000 0000', verified_name: 'Gim' }],
          paging: { cursors: { after: 'pagina-2' }, next: 'https://otro.example.com/x' },
        },
      ],
      [200, { data: [{ id: '400000000000004', display_phone_number: '+56 9 0000 0001' }] }],
    );
    expect(await meta(falso).numerosDeLaCuenta(TOKEN, WABA)).toEqual([
      { id: NUMERO, numeroVisible: '+56 9 0000 0000', nombreVerificado: 'Gim' },
      { id: '400000000000004', numeroVisible: '+56 9 0000 0001', nombreVerificado: '' },
    ]);
    expect(falso).toHaveBeenCalledTimes(2);
    expect([0, 1].map((i) => llamada(falso, i).url)).toEqual([
      `${BASE}/${WABA}/phone_numbers`,
      `${BASE}/${WABA}/phone_numbers?after=pagina-2`,
    ]);
    expect(llamada(falso).metodo).toBe('GET');
    expect(llamada(falso).cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it.each([true, false])('dice si un número está en la app del celular: %s', async (enApp) => {
    const falso = responde([200, { is_on_biz_app: enApp, platform_type: 'CLOUD_API' }]);
    expect(await meta(falso).estaEnAppDelCelular(TOKEN, NUMERO)).toBe(enApp);
    expect(llamada(falso).url).toBe(`${BASE}/${NUMERO}?fields=is_on_biz_app%2Cplatform_type`);
    expect(llamada(falso).cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('si no se sabe si el número está en la app, no lo da por libre', async () => {
    const falso = responde([200, { id: NUMERO }]);
    await expect(meta(falso).estaEnAppDelCelular(TOKEN, NUMERO)).rejects.toMatchObject({
      tipo: 'dudoso',
    });
  });

  it.each([
    [
      'registrarNumero',
      (p: MetaWhatsapp) => p.registrarNumero(TOKEN, NUMERO, '000000'),
      'POST',
      `${BASE}/${NUMERO}/register`,
      { messaging_product: 'whatsapp', pin: '000000' },
    ],
    [
      'suscribir',
      (p: MetaWhatsapp) => p.suscribir(TOKEN, WABA),
      'POST',
      `${BASE}/${WABA}/subscribed_apps`,
      undefined,
    ],
    [
      'desuscribir',
      (p: MetaWhatsapp) => p.desuscribir(TOKEN, WABA),
      'DELETE',
      `${BASE}/${WABA}/subscribed_apps`,
      undefined,
    ],
  ])('%s llama a Meta como dice su documentación', async (_n, accion, metodo, url, cuerpo) => {
    const falso = responde([200, { success: true }]);
    await accion(meta(falso));
    const enviada = llamada(falso);
    expect(enviada).toMatchObject({ url, metodo });
    expect(enviada.cuerpo).toEqual(cuerpo);
    expect(enviada.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(enviada.senal).toBeInstanceOf(AbortSignal);

    await expect(accion(meta(responde([200, {}])))).rejects.toMatchObject({ tipo: 'dudoso' });
    await expect(
      accion(meta(responde([401, { error: { code: 190, message: TOKEN } }]))),
    ).rejects.toMatchObject({ tipo: 'cuenta', codigo: 190 });
  });

  it('un identificador que no es numérico no llega a la URL', async () => {
    const falso = responde([200, { success: true }]);
    await expect(meta(falso).suscribir(TOKEN, '../me')).rejects.toMatchObject({
      tipo: 'rechazado',
    });
    expect(falso).not.toHaveBeenCalled();
  });
});

describe('MetaWhatsapp: mensajes', () => {
  it('lista los de español con su estado y categoría, página por página', async () => {
    const fila = (name: string, status: string, extra: Record<string, unknown> = {}) => ({
      id: `id-${name}`,
      name,
      status,
      category: 'UTILITY',
      language: 'es',
      ...extra,
    });
    const falso = responde(
      [
        200,
        {
          data: [
            fila('a', 'APPROVED', { rejected_reason: 'NONE' }),
            fila('b', 'PENDING'),
            fila('c', 'REJECTED', { rejected_reason: 'INVALID_FORMAT' }),
            fila('d', 'PAUSED', { category: 'MARKETING' }),
          ],
          paging: { cursors: { after: 'mas' }, next: 'https://otro.example.com/x' },
        },
      ],
      [
        200,
        {
          data: [
            fila('e', 'DISABLED'),
            fila('f', 'ESTADO_NUEVO'),
            fila('g', 'APPROVED', { language: 'en_US' }),
          ],
          paging: { cursors: { after: 'fin' } },
        },
      ],
    );
    const lista = await meta(falso).mensajes(TOKEN, WABA);
    expect(lista.map((m) => [m.nombre, m.estado, m.categoria, m.motivo])).toEqual([
      ['a', 'aprobado', 'UTILITY', null],
      ['b', 'pendiente', 'UTILITY', null],
      ['c', 'rechazado', 'UTILITY', 'INVALID_FORMAT'],
      ['d', 'pausado', 'MARKETING', null],
      ['e', 'deshabilitado', 'UTILITY', null],
      ['f', 'pendiente', 'UTILITY', null],
    ]);
    expect(lista[0]?.metaId).toBe('id-a');
    const campos = 'fields=id%2Cname%2Clanguage%2Cstatus%2Ccategory%2Crejected_reason&limit=100';
    expect(llamada(falso, 0).url).toBe(`${BASE}/${WABA}/message_templates?${campos}`);
    expect(llamada(falso, 1).url).toBe(`${BASE}/${WABA}/message_templates?${campos}&after=mas`);
    expect(falso).toHaveBeenCalledTimes(2);
  });

  it('crea un mensaje con pie, ejemplos y botón de pago', async () => {
    const falso = responde([200, { id: '500', status: 'PENDING', category: 'UTILITY' }]);
    const mensaje = definicion('corexa_vencido_pago_v1');
    expect(await meta(falso).crearMensaje(TOKEN, WABA, mensaje)).toEqual({
      metaId: '500',
      nombre: mensaje.nombre,
      estado: 'pendiente',
      categoria: 'UTILITY',
      motivo: null,
    });
    const enviada = llamada(falso);
    expect(enviada).toMatchObject({ url: `${BASE}/${WABA}/message_templates`, metodo: 'POST' });
    expect(enviada.cuerpo).toEqual({
      name: 'corexa_vencido_pago_v1',
      language: 'es',
      category: 'UTILITY',
      components: [
        { type: 'BODY', text: mensaje.cuerpo, example: { body_text: [mensaje.ejemplo] } },
        { type: 'FOOTER', text: mensaje.pie },
        {
          type: 'BUTTONS',
          buttons: [
            {
              type: 'URL',
              text: 'Pagar',
              url: 'https://app.example.com/pagar/{{1}}',
              example: [mensaje.boton?.ejemplo],
            },
          ],
        },
      ],
    });
  });

  it('el mensaje sin pago no lleva botones', async () => {
    const falso = responde([200, { id: '501', status: 'APPROVED', category: 'UTILITY' }]);
    await meta(falso).crearMensaje(TOKEN, WABA, definicion('corexa_pago_recibido_v1'));
    const { components } = llamada(falso).cuerpo as { components: { type: string }[] };
    expect(components.map((c) => c.type)).toEqual(['BODY', 'FOOTER']);
    expect(MENSAJES_WHATSAPP).toHaveLength(7);
  });

  it('una creación sin identificador es dudosa', async () => {
    await expect(
      meta(responde([200, {}])).crearMensaje(TOKEN, WABA, definicion('corexa_vencido_v1')),
    ).rejects.toMatchObject({ tipo: 'dudoso' });
  });
});

describe('MetaWhatsapp: enviar', () => {
  const aceptado = { messages: [{ id: 'wamid.abc' }] };

  it('envía el mensaje con sus variables y la referencia', async () => {
    const falso = responde([200, aceptado]);
    expect(await meta(falso).enviar(TOKEN, NUMERO, envio)).toEqual({
      ok: true,
      proveedorId: 'wamid.abc',
    });
    const enviada = llamada(falso);
    expect(enviada).toMatchObject({ url: `${BASE}/${NUMERO}/messages`, metodo: 'POST' });
    expect(enviada.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(enviada.cuerpo).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '56900000000',
      type: 'template',
      biz_opaque_callback_data: 'recordatorio-1',
      template: {
        name: 'corexa_vencido_v1',
        language: { code: 'es' },
        components: [cuerpoDelEnvio],
      },
    });
  });

  it('con botón agrega el código de pago', async () => {
    const falso = responde([200, aceptado]);
    await meta(falso).enviar(TOKEN, NUMERO, {
      ...envio,
      mensaje: 'corexa_vencido_pago_v1',
      codigoPago: 'codigo-pago',
    });
    expect(llamada(falso).cuerpo).toMatchObject({
      template: {
        name: 'corexa_vencido_pago_v1',
        components: [
          cuerpoDelEnvio,
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: 'codigo-pago' }],
          },
        ],
      },
    });
  });

  it.each([
    ['faltan variables', { variables: ['Camila'] }],
    ['una variable vacía', { variables: ['Camila', '', '05-12-2026'] }],
    ['falta el código de pago', { mensaje: 'corexa_vencido_pago_v1' }],
    ['el mensaje no existe', { mensaje: 'otro' }],
  ])('si %s no llama a Meta', async (_caso, cambios) => {
    const falso = responde([200, aceptado]);
    expect(await meta(falso).enviar(TOKEN, NUMERO, { ...envio, ...cambios })).toMatchObject({
      ok: false,
      tipo: 'rechazado',
      codigo: null,
    });
    expect(falso).not.toHaveBeenCalled();
  });

  it.each([
    [400, 131026, 'socio'],
    [400, 130429, 'ritmo'],
    [429, undefined, 'ritmo'],
    [401, 190, 'cuenta'],
    [500, 131042, 'cuenta'],
    [200, 132015, 'mensaje'],
    [500, undefined, 'dudoso'],
    [503, 2, 'dudoso'],
    [200, undefined, 'dudoso'],
    [400, 100, 'rechazado'],
  ])('un %i con código %s es %s, sin datos de Meta', async (estado, codigo, tipo) => {
    const falso = responde([
      estado,
      { error: { code: codigo, message: `detalle con ${TOKEN} y ${TELEFONO}` } },
    ]);
    const resultado = await meta(falso).enviar(TOKEN, NUMERO, envio);
    expect(resultado).toEqual({
      ok: false,
      tipo,
      codigo: codigo ?? null,
      error: new ErrorProveedorWhatsapp(tipo as 'socio', codigo ?? null).message,
    });
    expect(JSON.stringify(resultado)).not.toContain(TOKEN);
    expect(JSON.stringify(resultado)).not.toContain('5690000');
  });

  it.each([
    ['sin red', sinRed],
    ['sin respuesta a tiempo', sinRespuesta],
    ['una respuesta que no es JSON', responde([502, `<html>${TOKEN}</html>`])],
    ['aceptado sin identificador', responde([200, { messages: [] }])],
  ])('%s es dudoso', async (_caso, falso) => {
    expect(await meta(falso, 20).enviar(TOKEN, NUMERO, envio)).toEqual({
      ok: false,
      tipo: 'dudoso',
      codigo: null,
      error: 'WhatsApp no dio una respuesta clara',
    });
  });
});

describe('ProveedorWhatsappSimulado', () => {
  it('conecta una cuenta inventada, siempre igual y sin red', async () => {
    const simulado = new ProveedorWhatsappSimulado();
    const token = await simulado.canjearCodigo();
    const [numero] = await simulado.numerosDeLaCuenta(token, WABA);
    expect(await simulado.estaEnAppDelCelular(token, numero?.id ?? '')).toBe(false);
    expect(numero?.id).toMatch(/^\d+$/);
    expect(await simulado.numerosDeLaCuenta(token, WABA)).toEqual([numero]);

    await simulado.suscribir(token, WABA);
    await simulado.registrarNumero(token, numero?.id ?? '', '000000');
    expect(simulado.suscritas.has(WABA)).toBe(true);
    expect(simulado.registrados.get(numero?.id ?? '')).toBe('000000');
    await simulado.desuscribir(token, WABA);
    expect(simulado.suscritas.has(WABA)).toBe(false);
  });

  it('permite definir los números de una cuenta', async () => {
    const simulado = new ProveedorWhatsappSimulado();
    const numero = simulado.agregarNumero(WABA, { enAppDelCelular: true });
    const { enAppDelCelular, ...datos } = numero;
    expect(enAppDelCelular).toBe(true);
    expect(await simulado.numerosDeLaCuenta(TOKEN, WABA)).toEqual([datos]);
    expect(await simulado.estaEnAppDelCelular(TOKEN, numero.id)).toBe(true);
  });

  it('crea mensajes pendientes, no los repite y permite cambiar su estado y categoría', async () => {
    const simulado = new ProveedorWhatsappSimulado();
    const mensaje = definicion('corexa_vencido_v1');
    const creado = await simulado.crearMensaje(TOKEN, WABA, mensaje);
    expect(creado).toMatchObject({ estado: 'pendiente', categoria: 'UTILITY' });
    await expect(simulado.crearMensaje(TOKEN, WABA, mensaje)).rejects.toMatchObject({
      tipo: 'rechazado',
    });
    simulado.cambiarMensaje(WABA, mensaje.nombre, { estado: 'aprobado', categoria: 'MARKETING' });
    expect(await simulado.mensajes(TOKEN, WABA)).toEqual([
      { ...creado, estado: 'aprobado', categoria: 'MARKETING' },
    ]);
  });

  it('guarda los últimos 100 envíos, sin repetir los ids', async () => {
    const simulado = new ProveedorWhatsappSimulado();
    const ids = new Set<string>();
    for (let i = 1; i <= 105; i += 1) {
      const resultado = await simulado.enviar(TOKEN, NUMERO, { ...envio, referencia: `r-${i}` });
      if (resultado.ok) ids.add(resultado.proveedorId);
    }
    expect(ids.size).toBe(105);
    expect(simulado.enviados).toHaveLength(100);
    expect(simulado.enviados[0]).toMatchObject({
      token: TOKEN,
      phoneNumberId: NUMERO,
      referencia: 'r-6',
    });
  });

  it.each([
    [{ codigo: 131042 }, 'cuenta', 131042],
    [{ estado: 429 }, 'ritmo', null],
    [{ estado: 500 }, 'dudoso', null],
    ['sin_respuesta' as const, 'dudoso', null],
  ])('fuerza solo el próximo resultado: %j', async (falla, tipo, codigo) => {
    const simulado = new ProveedorWhatsappSimulado();
    simulado.fallarProximo(falla);
    expect(await simulado.enviar(TOKEN, NUMERO, envio)).toMatchObject({ ok: false, tipo, codigo });
    expect(simulado.enviados).toEqual([]);
    expect(await simulado.enviar(TOKEN, NUMERO, envio)).toMatchObject({ ok: true });

    simulado.fallarProximo(falla);
    await expect(simulado.suscribir(TOKEN, WABA)).rejects.toMatchObject({ tipo, codigo });
  });

  it('valida el envío como el real', async () => {
    const simulado = new ProveedorWhatsappSimulado();
    expect(await simulado.enviar(TOKEN, NUMERO, { ...envio, variables: [] })).toMatchObject({
      ok: false,
      tipo: 'rechazado',
    });
  });
});

describe('crearProveedorWhatsapp y configuración', () => {
  const REAL = {
    WHATSAPP_MODO: 'real',
    WHATSAPP_API_VERSION: 'v23.0',
    META_APP_ID: APP_ID,
    META_APP_SECRET: SECRETO,
    WHATSAPP_AVISOS_CLAVE: 'clave-de-avisos-de-prueba',
    WHATSAPP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
  };
  const PRODUCCION = { ...CONFIG_MINIMA, NODE_ENV: 'production' };

  it('simulado fuera de producción, ninguno si está apagado y Meta en real', () => {
    expect(crearProveedorWhatsapp(cargarConfig(CONFIG_MINIMA))).toBeInstanceOf(
      ProveedorWhatsappSimulado,
    );
    expect(crearProveedorWhatsapp(cargarConfig(PRODUCCION))).toBeNull();
    expect(crearProveedorWhatsapp(cargarConfig({ ...PRODUCCION, ...REAL }))).toBeInstanceOf(
      MetaWhatsapp,
    );
  });

  it('en producción no se simula WhatsApp', () => {
    expect(() => cargarConfig({ ...PRODUCCION, WHATSAPP_MODO: 'fake' })).toThrow(/WHATSAPP_MODO/);
  });

  it.each(Object.keys(REAL).filter((variable) => variable !== 'WHATSAPP_MODO'))(
    'WHATSAPP_MODO=real sin %s no arranca',
    (variable) => {
      expect(() => cargarConfig({ ...PRODUCCION, ...REAL, [variable]: '' })).toThrow(
        new RegExp(variable),
      );
    },
  );

  it.each([
    ['META_APP_ID', 'no-numérico'],
    ['WHATSAPP_CLAVE_CIFRADO', 'clave-corta'],
  ])('rechaza %s inválida sin repetir el valor', (variable, valor) => {
    let mensaje = '';
    try {
      cargarConfig({ ...CONFIG_MINIMA, [variable]: valor });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).toContain(variable);
    expect(mensaje).not.toContain(valor);
  });

  it('oculta las variables nuevas en el registro', () => {
    const variables = [
      'META_APP_ID',
      'META_APP_SECRET',
      'WHATSAPP_AVISOS_CLAVE',
      'WHATSAPP_CLAVE_CIFRADO',
    ];
    expect(opcionesLogger(cargarConfig(CONFIG_MINIMA))).toMatchObject({
      redact: {
        paths: expect.arrayContaining(
          variables.flatMap((variable) => [variable, `*.${variable}`]),
        ) as unknown,
      },
    });
  });
});
