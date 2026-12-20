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
import type { FechaISO } from '@corexa/shared';
import {
  ErrorProveedorPagos,
  type DatosPreferencia,
  type DatosSuscripcionProveedor,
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
      suscripcionId: null,
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe('https://api.mercadopago.com/v1/payments/987654321');
    expect(peticion.metodo).toBe('GET');
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    ['"25000.00"', '25000.00', 25_000],
    ['"25000"', '25000', 25_000],
    ['25000.5 (número con decimales)', 25_000.5, 25_000.5],
    ['"25000.50" (texto con decimales)', '25000.50', 25_000.5],
  ])(
    'acepta el monto como número o como texto (%s); un monto con decimales no se redondea',
    async (_nombre, crudo, esperado) => {
      const pago = await proveedor(
        responde(200, pagoMp('approved', { transaction_amount: crudo })),
      ).consultarPago(TOKEN, '1');

      expect(pago?.monto).toBe(esperado);
    },
  );

  it.each(['', 'abc', '12,5', '1e3', '-5', null, {}])(
    'un monto que no se entiende (%j) es un error no transitorio',
    async (crudo) => {
      const error = await proveedor(
        responde(200, pagoMp('approved', { transaction_amount: crudo })),
      )
        .consultarPago(TOKEN, '1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(false);
    },
  );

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

const fecha = (texto: string) => texto as FechaISO;

const suscripcion: DatosSuscripcionProveedor = {
  referencia: 'susc-1',
  titulo: 'Mensualidad Plan Mensual',
  monto: 25_000,
  periodoMeses: 1,
  inicio: fecha('2026-12-17'),
  correoPagador: 'socio@ejemplo.cl',
  urlAviso: 'https://api.example.com/webhooks/mercado-pago',
  urlVuelta: 'https://panel.example.com/suscripcion/abc',
};

function suscripcionMp(estado: string, extra: Record<string, unknown> = {}) {
  return {
    id: 'preap-1',
    status: estado,
    external_reference: 'susc-1',
    collector_id: 555_001,
    payer_email: '',
    auto_recurring: { transaction_amount: 25_000, currency_id: 'CLP' },
    next_payment_date: '2026-12-17T07:33:59.000-04:00',
    init_point: 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=preap-1',
    ...extra,
  };
}

/** Un fetch falso que contesta, en orden, una respuesta distinta a cada llamada. */
function respondeEnOrden(...respuestas: [number, unknown][]) {
  const falso = vi.fn<typeof fetch>();
  for (const [estado, cuerpo] of respuestas) {
    falso.mockResolvedValueOnce(new Response(JSON.stringify(cuerpo), { status: estado }));
  }
  return falso;
}

/** Lo que recibió la llamada número `n` (desde 0). */
function llamadaN(falso: ReturnType<typeof responde>, n: number) {
  const [url, opciones] = falso.mock.calls[n] ?? [];
  const cuerpo = typeof opciones?.body === 'string' ? opciones.body : undefined;
  return {
    url: typeof url === 'string' ? url : '',
    metodo: opciones?.method,
    cuerpo: cuerpo === undefined ? undefined : (JSON.parse(cuerpo) as Record<string, unknown>),
  };
}

const MP = 'https://api.mercadopago.com';

describe('MercadoPago.crearSuscripcion', () => {
  it('manda los campos confirmados, sin plan ni tarjeta, y devuelve el init_point', async () => {
    const falso = responde(201, {
      id: 'preap-1',
      init_point: 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=preap-1',
    });

    const resultado = await proveedor(falso).crearSuscripcion(TOKEN, suscripcion);

    expect(resultado).toEqual({
      suscripcionId: 'preap-1',
      urlInscripcion: 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=preap-1',
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe(`${MP}/preapproval`);
    expect(peticion.metodo).toBe('POST');
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(peticion.cuerpo).toEqual({
      reason: 'Mensualidad Plan Mensual',
      external_reference: 'susc-1',
      payer_email: 'socio@ejemplo.cl',
      back_url: 'https://panel.example.com/suscripcion/abc',
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: 25_000,
        currency_id: 'CLP',
        start_date: '2026-12-17T12:00:00.000-03:00',
      },
    });
    expect(peticion.cuerpo).not.toHaveProperty('preapproval_plan_id');
    expect(peticion.cuerpo).not.toHaveProperty('card_token_id');
  });

  it('el periodo en meses va como frequency', async () => {
    const falso = responde(201, { id: 'p', init_point: 'https://x.example.com/p' });

    await proveedor(falso).crearSuscripcion(TOKEN, { ...suscripcion, periodoMeses: 3 });

    expect(llamada(falso).cuerpo).toMatchObject({ auto_recurring: { frequency: 3 } });
  });

  it.each([
    ['verano', '2026-12-17', '-03:00'],
    ['invierno', '2026-07-01', '-04:00'],
    ['víspera de que empiece el horario de verano', '2026-09-05', '-04:00'],
    ['día en que empieza el horario de verano', '2026-09-06', '-03:00'],
    ['víspera de que termine el horario de verano', '2026-04-04', '-03:00'],
    ['día en que termina el horario de verano', '2026-04-05', '-04:00'],
  ])('start_date a las 12:00 con el desfase de Chile: %s', async (_caso, inicio, desfase) => {
    const falso = responde(201, { id: 'p', init_point: 'https://x.example.com/p' });

    await proveedor(falso).crearSuscripcion(TOKEN, { ...suscripcion, inicio: fecha(inicio) });

    expect(llamada(falso).cuerpo).toMatchObject({
      auto_recurring: { start_date: `${inicio}T12:00:00.000${desfase}` },
    });
  });

  it('lanza error no transitorio si la respuesta no trae el id o el enlace', async () => {
    const error = await proveedor(responde(201, { id: 'preap-1' }))
      .crearSuscripcion(TOKEN, suscripcion)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
  ])('un %i lanza ErrorProveedorPagos (transitorio: %s)', async (estado, transitorio) => {
    const error = await proveedor(responde(estado, { message: 'x' }))
      .crearSuscripcion(TOKEN, suscripcion)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(transitorio);
  });

  it('el error no incluye el token ni el correo del socio', async () => {
    const error = await proveedor(responde(400, `cruda ${TOKEN} socio@ejemplo.cl`))
      .crearSuscripcion(TOKEN, suscripcion)
      .catch((e: unknown) => e);

    const texto = JSON.stringify(error, Object.getOwnPropertyNames(error));
    expect(texto).not.toContain(TOKEN);
    expect(texto).not.toContain('socio@ejemplo.cl');
  });
});

describe('MercadoPago.consultarSuscripcion', () => {
  it.each([
    ['pending', 'pendiente'],
    ['authorized', 'activa'],
    ['paused', 'pausada'],
    ['cancelled', 'cancelada'],
    ['algo_nuevo', 'otro'],
  ])('traduce %s al estado %s', async (estadoMp, estado) => {
    const falso = responde(200, suscripcionMp(estadoMp));

    const resultado = await proveedor(falso).consultarSuscripcion(TOKEN, 'preap-1');

    expect(resultado).toEqual({
      id: 'preap-1',
      estado,
      monto: 25_000,
      referencia: 'susc-1',
      vendedorId: '555001',
      proximoCargo: '2026-12-17',
      urlInscripcion: 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=preap-1',
    });
    const peticion = llamada(falso);
    expect(peticion.url).toBe(`${MP}/preapproval/preap-1`);
    expect(peticion.metodo).toBe('GET');
    expect(peticion.cabeceras.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    ['con el desfase de Chile', '2026-12-17T07:33:59.000-04:00', '2026-12-17'],
    [
      'cerca de la medianoche UTC, ya es el día anterior en Chile',
      '2026-12-18T01:30:00.000Z',
      '2026-12-17',
    ],
    [
      'tarde en Chile pero ya es el día siguiente en UTC',
      '2026-12-17T23:30:00.000-03:00',
      '2026-12-17',
    ],
    ['pasada la medianoche en Chile', '2026-12-18T03:30:00.000Z', '2026-12-18'],
  ])('proximoCargo es el día de Chile: %s', async (_caso, siguiente, esperado) => {
    const resultado = await proveedor(
      responde(200, suscripcionMp('authorized', { next_payment_date: siguiente })),
    ).consultarSuscripcion(TOKEN, 'preap-1');

    expect(resultado?.proximoCargo).toBe(esperado);
  });

  it('sin fecha del próximo cargo, referencia ni cuenta, quedan en null', async () => {
    const resultado = await proveedor(
      responde(
        200,
        suscripcionMp('pending', {
          next_payment_date: undefined,
          external_reference: '',
          collector_id: undefined,
        }),
      ),
    ).consultarSuscripcion(TOKEN, 'preap-1');

    expect(resultado).toMatchObject({ proximoCargo: null, referencia: null, vendedorId: null });
  });

  it('sin init_point, la dirección de inscripción queda en null', async () => {
    const resultado = await proveedor(
      responde(200, suscripcionMp('pending', { init_point: undefined })),
    ).consultarSuscripcion(TOKEN, 'preap-1');

    expect(resultado?.urlInscripcion).toBeNull();
  });

  it('una fecha ilegible deja proximoCargo en null', async () => {
    const resultado = await proveedor(
      responde(200, suscripcionMp('authorized', { next_payment_date: 'mañana' })),
    ).consultarSuscripcion(TOKEN, 'preap-1');

    expect(resultado?.proximoCargo).toBeNull();
  });

  it('devuelve null con 404', async () => {
    expect(
      await proveedor(responde(404, { message: 'not found' })).consultarSuscripcion(TOKEN, 'x'),
    ).toBeNull();
  });

  it('codifica el id en la URL', async () => {
    const falso = responde(404, {});

    await proveedor(falso).consultarSuscripcion(TOKEN, '../x?y=1');

    expect(llamada(falso).url).toBe(`${MP}/preapproval/..%2Fx%3Fy%3D1`);
  });

  it.each([
    [429, true],
    [502, true],
    [400, false],
  ])('un %i lanza ErrorProveedorPagos (transitorio: %s)', async (estado, transitorio) => {
    const error = await proveedor(responde(estado, {}))
      .consultarSuscripcion(TOKEN, 'preap-1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(transitorio);
  });

  it('una respuesta sin los campos de una suscripción es un error no transitorio', async () => {
    const error = await proveedor(responde(200, { id: 'preap-1' }))
      .consultarSuscripcion(TOKEN, 'preap-1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(false);
  });
});

describe('MercadoPago.actualizarSuscripcion', () => {
  it('cambia el monto con un PUT, lo vuelve a leer y devuelve lo leído', async () => {
    const falso = respondeEnOrden(
      [200, suscripcionMp('authorized')],
      [200, suscripcionMp('authorized', { auto_recurring: { transaction_amount: 30_000 } })],
    );

    const resultado = await proveedor(falso).actualizarSuscripcion(TOKEN, 'preap-1', {
      monto: 30_000,
    });

    expect(resultado).toMatchObject({ id: 'preap-1', estado: 'activa', monto: 30_000 });
    expect(falso).toHaveBeenCalledTimes(2);
    expect(llamadaN(falso, 0)).toEqual({
      url: `${MP}/preapproval/preap-1`,
      metodo: 'PUT',
      cuerpo: { auto_recurring: { transaction_amount: 30_000 } },
    });
    expect(llamadaN(falso, 1)).toMatchObject({ url: `${MP}/preapproval/preap-1`, metodo: 'GET' });
  });

  it.each([
    ['activa', 'authorized'],
    ['pausada', 'paused'],
    ['cancelada', 'cancelled'],
  ] as const)('estado %s se manda como status %s', async (estado, status) => {
    const falso = respondeEnOrden([200, suscripcionMp(status)], [200, suscripcionMp(status)]);

    const resultado = await proveedor(falso).actualizarSuscripcion(TOKEN, 'preap-1', { estado });

    expect(resultado.estado).toBe(estado);
    expect(llamadaN(falso, 0).cuerpo).toEqual({ status });
  });

  it('monto y estado juntos van en un solo PUT', async () => {
    const leida = suscripcionMp('paused', { auto_recurring: { transaction_amount: 20_000 } });
    const falso = respondeEnOrden([200, leida], [200, leida]);

    await proveedor(falso).actualizarSuscripcion(TOKEN, 'preap-1', {
      monto: 20_000,
      estado: 'pausada',
    });

    expect(llamadaN(falso, 0).cuerpo).toEqual({
      auto_recurring: { transaction_amount: 20_000 },
      status: 'paused',
    });
  });

  it('si Mercado Pago responde 200 pero la lectura no muestra el monto, es un error transitorio', async () => {
    const falso = respondeEnOrden(
      [200, suscripcionMp('authorized')],
      [200, suscripcionMp('authorized')],
    );

    const error = await proveedor(falso)
      .actualizarSuscripcion(TOKEN, 'preap-1', { monto: 30_000 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
    expect((error as Error).message).toMatch(/Mercado Pago ignoró el cambio/);
  });

  it('si la lectura no muestra el estado pedido, es un error transitorio', async () => {
    const falso = respondeEnOrden(
      [200, suscripcionMp('paused')],
      [200, suscripcionMp('authorized')],
    );

    const error = await proveedor(falso)
      .actualizarSuscripcion(TOKEN, 'preap-1', { estado: 'pausada' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
  });

  it('si la suscripción ya no se encuentra al releerla, es un error transitorio', async () => {
    const falso = respondeEnOrden([200, suscripcionMp('cancelled')], [404, {}]);

    const error = await proveedor(falso)
      .actualizarSuscripcion(TOKEN, 'preap-1', { estado: 'cancelada' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorProveedorPagos);
    expect((error as ErrorProveedorPagos).transitorio).toBe(true);
  });

  it.each([
    [429, true],
    [503, true],
    [400, false],
  ])(
    'un %i en el PUT lanza ErrorProveedorPagos (transitorio: %s) y no relee',
    async (estado, transitorio) => {
      const falso = respondeEnOrden([estado, { message: 'x' }]);

      const error = await proveedor(falso)
        .actualizarSuscripcion(TOKEN, 'preap-1', { estado: 'cancelada' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(transitorio);
      expect(falso).toHaveBeenCalledTimes(1);
    },
  );
});

describe('cargos de una suscripción', () => {
  const cargoMp = (extra: Record<string, unknown> = {}) => ({
    id: 77,
    preapproval_id: 'preap-1',
    payment: { id: 987_654_321 },
    ...extra,
  });

  describe('MercadoPago.consultarCargo', () => {
    it('lee el cargo, consulta el pago que lo respalda y lo devuelve con la suscripción', async () => {
      const falso = respondeEnOrden([200, cargoMp()], [200, pagoMp('approved')]);

      const pago = await proveedor(falso).consultarCargo(TOKEN, '77');

      expect(pago).toEqual({
        id: '987654321',
        estado: 'aprobado',
        monto: 25_000,
        moneda: 'CLP',
        referencia: 'cobro-1',
        vendedorId: '555001',
        suscripcionId: 'preap-1',
        // El número del cargo sirve para reconocer un segundo pago del mismo cargo.
        cargoId: '77',
      });
      expect(llamadaN(falso, 0)).toMatchObject({
        url: `${MP}/authorized_payments/77`,
        metodo: 'GET',
      });
      expect(llamadaN(falso, 1)).toMatchObject({
        url: `${MP}/v1/payments/987654321`,
        metodo: 'GET',
      });
    });

    it('acepta el id del pago en payment_id', async () => {
      const falso = respondeEnOrden(
        [200, { id: 77, preapproval_id: 'preap-1', payment_id: 555 }],
        [200, pagoMp('approved', { id: 555 })],
      );

      const pago = await proveedor(falso).consultarCargo(TOKEN, '77');

      expect(pago).toMatchObject({ id: '555', suscripcionId: 'preap-1' });
      expect(llamadaN(falso, 1).url).toBe(`${MP}/v1/payments/555`);
    });

    it('un cargo sin preapproval_id no se puede ligar a una suscripción: devuelve null', async () => {
      const falso = respondeEnOrden([200, { id: 77, payment: { id: 987_654_321 } }]);

      expect(await proveedor(falso).consultarCargo(TOKEN, '77')).toBeNull();
      expect(falso).toHaveBeenCalledTimes(1);
    });

    it('sin pago todavía devuelve null y no consulta pagos', async () => {
      const falso = respondeEnOrden([200, { id: 77, preapproval_id: 'preap-1' }]);

      expect(await proveedor(falso).consultarCargo(TOKEN, '77')).toBeNull();
      expect(falso).toHaveBeenCalledTimes(1);
    });

    it('devuelve null con 404 del cargo', async () => {
      expect(await proveedor(responde(404, {})).consultarCargo(TOKEN, '77')).toBeNull();
    });

    it('devuelve null si el pago ya no existe', async () => {
      const falso = respondeEnOrden([200, cargoMp()], [404, {}]);

      expect(await proveedor(falso).consultarCargo(TOKEN, '77')).toBeNull();
    });

    it('codifica el id del cargo en la URL', async () => {
      const falso = responde(404, {});

      await proveedor(falso).consultarCargo(TOKEN, '../x?y=1');

      expect(llamada(falso).url).toBe(`${MP}/authorized_payments/..%2Fx%3Fy%3D1`);
    });

    it.each([
      [429, true],
      [500, true],
      [400, false],
    ])('un %i lanza ErrorProveedorPagos (transitorio: %s)', async (estado, transitorio) => {
      const error = await proveedor(responde(estado, {}))
        .consultarCargo(TOKEN, '77')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(transitorio);
    });
  });

  describe('MercadoPago.buscarCargos', () => {
    /** Un fetch falso que contesta según la URL. */
    function porUrl(rutas: Record<string, [number, unknown]>) {
      return vi.fn<typeof fetch>((url) => {
        const [estado, cuerpo] = rutas[(typeof url === 'string' ? url : '').replace(MP, '')] ?? [
          404,
          {},
        ];
        return Promise.resolve(new Response(JSON.stringify(cuerpo), { status: estado }));
      });
    }

    it('busca por la suscripción, omite cargos sin pago y devuelve cada pago con su suscripción', async () => {
      const falso = porUrl({
        '/authorized_payments/search?preapproval_id=preap-1': [
          200,
          {
            results: [
              cargoMp({ id: 1, payment: { id: 11 } }),
              cargoMp({ id: 2, payment: undefined }),
              cargoMp({ id: 3, payment: { id: 13 } }),
            ],
            paging: { offset: 0, limit: 50, total: 3 },
          },
        ],
        '/v1/payments/11': [200, pagoMp('approved', { id: 11 })],
        '/v1/payments/13': [200, pagoMp('rejected', { id: 13 })],
      });

      const pagos = await proveedor(falso).buscarCargos(TOKEN, 'preap-1');

      expect(pagos.map((p) => [p.id, p.estado, p.suscripcionId, p.cargoId])).toEqual([
        ['11', 'aprobado', 'preap-1', '1'],
        ['13', 'rechazado', 'preap-1', '3'],
      ]);
      expect(llamadaN(falso, 0)).toMatchObject({
        url: `${MP}/authorized_payments/search?preapproval_id=preap-1`,
        metodo: 'GET',
      });
    });

    it('con desde omite los cargos tocados antes (por su última modificación) y no pide su pago', async () => {
      const falso = porUrl({
        '/authorized_payments/search?preapproval_id=preap-1': [
          200,
          {
            results: [
              // Un cargo de hace un mes que se reintentó ayer sigue contando.
              cargoMp({
                id: 1,
                payment: { id: 11 },
                date_created: '2026-11-01T12:00:00.000-03:00',
                last_modified: '2026-12-13T12:00:00.000-03:00',
              }),
              cargoMp({
                id: 2,
                payment: { id: 12 },
                date_created: '2026-11-01T12:00:00.000-03:00',
                last_modified: '2026-11-02T12:00:00.000-03:00',
              }),
              // Sin fechas: se revisa igual.
              cargoMp({ id: 3, payment: { id: 13 } }),
            ],
            paging: { offset: 0, limit: 50, total: 3 },
          },
        ],
        '/v1/payments/11': [200, pagoMp('approved', { id: 11 })],
        '/v1/payments/12': [200, pagoMp('approved', { id: 12 })],
        '/v1/payments/13': [200, pagoMp('approved', { id: 13 })],
      });

      const pagos = await proveedor(falso).buscarCargos(TOKEN, 'preap-1', '2026-12-04' as FechaISO);

      expect(pagos.map((p) => p.id)).toEqual(['11', '13']);
      const pedidas = falso.mock.calls.map(([url]) => (typeof url === 'string' ? url : ''));
      expect(pedidas).not.toContain(`${MP}/v1/payments/12`);
      expect(pedidas).toContain(`${MP}/v1/payments/11`);
    });

    it('un cargo que Mercado Pago da por agendado o en reintento sin pago aprobado no se aplica: se traduce por el estado del pago', async () => {
      const falso = porUrl({
        '/authorized_payments/search?preapproval_id=preap-1': [
          200,
          {
            results: [
              cargoMp({
                id: 1,
                status: 'recycling',
                transaction_amount: '25000.00',
                payment: { id: 11 },
              }),
              cargoMp({
                id: 2,
                status: 'scheduled',
                transaction_amount: '25000.00',
                payment: undefined,
              }),
            ],
            paging: { offset: 0, limit: 50, total: 2 },
          },
        ],
        '/v1/payments/11': [200, pagoMp('rejected', { id: 11 })],
      });

      const pagos = await proveedor(falso).buscarCargos(TOKEN, 'preap-1');

      expect(pagos.map((p) => [p.id, p.estado])).toEqual([['11', 'rechazado']]);
    });

    it('recorre las páginas hasta el total', async () => {
      const falso = porUrl({
        '/authorized_payments/search?preapproval_id=preap-1': [
          200,
          {
            results: [cargoMp({ payment: { id: 11 } }), cargoMp({ payment: { id: 12 } })],
            paging: { offset: 0, limit: 2, total: 3 },
          },
        ],
        '/authorized_payments/search?preapproval_id=preap-1&offset=2': [
          200,
          {
            results: [cargoMp({ payment: { id: 13 } })],
            paging: { offset: 2, limit: 2, total: 3 },
          },
        ],
        '/v1/payments/11': [200, pagoMp('approved', { id: 11 })],
        '/v1/payments/12': [200, pagoMp('approved', { id: 12 })],
        '/v1/payments/13': [200, pagoMp('approved', { id: 13 })],
      });

      const pagos = await proveedor(falso).buscarCargos(TOKEN, 'preap-1');

      expect(pagos.map((p) => p.id)).toEqual(['11', '12', '13']);
    });

    it('no pide páginas sin fin: al llegar al máximo con resultados pendientes falla como transitorio', async () => {
      const falso = vi.fn<typeof fetch>((url) => {
        const esBusqueda = (typeof url === 'string' ? url : '').includes(
          '/authorized_payments/search',
        );
        const cuerpo = esBusqueda
          ? { results: [cargoMp({ payment: undefined })], paging: { total: 1_000_000 } }
          : {};
        return Promise.resolve(new Response(JSON.stringify(cuerpo), { status: 200 }));
      });

      const error = await proveedor(falso)
        .buscarCargos(TOKEN, 'preap-1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(true);
      expect(falso).toHaveBeenCalledTimes(20);
    });

    it('sin resultados devuelve una lista vacía', async () => {
      expect(
        await proveedor(responde(200, { results: [], paging: { total: 0 } })).buscarCargos(
          TOKEN,
          'preap-1',
        ),
      ).toEqual([]);
    });

    it('una respuesta sin results es un error no transitorio', async () => {
      const error = await proveedor(responde(200, {}))
        .buscarCargos(TOKEN, 'preap-1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(false);
    });

    it('un 429 lanza ErrorProveedorPagos transitorio', async () => {
      const error = await proveedor(responde(429, {}))
        .buscarCargos(TOKEN, 'preap-1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorProveedorPagos);
      expect((error as ErrorProveedorPagos).transitorio).toBe(true);
    });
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

  it('buscarCargos con desde omite los cargos simulados de antes', async () => {
    const pagos = fake();
    await pagos.crearSuscripcion(TOKEN, {
      referencia: 'corexa-sus-1',
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: '2026-12-20' as FechaISO,
      correoPagador: 'socio@example.com',
      urlAviso: 'https://api.example.com/avisos',
      urlVuelta: 'https://panel.example.com/pagar/abc/automatico',
    });
    const viejo = pagos.simularCargo('susc-1', {
      estado: 'aprobado',
      fecha: '2026-11-01' as FechaISO,
    });
    const nuevo = pagos.simularCargo('susc-1', {
      estado: 'aprobado',
      fecha: '2026-12-15' as FechaISO,
    });

    expect((await pagos.buscarCargos(TOKEN, 'susc-1')).map((p) => p.id)).toEqual([
      viejo.id,
      nuevo.id,
    ]);
    expect(
      (await pagos.buscarCargos(TOKEN, 'susc-1', '2026-12-01' as FechaISO)).map((p) => p.id),
    ).toEqual([nuevo.id]);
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
