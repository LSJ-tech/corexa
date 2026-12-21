import { fechaADate, hoyEnChile, ZONA_HORARIA_CHILE, type FechaISO } from '@corexa/shared';
import {
  esEstadoTransitorio,
  esExito,
  propiedad,
  type RespuestaProveedor,
} from '../mensajeria/canal.js';
import {
  ErrorProveedorPagos,
  exigirCambioAplicado,
  type CambioSuscripcion,
  type DatosPreferencia,
  type DatosSuscripcionProveedor,
  type EstadoPagoProveedor,
  type EstadoSuscripcionProveedor,
  type PagoProveedor,
  type ProveedorPagos,
  type SuscripcionProveedor,
  type TokensCuenta,
} from './proveedor.js';

/**
 * Mercado Pago (Checkout Pro). Todos los nombres de rutas y campos viven en este archivo: si la
 * documentación oficial difiere de lo supuesto aquí, solo cambia este archivo.
 */
const API = 'https://api.mercadopago.com';
const AUTORIZACION = 'https://auth.mercadopago.cl/authorization';

const ESTADOS: Record<string, EstadoPagoProveedor> = {
  approved: 'aprobado',
  pending: 'pendiente',
  in_process: 'pendiente',
  authorized: 'pendiente',
  rejected: 'rechazado',
  cancelled: 'rechazado',
  refunded: 'devuelto',
  charged_back: 'contracargo',
};

const ESTADOS_SUSCRIPCION: Record<string, EstadoSuscripcionProveedor> = {
  pending: 'pendiente',
  authorized: 'activa',
  paused: 'pausada',
  cancelled: 'cancelada',
};

const ESTADO_SUSCRIPCION_PEDIDO: Record<NonNullable<CambioSuscripcion['estado']>, string> = {
  activa: 'authorized',
  pausada: 'paused',
  cancelada: 'cancelled',
};

/** Máximo de páginas al listar los cargos de una suscripción (corta un bucle por datos raros). */
const MAX_PAGINAS_CARGOS = 20;

/**
 * Cuánto se espera a Mercado Pago en cada llamada. Es menor que el plazo de una transacción
 * (`TIMEOUT_TRANSACCION_MS`): renovar un token ocurre con la fila de la cuenta bloqueada, y una
 * respuesta lenta no debe agotar la transacción antes de que la llamada termine.
 */
export const ESPERA_MERCADO_PAGO_MS = 8_000;

export interface OpcionesMercadoPago {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  /** Para calcular cuándo vence un token. */
  ahora?: () => Date;
  esperaMs?: number;
}

function texto(valor: unknown): string | undefined {
  if (typeof valor === 'string' && valor !== '') return valor;
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  return undefined;
}

function numero(valor: unknown): number | undefined {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : undefined;
}

const MONTO_EN_TEXTO = /^\d+(?:\.\d+)?$/;

/**
 * Un `transaction_amount`: un pago lo trae como número y un cargo de suscripción como texto
 * ("1000.00"). Se acepta cualquiera de los dos. Un valor con decimales se devuelve tal cual: los
 * pesos son enteros y quien compara con un monto entero lo rechaza como "no coincide".
 */
function montoDe(valor: unknown): number | undefined {
  if (typeof valor === 'string' && MONTO_EN_TEXTO.test(valor.trim())) return Number(valor.trim());
  return numero(valor);
}

/** Éxito → los datos; cualquier otra cosa, un error sin detalles de la respuesta. */
function exigirExito(respuesta: RespuestaProveedor): unknown {
  if ('fallo' in respuesta) throw new ErrorProveedorPagos(true);
  if (esExito(respuesta.estado)) return respuesta.datos;
  throw new ErrorProveedorPagos(esEstadoTransitorio(respuesta.estado));
}

function traducirPago(datos: unknown): PagoProveedor {
  const id = texto(propiedad(datos, 'id'));
  const status = texto(propiedad(datos, 'status'));
  const monto = montoDe(propiedad(datos, 'transaction_amount'));
  const moneda = texto(propiedad(datos, 'currency_id'));
  const vendedorId = texto(propiedad(datos, 'collector_id'));
  if (!id || !status || monto === undefined || !moneda || !vendedorId) {
    throw new ErrorProveedorPagos(false);
  }
  return {
    id,
    estado: ESTADOS[status] ?? 'otro',
    monto,
    moneda,
    referencia: texto(propiedad(datos, 'external_reference')) ?? null,
    vendedorId,
    suscripcionId: null,
  };
}

const formateadorDesfase = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA_HORARIA_CHILE,
  timeZoneName: 'longOffset',
});

/**
 * El mediodía de esa fecha chilena como texto ISO con el desfase que Chile tiene ese día (cambia
 * por el horario de verano). A las 12:00 UTC ya pasó el cambio de hora del día, que ocurre de
 * madrugada, así que el desfase de esa hora vale para el mediodía local.
 */
function mediodiaEnChile(fecha: FechaISO): string {
  const sonda = fechaADate(fecha);
  sonda.setUTCHours(12);
  const nombre = formateadorDesfase.formatToParts(sonda).find((p) => p.type === 'timeZoneName');
  const desfase = /^GMT([+-]\d{2}:\d{2})$/.exec(nombre?.value ?? '')?.[1];
  if (!desfase) throw new RangeError('No se pudo calcular el desfase horario de Chile.');
  return `${fecha}T12:00:00.000${desfase}`;
}

function traducirSuscripcion(datos: unknown): SuscripcionProveedor {
  const id = texto(propiedad(datos, 'id'));
  const status = texto(propiedad(datos, 'status'));
  const monto = numero(propiedad(propiedad(datos, 'auto_recurring'), 'transaction_amount'));
  if (!id || !status || monto === undefined) throw new ErrorProveedorPagos(false);
  // `payer_email` vuelve vacío en la lectura: no se usa para nada.
  // Ojo: un valor solo con fecha se leería como medianoche UTC (la muestra confirmada trae desfase).
  const siguiente = texto(propiedad(datos, 'next_payment_date'));
  const instante = siguiente === undefined ? undefined : new Date(siguiente);
  return {
    id,
    estado: ESTADOS_SUSCRIPCION[status] ?? 'otro',
    monto,
    referencia: texto(propiedad(datos, 'external_reference')) ?? null,
    vendedorId: texto(propiedad(datos, 'collector_id')) ?? null,
    // El día que importa es el de Chile, no el del servidor ni el UTC.
    proximoCargo:
      instante === undefined || Number.isNaN(instante.getTime()) ? null : hoyEnChile(instante),
    urlInscripcion: texto(propiedad(datos, 'init_point')) ?? null,
  };
}

/** El día de Chile de una fecha con hora (ISO), o `null` si falta o no se entiende. */
function diaDeChile(valor: unknown): FechaISO | null {
  const escrita = texto(valor);
  const instante = escrita === undefined ? undefined : new Date(escrita);
  return instante === undefined || Number.isNaN(instante.getTime()) ? null : hoyEnChile(instante);
}

interface CargoLeido {
  /** El id del cargo mismo (authorized payment); `null` si no lo dice. */
  id: string | null;
  suscripcionId: string | null;
  pagoId: string;
  /** El último día en que el cargo se tocó (para no pedir el pago de cargos viejos); `null` si no dice. */
  fecha: FechaISO | null;
}

/**
 * Cargo de una suscripción (authorized_payment): de qué suscripción es y qué pago lo respalda.
 * PROVISIONAL: sale de la documentación de Mercado Pago, no de un cargo real. Se confirma con la
 * prueba real pequeña (dos cargos de $950). Este y `pagoDelCargo` son los únicos lugares que leen
 * esos campos. El estado del cargo (`scheduled`, `recycling`...) no se usa: un cargo solo vale
 * si el pago que lo respalda está aprobado en `/v1/payments`.
 */
function leerCargo(datos: unknown): CargoLeido | null {
  const pagoId =
    texto(propiedad(propiedad(datos, 'payment'), 'id')) ?? texto(propiedad(datos, 'payment_id'));
  if (!pagoId) return null;
  const fechas = ['last_modified', 'date_created', 'debit_date']
    .map((campo) => diaDeChile(propiedad(datos, campo)))
    .filter((dia): dia is FechaISO => dia !== null);
  return {
    id: texto(propiedad(datos, 'id')) ?? null,
    suscripcionId: texto(propiedad(datos, 'preapproval_id')) ?? null,
    pagoId,
    // La más nueva (son AAAA-MM-DD: se comparan como texto).
    fecha: fechas.reduce<FechaISO | null>(
      (ultima, dia) => (ultima === null || dia > ultima ? dia : ultima),
      null,
    ),
  };
}

/** El cargo de un resultado de la búsqueda, salvo que no se entienda o sea anterior a `desde`. */
function cargoDesde(resultado: unknown, desde: FechaISO | undefined): CargoLeido[] {
  const cargo = leerCargo(resultado);
  if (!cargo) return [];
  // Un cargo que no dice cuándo fue se revisa igual: peor es dejar uno sin aplicar.
  const viejo = desde !== undefined && cargo.fecha !== null && cargo.fecha < desde;
  return viejo ? [] : [cargo];
}

export class MercadoPago implements ProveedorPagos {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly peticion: typeof fetch;
  private readonly ahora: () => Date;
  private readonly esperaMs: number;

  constructor(opciones: OpcionesMercadoPago) {
    this.clientId = opciones.clientId;
    this.clientSecret = opciones.clientSecret;
    this.peticion = opciones.fetch ?? fetch;
    this.ahora = opciones.ahora ?? (() => new Date());
    this.esperaMs = opciones.esperaMs ?? ESPERA_MERCADO_PAGO_MS;
  }

  urlAutorizacion(state: string, urlRetorno: string): string {
    const parametros = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      platform_id: 'mp',
      state,
      redirect_uri: urlRetorno,
    });
    return `${AUTORIZACION}?${parametros.toString()}`;
  }

  canjearCodigo(code: string, urlRetorno: string): Promise<TokensCuenta> {
    return this.pedirTokens({
      grant_type: 'authorization_code',
      code,
      redirect_uri: urlRetorno,
    });
  }

  renovar(refreshToken: string): Promise<TokensCuenta> {
    return this.pedirTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async crearPreferencia(
    token: string,
    datos: DatosPreferencia,
  ): Promise<{ preferenciaId: string; urlPago: string }> {
    const respuesta = await this.llamar('POST', '/checkout/preferences', {
      token,
      // Sin `payer`: el socio se identifica al pagar, Corexa no le manda sus datos.
      cuerpo: {
        items: [{ title: datos.titulo, quantity: 1, unit_price: datos.monto, currency_id: 'CLP' }],
        external_reference: datos.referencia,
        notification_url: datos.urlAviso,
        back_urls: {
          success: datos.urlVuelta,
          pending: datos.urlVuelta,
          failure: datos.urlVuelta,
        },
        auto_return: 'approved',
        binary_mode: true,
        expires: true,
        expiration_date_to: datos.expiraEn.toISOString(),
        payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
      },
    });
    const cuerpo = exigirExito(respuesta);
    const preferenciaId = texto(propiedad(cuerpo, 'id'));
    const urlPago = texto(propiedad(cuerpo, 'init_point'));
    if (!preferenciaId || !urlPago) throw new ErrorProveedorPagos(false);
    return { preferenciaId, urlPago };
  }

  async consultarPago(token: string, pagoId: string): Promise<PagoProveedor | null> {
    const respuesta = await this.llamar('GET', `/v1/payments/${encodeURIComponent(pagoId)}`, {
      token,
    });
    if (!('fallo' in respuesta) && respuesta.estado === 404) return null;
    return traducirPago(exigirExito(respuesta));
  }

  async buscarPorReferencia(token: string, referencia: string): Promise<PagoProveedor[]> {
    const parametros = new URLSearchParams({ external_reference: referencia });
    const respuesta = await this.llamar('GET', `/v1/payments/search?${parametros.toString()}`, {
      token,
    });
    const resultados = propiedad(exigirExito(respuesta), 'results');
    if (!Array.isArray(resultados)) throw new ErrorProveedorPagos(false);
    return resultados.map(traducirPago);
  }

  async crearSuscripcion(
    token: string,
    datos: DatosSuscripcionProveedor,
  ): Promise<{ suscripcionId: string; urlInscripcion: string }> {
    const respuesta = await this.llamar('POST', '/preapproval', {
      token,
      // Sin plan ni tarjeta: el socio inscribe la tarjeta en el enlace de Mercado Pago. Un
      // `start_date` futuro es el periodo de gracia: el primer cargo cae ese día.
      cuerpo: {
        reason: datos.titulo,
        external_reference: datos.referencia,
        payer_email: datos.correoPagador,
        back_url: datos.urlVuelta,
        status: 'pending',
        auto_recurring: {
          frequency: datos.periodoMeses,
          frequency_type: 'months',
          transaction_amount: datos.monto,
          currency_id: 'CLP',
          start_date: mediodiaEnChile(datos.inicio),
        },
      },
    });
    const cuerpo = exigirExito(respuesta);
    const suscripcionId = texto(propiedad(cuerpo, 'id'));
    const urlInscripcion = texto(propiedad(cuerpo, 'init_point'));
    if (!suscripcionId || !urlInscripcion) throw new ErrorProveedorPagos(false);
    return { suscripcionId, urlInscripcion };
  }

  async consultarSuscripcion(token: string, id: string): Promise<SuscripcionProveedor | null> {
    const respuesta = await this.llamar('GET', `/preapproval/${encodeURIComponent(id)}`, { token });
    if (!('fallo' in respuesta) && respuesta.estado === 404) return null;
    return traducirSuscripcion(exigirExito(respuesta));
  }

  async actualizarSuscripcion(
    token: string,
    id: string,
    cambio: CambioSuscripcion,
  ): Promise<SuscripcionProveedor> {
    const respuesta = await this.llamar('PUT', `/preapproval/${encodeURIComponent(id)}`, {
      token,
      cuerpo: {
        ...(cambio.monto === undefined
          ? {}
          : { auto_recurring: { transaction_amount: cambio.monto } }),
        ...(cambio.estado === undefined
          ? {}
          : { status: ESTADO_SUSCRIPCION_PEDIDO[cambio.estado] }),
      },
    });
    exigirExito(respuesta);
    // Mercado Pago responde 200 aunque ignore el cambio: solo vale lo que se lee después.
    return exigirCambioAplicado(await this.consultarSuscripcion(token, id), cambio);
  }

  async consultarCargo(token: string, cargoId: string): Promise<PagoProveedor | null> {
    const respuesta = await this.llamar(
      'GET',
      `/authorized_payments/${encodeURIComponent(cargoId)}`,
      { token },
    );
    if (!('fallo' in respuesta) && respuesta.estado === 404) return null;
    const cargo = leerCargo(exigirExito(respuesta));
    // Sin suscripción no se puede ligar a nada de Corexa.
    if (!cargo?.suscripcionId) return null;
    return this.pagoDelCargo(token, cargo, cargo.suscripcionId);
  }

  async buscarCargos(
    token: string,
    suscripcionId: string,
    desde?: FechaISO,
    omitir?: ReadonlySet<string>,
  ): Promise<PagoProveedor[]> {
    const cargos = await this.listarCargos(token, suscripcionId, desde);
    const pagos: PagoProveedor[] = [];
    for (const cargo of cargos) {
      // Un pago ya anotado que no necesita otra lectura no se vuelve a pedir.
      if (omitir?.has(cargo.pagoId) === true) continue;
      const pago = await this.pagoDelCargo(token, cargo, cargo.suscripcionId ?? suscripcionId);
      if (pago) pagos.push(pago);
    }
    return pagos;
  }

  /** Todos los cargos de una suscripción (desde una fecha, si se da), página por página. */
  private async listarCargos(
    token: string,
    suscripcionId: string,
    desde: FechaISO | undefined,
  ): Promise<CargoLeido[]> {
    const cargos: CargoLeido[] = [];
    let leidos = 0;
    for (let pagina = 0; pagina < MAX_PAGINAS_CARGOS; pagina += 1) {
      const { resultados, total } = await this.paginaDeCargos(token, suscripcionId, leidos);
      cargos.push(...resultados.flatMap((resultado) => cargoDesde(resultado, desde)));
      leidos += resultados.length;
      if (resultados.length === 0 || leidos >= (total ?? leidos)) return cargos;
    }
    // Una lista parcial pasaría por completa: mejor fallar y reintentar.
    throw new ErrorProveedorPagos(true);
  }

  private async paginaDeCargos(
    token: string,
    suscripcionId: string,
    leidos: number,
  ): Promise<{ resultados: unknown[]; total: number | undefined }> {
    const parametros = new URLSearchParams({ preapproval_id: suscripcionId });
    if (leidos > 0) parametros.set('offset', String(leidos));
    const respuesta = await this.llamar(
      'GET',
      `/authorized_payments/search?${parametros.toString()}`,
      { token },
    );
    const cuerpo = exigirExito(respuesta);
    const resultados = propiedad(cuerpo, 'results');
    if (!Array.isArray(resultados)) throw new ErrorProveedorPagos(false);
    return { resultados, total: numero(propiedad(propiedad(cuerpo, 'paging'), 'total')) };
  }

  /**
   * El pago que respalda un cargo, ligado a la suscripción que dice el cargo. PROVISIONAL, igual que
   * `leerCargo`: la documentación no dice cómo se liga un pago a su suscripción, así que el pago
   * se pide a `/v1/payments` y la suscripción sale del cargo.
   */
  private async pagoDelCargo(
    token: string,
    cargo: CargoLeido,
    suscripcionId: string | null,
  ): Promise<PagoProveedor | null> {
    const pago = await this.consultarPago(token, cargo.pagoId);
    return pago && { ...pago, suscripcionId, cargoId: cargo.id };
  }

  private async pedirTokens(cuerpo: Record<string, string>): Promise<TokensCuenta> {
    // El canje de OAuth se autentica con client_id y client_secret, no con Bearer.
    const respuesta = await this.llamar('POST', '/oauth/token', {
      cuerpo: { client_id: this.clientId, client_secret: this.clientSecret, ...cuerpo },
    });
    const datos = exigirExito(respuesta);
    const accessToken = texto(propiedad(datos, 'access_token'));
    const refreshToken = texto(propiedad(datos, 'refresh_token'));
    const expiraEnSegundos = numero(propiedad(datos, 'expires_in'));
    const vendedorId = texto(propiedad(datos, 'user_id'));
    if (!accessToken || !refreshToken || expiraEnSegundos === undefined || !vendedorId) {
      throw new ErrorProveedorPagos(false);
    }
    return {
      accessToken,
      refreshToken,
      expiraEn: new Date(this.ahora().getTime() + expiraEnSegundos * 1000),
      vendedorId,
    };
  }

  /**
   * Llamada con plazo máximo, como `publicarJson`. No devuelve el error original: podría llevar el
   * token o datos del socio a los registros.
   */
  private async llamar(
    metodo: 'GET' | 'POST' | 'PUT',
    ruta: string,
    opciones: { token?: string; cuerpo?: unknown },
  ): Promise<RespuestaProveedor> {
    const senal = AbortSignal.timeout(this.esperaMs);
    try {
      const respuesta = await this.peticion(`${API}${ruta}`, {
        method: metodo,
        headers: {
          accept: 'application/json',
          ...(opciones.token === undefined ? {} : { authorization: `Bearer ${opciones.token}` }),
          ...(opciones.cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(opciones.cuerpo === undefined ? {} : { body: JSON.stringify(opciones.cuerpo) }),
        signal: senal,
      });
      const datos: unknown = await respuesta.json().catch(() => null);
      return { estado: respuesta.status, datos };
    } catch {
      return { fallo: senal.aborted ? 'sin_tiempo' : 'sin_conexion' };
    }
  }
}
