import {
  esEstadoTransitorio,
  esExito,
  propiedad,
  type RespuestaProveedor,
} from '../mensajeria/canal.js';
import {
  ErrorProveedorPagos,
  type DatosPreferencia,
  type EstadoPagoProveedor,
  type PagoProveedor,
  type ProveedorPagos,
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

/** Éxito → los datos; cualquier otra cosa, un error sin detalles de la respuesta. */
function exigirExito(respuesta: RespuestaProveedor): unknown {
  if ('fallo' in respuesta) throw new ErrorProveedorPagos(true);
  if (esExito(respuesta.estado)) return respuesta.datos;
  throw new ErrorProveedorPagos(esEstadoTransitorio(respuesta.estado));
}

function traducirPago(datos: unknown): PagoProveedor {
  const id = texto(propiedad(datos, 'id'));
  const status = texto(propiedad(datos, 'status'));
  const monto = numero(propiedad(datos, 'transaction_amount'));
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
  };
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
    metodo: 'GET' | 'POST',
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
