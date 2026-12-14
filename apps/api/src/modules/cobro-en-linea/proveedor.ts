/**
 * Cobro en línea. La lógica de negocio usa `ProveedorPagos` y no sabe nada de Mercado Pago:
 * solo `mercado-pago.ts` conoce sus nombres de campos y rutas.
 */

export interface TokensCuenta {
  accessToken: string;
  refreshToken: string;
  expiraEn: Date;
  /** Cuenta de Mercado Pago del gimnasio (el "vendedor"), siempre como texto. */
  vendedorId: string;
}

export type EstadoPagoProveedor =
  'aprobado' | 'pendiente' | 'rechazado' | 'devuelto' | 'contracargo' | 'otro';

export interface PagoProveedor {
  id: string;
  estado: EstadoPagoProveedor;
  /** Pesos chilenos enteros. */
  monto: number;
  moneda: string;
  /** El id del cobro de Corexa, si el pago lo trae. */
  referencia: string | null;
  vendedorId: string;
}

export interface DatosPreferencia {
  referencia: string;
  titulo: string;
  monto: number;
  expiraEn: Date;
  /** A dónde avisa el proveedor cuando cambia un pago. */
  urlAviso: string;
  /** A dónde vuelve el socio después de pagar. */
  urlVuelta: string;
}

export interface ProveedorPagos {
  urlAutorizacion(state: string, urlRetorno: string): string;
  canjearCodigo(code: string, urlRetorno: string): Promise<TokensCuenta>;
  renovar(refreshToken: string): Promise<TokensCuenta>;
  crearPreferencia(
    token: string,
    datos: DatosPreferencia,
  ): Promise<{ preferenciaId: string; urlPago: string }>;
  /** `null` si el proveedor no conoce ese pago. */
  consultarPago(token: string, pagoId: string): Promise<PagoProveedor | null>;
  buscarPorReferencia(token: string, referencia: string): Promise<PagoProveedor[]>;
}

/**
 * Falla del proveedor. El mensaje es fijo y no hay `cause`: la respuesta cruda o el error original
 * podrían llevar tokens o datos del socio a los registros.
 */
export class ErrorProveedorPagos extends Error {
  override name = 'ErrorProveedorPagos';

  /** `true`: límite de uso, caída o falta de conexión; repetir más tarde puede funcionar. */
  constructor(readonly transitorio: boolean) {
    super(
      transitorio
        ? 'El proveedor de pagos no respondió; se puede reintentar.'
        : 'El proveedor de pagos rechazó la solicitud.',
    );
  }
}
