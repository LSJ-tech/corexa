import { describe, expect, it, vi } from 'vitest';
import { cargarConfig } from '../../src/config/env.js';
import { opcionesLogger } from '../../src/lib/logger.js';
import { crearProveedorPagos } from '../../src/modules/cobro-en-linea/fabrica.js';
import { ProveedorPagosFake } from '../../src/modules/cobro-en-linea/fake.js';
import { TIMEOUT_TRANSACCION_MS } from '../../src/lib/db/transaccion.js';
import {
  ESPERA_MERCADO_PAGO_MS,
  MercadoPago,
} from '../../src/modules/cobro-en-linea/mercado-pago.js';
import {
  ErrorProveedorPagos,
  type DatosPreferencia,
  type ProveedorPagos,
} from '../../src/modules/cobro-en-linea/proveedor.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';
import { PagosFake } from '../apoyo/pagos-fake.js';

// Ningún test sale a internet: Mercado Pago recibe un fetch falso.

const CLIENT_ID = '1234567890';
const CLIENT_SECRET = 'secreto-de-cliente-de-prueba';
const TOKEN = 'APP_USR-token-secreto-de-prueba';
const AHORA = new Date('2026-12-14T12:00:00.000Z');

function responde(estado: number, cuerpo: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), {
        status: estado,
      }),
    ),
  );
}

function proveedor(falso: typeof fetch) {
  return new MercadoPago({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: falso,
    ahora: () => AHORA,
  });
}

/** Lo que recibió la primera llamada al fetch falso. */
function llamada(falso: ReturnType<typeof responde>) {
  const [url, opciones] = falso.mock.calls[0] ?? [];
  const cuerpo = typeof opciones?.body === 'string' ? opciones.body : undefined;
  return {
    url: typeof url === 'string' ? url : '',
    metodo: opciones?.method,
    cabeceras: new Headers(opciones?.headers),
    cuerpo: cuerpo === undefined ? undefined : (JSON.parse(cuerpo) as Record<string, unknown>),
    cuerpoCrudo: cuerpo,
  };
}

const preferencia: DatosPreferencia = {
  referencia: 'cobro-1',
  titulo: 'Mensualidad Plan Mensual',
  monto: 25_000,
  expiraEn: new Date('2026-12-15T12:00:00.000Z'),
  urlAviso: 'https://api.example.com/webhooks/mercado-pago',
  urlVuelta: 'https://panel.example.com/pagar/abc',
};

function pagoMp(estado: string, extra: Record<string, unknown> = {}) {
  return {
    id: 987_654_321,
    status: estado,
    transaction_amount: 25_000,
    currency_id: 'CLP',
    external_reference: 'cobro-1',
    collector_id: 555_001,
    ...extra,
  };
}

describe('MercadoPago.crearPreferencia', () => {
  it('manda CLP, la referencia, binary_mode, la expiración, excluye ticket y atm, y no manda datos personales', async () => {
    const falso = responde(201, {
      id: 'pref-123',
      init_point: 'https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-123',
    });

    const resultado = await proveedor(falso).crearPreferencia(TOKEN, preferencia);

    expect(resultado).toEqual({
      preferenciaId: 'pref-123',
      urlPago: 'https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-123',
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe('https://api.mercadopago.com/checkout/preferences');
    expect(peticion.metodo).toBe('POST');
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(peticion.cuerpo).toEqual({
      items: [
        { title: 'Mensualidad Plan Mensual', quantity: 1, unit_price: 25_000, currency_id: 'CLP' },
      ],
      external_reference: 'cobro-1',
      notification_url: preferencia.urlAviso,
      back_urls: {
        success: preferencia.urlVuelta,
        pending: preferencia.urlVuelta,
        failure: preferencia.urlVuelta,
      },
      auto_return: 'approved',
      binary_mode: true,
      expires: true,
      expiration_date_to: '2026-12-15T12:00:00.000Z',
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
    });
    // Nada del socio: ni payer, ni correo, ni teléfono.
    expect(peticion.cuerpo).not.toHaveProperty('payer');
    expect(peticion.cuerpoCrudo).not.toMatch(/payer|email|phone|@/);
  });

  it('lanza error no transitorio si la respuesta no trae el id o el enlace', async () => {
    const falso = responde(201, { id: 'pref-1' });

    const error = await proveedor(falso)
      .crearPreferencia(TOKEN, preferencia)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });
});

describe('MercadoPago.consultarPago', () => {
  it.each([
    ['approved', 'aprobado'],
    ['pending', 'pendiente'],
    ['in_process', 'pendiente'],
    ['authorized', 'pendiente'],
    ['rejected', 'rechazado'],
    ['cancelled', 'rechazado'],
    ['refunded', 'devuelto'],
    ['charged_back', 'contracargo'],
    ['algo_nuevo', 'otro'],
  ])('traduce %s al estado %s', async (estadoMp, estado) => {
    const falso = responde(200, pagoMp(estadoMp));

    const pago = await proveedor(falso).consultarPago(TOKEN, '987654321');

    expect(pago).toEqual({
      id: '987654321',
      estado,
      monto: 25_000,
      moneda: 'CLP',
      referencia: 'cobro-1',
      vendedorId: '555001',
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe('https://api.mercadopago.com/v1/payments/987654321');
    expect(peticion.metodo).toBe('GET');
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('devuelve null con 404', async () => {
    const pago = await proveedor(responde(404, { message: 'Payment not found' })).consultarPago(
      TOKEN,
      '1',
    );

    expect(pago).toBeNull();
  });

  it('codifica el id del pago en la URL', async () => {
    const falso = responde(404, {});

    await proveedor(falso).consultarPago(TOKEN, '../x?y=1');

    expect(llamada(falso).url).toBe('https://api.mercadopago.com/v1/payments/..%2Fx%3Fy%3D1');
  });

  it('referencia ausente queda en null', async () => {
    const pago = await proveedor(
      responde(200, pagoMp('approved', { external_reference: '' })),
    ).consultarPago(TOKEN, '1');

    expect(pago?.referencia).toBeNull();
  });

  it('una respuesta sin los campos de un pago es un error no transitorio', async () => {
    const error = await proveedor(responde(200, { id: 1 }))
      .consultarPago(TOKEN, '1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });
});

describe('MercadoPago.buscarPorReferencia', () => {
  it('busca por external_reference y traduce cada resultado', async () => {
    const falso = responde(200, {
      results: [pagoMp('rejected', { id: 1 }), pagoMp('approved', { id: 2 })],
    });

    const pagos = await proveedor(falso).buscarPorReferencia(TOKEN, 'cobro 1&x');

    expect(pagos.map((p) => [p.id, p.estado])).toEqual([
      ['1', 'rechazado'],
      ['2', 'aprobado'],
    ]);
    const peticion = llamada(falso);
    expect(peticion.url).toBe(
      'https://api.mercadopago.com/v1/payments/search?external_reference=cobro+1%26x',
    );
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('sin resultados devuelve una lista vacía', async () => {
    expect(await proveedor(responde(200, { results: [] })).buscarPorReferencia(TOKEN, 'x')).toEqual(
      [],
    );
  });
});

describe('errores del proveedor', () => {
  it.each([429, 500, 502, 503])('un %i lanza ErrorProveedorPagos transitorio', async (estado) => {
    const error = await proveedor(responde(estado, { message: 'x' }))
      .consultarPago(TOKEN, '1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
  });

  it.each([400, 401, 403])('un %i lanza ErrorProveedorPagos no transitorio', async (estado) => {
    const error = await proveedor(responde(estado, { message: 'x' }))
      .crearPreferencia(TOKEN, preferencia)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });

  it('sin conexión es transitorio', async () => {
    const roto = vi.fn<typeof fetch>(() => Promise.reject(new Error(`fallo con ${TOKEN}`)));

    const error = await proveedor(roto)
      .buscarPorReferencia(TOKEN, 'x')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
  });

  it('sin respuesta a tiempo es transitorio', async () => {
    const sinRespuesta: typeof fetch = (_url, opciones) =>
      new Promise<Response>((_resolver, rechazar) => {
        opciones?.signal?.addEventListener('abort', () => {
          rechazar(new Error('cancelado'));
        });
      });
    const lento = new MercadoPago({
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      fetch: sinRespuesta,
      esperaMs: 20,
    });

    const error = await lento.consultarPago(TOKEN, '1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
  });

  it('el error no incluye el token ni la respuesta cruda', async () => {
    const cruda = `respuesta cruda con ${TOKEN} y ${CLIENT_SECRET}`;
    const falsos = [
      responde(401, cruda),
      responde(500, cruda),
      vi.fn<typeof fetch>(() => Promise.reject(new Error(cruda))),
    ];

    for (const falso of falsos) {
      const error = await proveedor(falso)
        .crearPreferencia(TOKEN, preferencia)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      const texto = JSON.stringify(error, Object.getOwnPropertyNames(error));
      expect(texto).not.toContain(TOKEN);
      expect(texto).not.toContain(CLIENT_SECRET);
      expect(texto).not.toContain('respuesta cruda');
      expect((error as Error).cause).toBeUndefined();
    }
  });
});

describe('OAuth de MercadoPago', () => {
  const respuestaTokens = {
    access_token: 'APP_USR-nuevo',
    refresh_token: 'TG-nuevo',
    expires_in: 15_552_000,
    user_id: 555_001,
  };

  it('canjearCodigo manda el código y lee access_token, refresh_token, expires_in y user_id', async () => {
    const falso = responde(200, respuestaTokens);

    const tokens = await proveedor(falso).canjearCodigo(
      'TG-codigo',
      'https://api.example.com/oauth/retorno',
    );

    expect(tokens).toEqual({
      accessToken: 'APP_USR-nuevo',
      refreshToken: 'TG-nuevo',
      expiraEn: new Date(AHORA.getTime() + 15_552_000 * 1000),
      vendedorId: '555001',
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe('https://api.mercadopago.com/oauth/token');
    expect(peticion.metodo).toBe('POST');
    expect(peticion.cabeceras.get('authorization')).toBeNull();
    expect(peticion.cuerpo).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: 'TG-codigo',
      redirect_uri: 'https://api.example.com/oauth/retorno',
    });
  });

  it('renovar manda el refresh_token y lee los mismos campos', async () => {
    const falso = responde(200, respuestaTokens);

    const tokens = await proveedor(falso).renovar('TG-viejo');

    expect(tokens.accessToken).toBe('APP_USR-nuevo');
    expect(tokens.refreshToken).toBe('TG-nuevo');
    expect(tokens.vendedorId).toBe('555001');
    expect(llamada(falso).cuerpo).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: 'TG-viejo',
    });
  });

  it('una respuesta sin tokens es un error no transitorio', async () => {
    const error = await proveedor(responde(200, { access_token: 'x' }))
      .renovar('TG')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });

  it('urlAutorizacion incluye client_id, state y redirect_uri codificados', () => {
    const url = new URL(
      proveedor(responde(200, {})).urlAutorizacion(
        'estado con espacio&=',
        'https://api.example.com/oauth/retorno?a=1',
      ),
    );

    expect(url.origin + url.pathname).toBe('https://auth.mercadopago.cl/authorization');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      platform_id: 'mp',
      state: 'estado con espacio&=',
      redirect_uri: 'https://api.example.com/oauth/retorno?a=1',
    });
    expect(url.search).toContain(
      'redirect_uri=https%3A%2F%2Fapi.example.com%2Foauth%2Fretorno%3Fa%3D1',
    );
    expect(url.search).not.toContain(CLIENT_SECRET);
  });
});

describe('crearProveedorPagos', () => {
  it('apagado no entrega proveedor', () => {
    expect(
      crearProveedorPagos(cargarConfig({ ...CONFIG_MINIMA, PAGOS_MODO: 'apagado' })),
    ).toBeNull();
  });

  it('fake entrega el proveedor simulado', () => {
    expect(
      crearProveedorPagos(cargarConfig({ ...CONFIG_MINIMA, PAGOS_MODO: 'fake' })),
    ).toBeInstanceOf(ProveedorPagosFake);
  });

  it('real entrega Mercado Pago con las credenciales de la configuración', () => {
    const config = cargarConfig({
      ...CONFIG_MINIMA,
      NODE_ENV: 'development',
      PAGOS_MODO: 'real',
      MP_CLIENT_ID: CLIENT_ID,
      MP_CLIENT_SECRET: CLIENT_SECRET,
      MP_CLAVE_CIFRADO: Buffer.alloc(32, 7).toString('base64'),
    });

    const real = crearProveedorPagos(config);

    expect(real).toBeInstanceOf(MercadoPago);
    expect(real?.urlAutorizacion('s', 'https://x.example.com/r')).toContain(
      `client_id=${CLIENT_ID}`,
    );
  });
});

describe('ProveedorPagosFake', () => {
  const fake = () => new PagosFake();

  it('canjearCodigo y renovar devuelven tokens simulados con el vendedor configurado', async () => {
    const pagos = fake();
    pagos.vendedorId = '222';

    // Como lo usa el negocio: por la interfaz, con sus argumentos.
    const comoProveedor: ProveedorPagos = pagos;
    const canje = await comoProveedor.canjearCodigo('codigo', 'https://x.example.com/r');
    const renovado = await comoProveedor.renovar(canje.refreshToken);

    expect(canje.vendedorId).toBe('222');
    expect(renovado.vendedorId).toBe('222');
    expect(renovado.expiraEn.getTime()).toBeGreaterThan(Date.now());
  });

  it('crearPreferencia guarda la preferencia y entrega un enlace simulado', async () => {
    const pagos = fake();

    const { preferenciaId, urlPago } = await pagos.crearPreferencia(TOKEN, preferencia);

    expect(urlPago).toBe(`https://pago.simulado/${preferenciaId}`);
    expect(pagos.preferencias).toHaveLength(1);
    expect(pagos.preferencias[0]).toMatchObject({
      preferenciaId,
      referencia: 'cobro-1',
      monto: 25_000,
      urlVuelta: preferencia.urlVuelta,
    });
  });

  it('aprobar crea un pago aprobado que consultarPago y buscarPorReferencia encuentran', async () => {
    const pagos = fake();
    await pagos.crearPreferencia(TOKEN, preferencia);

    const pago = pagos.aprobar('cobro-1');

    expect(pago).toMatchObject({
      estado: 'aprobado',
      monto: 25_000,
      moneda: 'CLP',
      referencia: 'cobro-1',
      vendedorId: '111',
    });
    expect(await pagos.consultarPago(TOKEN, pago.id)).toEqual(pago);
    expect(await pagos.buscarPorReferencia(TOKEN, 'cobro-1')).toEqual([pago]);
    expect(await pagos.buscarPorReferencia(TOKEN, 'otro')).toEqual([]);
    expect(await pagos.consultarPago(TOKEN, 'no-existe')).toBeNull();
  });

  it('aprobar admite cambios (otro monto, otro vendedor)', async () => {
    const pagos = fake();
    await pagos.crearPreferencia(TOKEN, preferencia);

    const pago = pagos.aprobar('cobro-1', { monto: 1, vendedorId: '999' });

    expect(pago).toMatchObject({ monto: 1, vendedorId: '999', estado: 'aprobado' });
  });

  it('aprobar sin preferencia para esa referencia falla', () => {
    expect(() => fake().aprobar('nada')).toThrow();
  });

  it('devolver deja el pago en estado devuelto', async () => {
    const pagos = fake();
    await pagos.crearPreferencia(TOKEN, preferencia);
    const pago = pagos.aprobar('cobro-1');

    pagos.devolver(pago.id);

    expect((await pagos.consultarPago(TOKEN, pago.id))?.estado).toBe('devuelto');
  });

  it('fallarProximo hace fallar solo la siguiente llamada', async () => {
    const pagos = fake();
    pagos.fallarProximo(true);

    const error = await pagos.consultarPago(TOKEN, '1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
    expect(await pagos.consultarPago(TOKEN, '1')).toBeNull();
  });

  it('urlAutorizacion lleva el state y el retorno', () => {
    const url = new URL(fake().urlAutorizacion('est', 'https://x.example.com/r'));

    expect(url.searchParams.get('state')).toBe('est');
    expect(url.searchParams.get('redirect_uri')).toBe('https://x.example.com/r');
  });
});

describe('registro de logs', () => {
  it('oculta los secretos de Mercado Pago y la clave privada de push', () => {
    const opciones = opcionesLogger(cargarConfig(CONFIG_MINIMA));
    const redact = (opciones as { redact: { paths: string[] } }).redact.paths;

    for (const variable of [
      'MP_CLIENT_SECRET',
      'MP_CLAVE_CIFRADO',
      'MP_WEBHOOK_SECRET',
      'VAPID_PRIVATE_KEY',
    ]) {
      expect(redact).toContain(variable);
      expect(redact).toContain(`*.${variable}`);
    }
  });
});

describe('espera a Mercado Pago', () => {
  it('es claramente menor que el plazo de una transacción, porque se renueva con la fila bloqueada', () => {
    expect(ESPERA_MERCADO_PAGO_MS).toBeLessThanOrEqual(TIMEOUT_TRANSACCION_MS - 1_000);
  });

  it('cada llamada usa esa espera por defecto', async () => {
    const plazo = vi.spyOn(AbortSignal, 'timeout');
    const proveedor = new MercadoPago({
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      fetch: responde(404, {}),
    });
    await proveedor.consultarPago(TOKEN, '1');
    expect(plazo).toHaveBeenCalledWith(ESPERA_MERCADO_PAGO_MS);
    plazo.mockRestore();
  });
});
