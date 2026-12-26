import { describe, expect, it, vi } from 'vitest';
import { cargarConfig } from '../../src/config/env.js';
import { opcionesLogger } from '../../src/lib/logger.js';
import type { MensajeSaliente, ResultadoEnvio } from '../../src/modules/mensajeria/canal.js';
import { crearCanales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';
import { ResendCorreo } from '../../src/modules/mensajeria/resend.js';
import { WhatsAppCloudApi } from '../../src/modules/mensajeria/whatsapp.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../apoyo/config.js';

// Ningún test sale a internet: los canales reales reciben un fetch falso.

const CLAVE = 're_clave_secreta_de_prueba';
const TOKEN = 'token-secreto-de-prueba';
/** Pie que llevan todos los correos. */
const PIE = '\n\n—\nCorexa Gym, un producto de DevQuad · https://devquad.cl';

const correo: MensajeSaliente = {
  destino: 'camila@example.com',
  plantilla: 'plan_vencido',
  variables: ['Camila', 'Gimnasio Cosmos', '05-12-2026'],
  claveIdempotencia: 'm1:vencido:2026-12-05:1',
};
const whatsapp: MensajeSaliente = { ...correo, destino: '+56912345678' };

function responde(estado: number, cuerpo: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), {
        status: estado,
      }),
    ),
  );
}

/** Un fetch que nunca contesta: solo termina cuando se cancela. */
const sinRespuesta: typeof fetch = (_url, opciones) =>
  new Promise<Response>((_resolver, rechazar) => {
    opciones?.signal?.addEventListener('abort', () => {
      rechazar(new Error('cancelado'));
    });
  });

const correoConImagen = {
  destino: 'camila@example.com',
  asunto: 'Tu código',
  texto: 'Hola',
  html: '<img src="cid:codigo-qr">',
  adjuntos: [
    { nombre: 'qr.png', tipo: 'image/png', contenidoBase64: 'aG9sYQ==', idContenido: 'codigo-qr' },
  ],
  claveIdempotencia: 'qr:1',
};

describe('ResendCorreo con imagen incrustada', () => {
  it('envía el HTML y el adjunto con los campos de la API de Resend', async () => {
    const falso = responde(200, { id: 'correo-1' });
    await new ResendCorreo({
      apiKey: CLAVE,
      remitente: 'a@example.com',
      fetch: falso,
    }).enviarCorreo(correoConImagen);
    const cuerpo = JSON.parse(falso.mock.calls[0]?.[1]?.body as string) as Record<string, unknown>;
    expect(cuerpo).toMatchObject({
      // El pie ya viene en el diseño: el HTML sale tal como llega.
      html: '<img src="cid:codigo-qr">',
      attachments: [
        {
          filename: 'qr.png',
          content: 'aG9sYQ==',
          content_type: 'image/png',
          content_id: 'codigo-qr',
        },
      ],
    });
  });
});

const sinRed: typeof fetch = () =>
  Promise.reject(new TypeError(`fetch failed ${CLAVE} ${TOKEN} camila@example.com`));

function peticion(falso: ReturnType<typeof responde>) {
  expect(falso).toHaveBeenCalledTimes(1);
  const [url, opciones] = falso.mock.calls[0] ?? [];
  return {
    url,
    metodo: opciones?.method,
    cabeceras: new Headers(opciones?.headers),
    cuerpo: JSON.parse(opciones?.body as string) as unknown,
    senal: opciones?.signal,
  };
}

function resend(buscar: typeof fetch, esperaMs?: number) {
  return new ResendCorreo({
    apiKey: CLAVE,
    remitente: 'Corexa Gym <avisos@example.com>',
    fetch: buscar,
    esperaMs,
  });
}

function cloudApi(buscar: typeof fetch, esperaMs?: number) {
  return new WhatsAppCloudApi({
    token: TOKEN,
    phoneNumberId: '123456789012345',
    version: 'v23.0',
    fetch: buscar,
    esperaMs,
  });
}

describe('CanalFake', () => {
  it('registra los envíos en memoria con un id distinto cada vez', async () => {
    const canal = new CanalFake('correo');
    expect(await canal.enviar(correo)).toEqual({ ok: true, proveedorId: 'fake-correo-1' });
    expect(await canal.enviar(correo)).toEqual({ ok: true, proveedorId: 'fake-correo-2' });
    expect(canal.canal).toBe('correo');
    expect(canal.enviados).toEqual([correo, correo]);
  });

  it('permite programar fallos, que se consumen en orden y no quedan como enviados', async () => {
    const canal = new CanalFake('whatsapp');
    canal.programarFallo({ error: 'caído', reintentable: true }, 2);
    canal.programarFallo({ error: 'número inválido', reintentable: false });
    expect(await canal.enviar(whatsapp)).toEqual({ ok: false, error: 'caído', reintentable: true });
    expect(await canal.enviar(whatsapp)).toMatchObject({ error: 'caído' });
    expect(await canal.enviar(whatsapp)).toEqual({
      ok: false,
      error: 'número inválido',
      reintentable: false,
    });
    expect(canal.enviados).toEqual([]);
    expect(await canal.enviar(whatsapp)).toMatchObject({ ok: true });
  });

  it('guarda solo los últimos 100 de cada tipo, sin repetir los ids', async () => {
    const canal = new CanalFake('correo');
    const ids = new Set<string>();
    const anotar = (resultado: ResultadoEnvio) => {
      if (resultado.ok) ids.add(resultado.proveedorId);
    };
    for (let i = 1; i <= 105; i += 1) {
      anotar(await canal.enviar({ ...correo, claveIdempotencia: `aviso:${i}` }));
      anotar(
        await canal.enviarCorreo({
          destino: 'socio@example.com',
          asunto: 'Asunto',
          texto: `enlace ${i}`,
          claveIdempotencia: `recuperacion:${i}`,
        }),
      );
    }
    expect(canal.enviados).toHaveLength(100);
    expect(canal.correos).toHaveLength(100);
    expect(canal.enviados[0]?.claveIdempotencia).toBe('aviso:6');
    expect(canal.correos[0]?.texto).toBe('enlace 6');
    expect(canal.correos.at(-1)?.texto).toBe('enlace 105');
    expect(ids.size).toBe(210);
  });
});

describe('ResendCorreo', () => {
  it('envía por la API HTTP con la clave de idempotencia', async () => {
    const falso = responde(200, { id: 'id-resend' });
    expect(await resend(falso).enviar(correo)).toEqual({ ok: true, proveedorId: 'id-resend' });
    const enviada = peticion(falso);
    expect(enviada.url).toBe('https://api.resend.com/emails');
    expect(enviada.metodo).toBe('POST');
    expect(enviada.cabeceras.get('authorization')).toBe(`Bearer ${CLAVE}`);
    expect(enviada.cabeceras.get('idempotency-key')).toBe(correo.claveIdempotencia);
    expect(enviada.cabeceras.get('content-type')).toBe('application/json');
    expect(enviada.senal).toBeInstanceOf(AbortSignal);
    expect(enviada.cuerpo).toEqual({
      from: 'Corexa Gym <avisos@example.com>',
      to: ['camila@example.com'],
      subject: 'Tu plan venció',
      text: `Hola Camila, tu plan en Gimnasio Cosmos venció el 05-12-2026. Renuévalo para seguir entrenando sin problemas.${PIE}`,
      html: expect.stringContaining('>diciembre<') as string,
    });
  });

  it.each([
    [400, 'validation_error', false, false],
    [401, 'missing_api_key', false, false],
    [403, 'validation_error', false, false],
    [409, 'invalid_idempotent_request', false, false],
    [409, 'concurrent_idempotent_requests', true, true],
    [422, 'invalid_from_address', false, false],
    [429, 'rate_limit_exceeded', true, false],
    [500, 'application_error', true, true],
  ])('un %i (%s): reintentable=%s, incierto=%s', async (estado, nombre, reintentable, incierto) => {
    const falso = responde(estado, {
      name: nombre,
      message: `detalle con ${CLAVE} y camila@example.com`,
    });
    expect(await resend(falso).enviar(correo)).toEqual({
      ok: false,
      error: `Resend respondió ${estado} (${nombre})`,
      reintentable,
      ...(incierto ? { incierto } : {}),
    });
  });

  it('no copia al error un cuerpo que no trae el código esperado', async () => {
    const falso = responde(502, `<html>${CLAVE}</html>`);
    expect(await resend(falso).enviar(correo)).toEqual({
      ok: false,
      error: 'Resend respondió 502',
      reintentable: true,
      incierto: true,
    });
  });

  it('un error de red se puede reintentar (la clave de idempotencia evita duplicados)', async () => {
    expect(await resend(sinRed).enviar(correo)).toEqual({
      ok: false,
      error: 'No se pudo conectar con Resend',
      reintentable: true,
      incierto: true,
    });
  });

  it('corta la espera al cumplirse el plazo', async () => {
    expect(await resend(sinRespuesta, 20).enviar(correo)).toEqual({
      ok: false,
      error: 'Resend no respondió a tiempo',
      reintentable: true,
      incierto: true,
    });
  });

  it('el plazo por defecto es de 10 segundos', async () => {
    const plazo = vi.spyOn(AbortSignal, 'timeout');
    await resend(responde(200, { id: 'x' })).enviar(correo);
    expect(plazo).toHaveBeenCalledWith(10_000);
    plazo.mockRestore();
  });

  it('una respuesta correcta sin id no cuenta como enviado', async () => {
    expect(await resend(responde(200, {})).enviar(correo)).toEqual({
      ok: false,
      error: 'Resend respondió sin identificador',
      reintentable: true,
      incierto: true,
    });
  });

  it('con variables incompletas no llama al proveedor', async () => {
    const falso = responde(200, { id: 'x' });
    expect(await resend(falso).enviar({ ...correo, variables: [] })).toEqual({
      ok: false,
      error: 'Variables de la plantilla incompletas',
      reintentable: false,
    });
    expect(falso).not.toHaveBeenCalled();
  });
});

describe('WhatsAppCloudApi', () => {
  it('envía la plantilla en español a la Cloud API', async () => {
    const falso = responde(200, { messages: [{ id: 'wamid.abc' }] });
    expect(await cloudApi(falso).enviar(whatsapp)).toEqual({
      ok: true,
      proveedorId: 'wamid.abc',
    });
    const enviada = peticion(falso);
    expect(enviada.url).toBe('https://graph.facebook.com/v23.0/123456789012345/messages');
    expect(enviada.metodo).toBe('POST');
    expect(enviada.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(enviada.senal).toBeInstanceOf(AbortSignal);
    expect(enviada.cuerpo).toEqual({
      messaging_product: 'whatsapp',
      to: '56912345678',
      type: 'template',
      template: {
        name: 'plan_vencido',
        language: { code: 'es' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Camila' },
              { type: 'text', text: 'Gimnasio Cosmos' },
              { type: 'text', text: '05-12-2026' },
            ],
          },
        ],
      },
    });
  });

  it.each([
    [400, false, false],
    [401, false, false],
    [429, true, false],
    // Sin clave de idempotencia, ante un 5xx no se sabe si el mensaje salió: no se repite.
    [500, false, true],
    [503, false, true],
  ])(
    'un %i: reintentable=%s, incierto=%s, sin el detalle de Meta',
    async (estado, reintentable, incierto) => {
      const falso = responde(estado, {
        error: { code: 132001, message: `detalle con ${TOKEN} y +56912345678` },
      });
      expect(await cloudApi(falso).enviar(whatsapp)).toEqual({
        ok: false,
        error: `WhatsApp respondió ${estado} (132001)`,
        reintentable,
        ...(incierto ? { incierto } : {}),
      });
    },
  );

  // La Cloud API no tiene clave de idempotencia: ante la duda no se repite el envío.
  it('un error de red no se reintenta: el resultado es incierto', async () => {
    expect(await cloudApi(sinRed).enviar(whatsapp)).toEqual({
      ok: false,
      error: 'No se pudo conectar con WhatsApp',
      reintentable: false,
      incierto: true,
    });
  });

  it('si no responde a tiempo tampoco se reintenta', async () => {
    expect(await cloudApi(sinRespuesta, 20).enviar(whatsapp)).toEqual({
      ok: false,
      error: 'WhatsApp no respondió a tiempo',
      reintentable: false,
      incierto: true,
    });
  });

  it('una respuesta correcta sin id no cuenta como enviado ni se reintenta', async () => {
    expect(await cloudApi(responde(200, { messages: [] })).enviar(whatsapp)).toEqual({
      ok: false,
      error: 'WhatsApp respondió sin identificador',
      reintentable: false,
      incierto: true,
    });
  });

  it('con variables incompletas no llama al proveedor', async () => {
    const falso = responde(200, { messages: [{ id: 'x' }] });
    expect(await cloudApi(falso).enviar({ ...whatsapp, variables: ['Camila'] })).toMatchObject({
      ok: false,
      reintentable: false,
    });
    expect(falso).not.toHaveBeenCalled();
  });
});

describe('correo transaccional (sin plantilla)', () => {
  const simple = {
    destino: 'camila@example.com',
    asunto: 'Restablece tu contraseña',
    texto: 'Abre https://panel.example.com/restablecer#token=abc',
    claveIdempotencia: 'recuperacion:1',
  };

  it('el canal simulado lo guarda y respeta los fallos programados', async () => {
    const canal = new CanalFake('correo');
    canal.programarFallo({ error: 'caído', reintentable: true });
    expect(await canal.enviarCorreo(simple)).toMatchObject({ ok: false });
    expect(await canal.enviarCorreo(simple)).toMatchObject({ ok: true });
    expect(canal.correos).toEqual([simple]);
    expect(canal.enviados).toEqual([]);
  });

  it('Resend recibe el asunto y el texto tal cual', async () => {
    const falso = responde(200, { id: 're_1' });
    expect(await resend(falso).enviarCorreo(simple)).toEqual({ ok: true, proveedorId: 're_1' });
    const { cuerpo, cabeceras } = peticion(falso);
    expect(cabeceras.get('idempotency-key')).toBe('recuperacion:1');
    expect(cuerpo).toEqual({
      from: 'Corexa Gym <avisos@example.com>',
      to: ['camila@example.com'],
      subject: simple.asunto,
      text: `${simple.texto}${PIE}`,
    });
  });
});

describe('crearCanales', () => {
  const PRODUCCION = { ...CONFIG_MINIMA, NODE_ENV: 'production' };

  it('fuera de producción ambos canales son falsos', () => {
    const canales = crearCanales(cargarConfig(CONFIG_MINIMA));
    expect(canales.correo).toBeInstanceOf(CanalFake);
    expect(canales.correo.canal).toBe('correo');
    expect(canales.whatsapp).toBeInstanceOf(CanalFake);
    expect(canales.whatsapp?.canal).toBe('whatsapp');
  });

  it('en producción sin variables nuevas: correo falso y WhatsApp apagado', () => {
    const canales = crearCanales(cargarConfig(PRODUCCION));
    expect(canales.correo).toBeInstanceOf(CanalFake);
    expect(canales.whatsapp).toBeNull();
  });

  it('en modo real usa Resend y la Cloud API', () => {
    const canales = crearCanales(
      cargarConfig({
        ...PRODUCCION,
        CORREO_MODO: 'real',
        RESEND_API_KEY: CLAVE,
        CORREO_REMITENTE: 'Corexa Gym <avisos@example.com>',
        WHATSAPP_MODO: 'real',
        WHATSAPP_TOKEN: TOKEN,
        WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
        WHATSAPP_API_VERSION: 'v23.0',
        META_APP_ID: '100000000000001',
        META_APP_SECRET: 'secreto-de-prueba',
        WHATSAPP_AVISOS_CLAVE: 'clave-de-avisos-de-prueba',
        WHATSAPP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
      }),
    );
    expect(canales.correo).toBeInstanceOf(ResendCorreo);
    expect(canales.whatsapp).toBeInstanceOf(WhatsAppCloudApi);
  });

  it('sin CORREO_SOLO_A se permite cualquier dirección', () => {
    expect(crearCanales(cargarConfig(CONFIG_MINIMA)).correoPermitido('x@example.com')).toBe(true);
  });

  it('con CORREO_SOLO_A solo esas direcciones, sin importar mayúsculas', () => {
    const { correoPermitido } = crearCanales(
      cargarConfig({ ...CONFIG_MINIMA, CORREO_SOLO_A: 'Prueba@Example.com' }),
    );
    expect(correoPermitido(' prueba@EXAMPLE.com ')).toBe(true);
    expect(correoPermitido('otra@example.com')).toBe(false);
  });
});

describe('logs', () => {
  it('oculta las claves de mensajería', () => {
    const logger = opcionesLogger(cargarConfig(CONFIG_MINIMA));
    expect(logger).toMatchObject({
      redact: {
        paths: expect.arrayContaining(['*.RESEND_API_KEY', '*.WHATSAPP_TOKEN']) as unknown,
      },
    });
  });
});
