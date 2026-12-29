import { describe, expect, it, vi } from 'vitest';
import { cargarConfig } from '../../src/config/env.js';
import { opcionesLogger } from '../../src/lib/logger.js';
import type { MensajeSaliente, ResultadoEnvio } from '../../src/modules/mensajeria/canal.js';
import { crearCanales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';
import { ResendCorreo } from '../../src/modules/mensajeria/resend.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';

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

describe('CanalFake', () => {
  it('registra los envíos en memoria con un id distinto cada vez', async () => {
    const canal = new CanalFake('correo');
    expect(await canal.enviar(correo)).toEqual({ ok: true, proveedorId: 'fake-correo-1' });
    expect(await canal.enviar(correo)).toEqual({ ok: true, proveedorId: 'fake-correo-2' });
    expect(canal.canal).toBe('correo');
    expect(canal.enviados).toEqual([correo, correo]);
  });

  it('permite programar fallos, que se consumen en orden y no quedan como enviados', async () => {
    const canal = new CanalFake('correo');
    canal.programarFallo({ error: 'caído', reintentable: true }, 2);
    canal.programarFallo({ error: 'número inválido', reintentable: false });
    expect(await canal.enviar(correo)).toEqual({ ok: false, error: 'caído', reintentable: true });
    expect(await canal.enviar(correo)).toMatchObject({ error: 'caído' });
    expect(await canal.enviar(correo)).toEqual({
      ok: false,
      error: 'número inválido',
      reintentable: false,
    });
    expect(canal.enviados).toEqual([]);
    expect(await canal.enviar(correo)).toMatchObject({ ok: true });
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
  });

  it('en producción sin variables nuevas: correo falso', () => {
    const canales = crearCanales(cargarConfig(PRODUCCION));
    expect(canales.correo).toBeInstanceOf(CanalFake);
  });

  it('en modo real usa Resend', () => {
    const canales = crearCanales(
      cargarConfig({
        ...PRODUCCION,
        CORREO_MODO: 'real',
        RESEND_API_KEY: CLAVE,
        CORREO_REMITENTE: 'Corexa Gym <avisos@example.com>',
      }),
    );
    expect(canales.correo).toBeInstanceOf(ResendCorreo);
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
        paths: expect.arrayContaining(['*.RESEND_API_KEY', '*.WHATSAPP_CLAVE_CIFRADO']) as unknown,
      },
    });
  });
});

describe('ResendCorreo con enlace para dejar de recibir', () => {
  const pagina = 'https://app.ejemplo.cl/avisos-correo/codigo-de-prueba';
  const unClic = 'https://api.ejemplo.cl/v1/avisos-correo/codigo-de-prueba/baja';
  const baja = { gimnasio: 'Gimnasio Ejemplo', pagina, unClic };

  const cuerpoDe = async (mensaje: MensajeSaliente) => {
    const falso = responde(200, { id: 're_1' });
    await resend(falso).enviar(mensaje);
    return peticion(falso).cuerpo as Record<string, unknown>;
  };

  it('manda las cabeceras de baja de un clic', async () => {
    const cuerpo = await cuerpoDe({ ...correo, baja });
    expect(cuerpo.headers).toEqual({
      'List-Unsubscribe': `<${unClic}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('el texto plano trae la frase y la página, antes del pie de DevQuad', async () => {
    const sin = await cuerpoDe(correo);
    const con = await cuerpoDe({ ...correo, baja });
    const frase =
      'Te llega este correo porque tienes un plan en Gimnasio Ejemplo.\n' +
      `No quiero recibir estos avisos: ${pagina}`;
    expect(con.text).toBe(String(sin.text).replace(PIE, `\n\n${frase}${PIE}`));
    expect(con.html).toContain(`href="${pagina}"`);
  });

  it('sin unClic no van las cabeceras, pero sí el enlace', async () => {
    const cuerpo = await cuerpoDe({ ...correo, baja: { gimnasio: 'Gimnasio Ejemplo', pagina } });
    expect(cuerpo).not.toHaveProperty('headers');
    expect(cuerpo.text).toContain(pagina);
  });

  it('sin baja el cuerpo es el de siempre', async () => {
    const cuerpo = await cuerpoDe(correo);
    expect(Object.keys(cuerpo).sort()).toEqual(['from', 'html', 'subject', 'text', 'to']);
    expect(cuerpo.text).not.toContain('No quiero recibir');
  });
});
