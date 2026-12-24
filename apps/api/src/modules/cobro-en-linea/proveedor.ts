/**
 * Cobro en línea. La lógica de negocio usa `ProveedorPagos` y no sabe nada de Mercado Pago:
 * solo `mercado-pago.ts` conoce sus nombres de campos y rutas.
 */

import type { FechaISO } from '@corexa/shared';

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
  /** La suscripción que originó este cargo, o `null` si fue un pago suelto. */
  suscripcionId: string | null;
  /**
   * El cargo (authorized payment) que respalda este pago. Un reintento puede dar más de un pago
   * para el mismo cargo. Solo viene cuando el pago se leyó por su cargo.
   */
  cargoId?: string | null;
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

export type EstadoSuscripcionProveedor = 'pendiente' | 'activa' | 'pausada' | 'cancelada' | 'otro';

export interface DatosSuscripcionProveedor {
  referencia: string;
  titulo: string;
  /** Pesos chilenos enteros por periodo. */
  monto: number;
  periodoMeses: number;
  /** Día del primer cargo (fecha chilena). */
  inicio: FechaISO;
  correoPagador: string;
  urlAviso: string;
  urlVuelta: string;
}

export interface SuscripcionProveedor {
  id: string;
  estado: EstadoSuscripcionProveedor;
  monto: number;
  referencia: string | null;
  vendedorId: string | null;
  proximoCargo: FechaISO | null;
  /** Dónde el socio inscribe su tarjeta (`init_point`); `null` si el proveedor no lo entrega. */
  urlInscripcion: string | null;
}

/** Lo que Corexa puede pedir cambiar de una suscripción ya creada. */
export interface CambioSuscripcion {
  monto?: number;
  estado?: 'activa' | 'pausada' | 'cancelada';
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
  crearSuscripcion(
    token: string,
    datos: DatosSuscripcionProveedor,
  ): Promise<{ suscripcionId: string; urlInscripcion: string }>;
  /** `null` si el proveedor no conoce esa suscripción. */
  consultarSuscripcion(token: string, id: string): Promise<SuscripcionProveedor | null>;
  /**
   * Cambia el monto o el estado y devuelve la suscripción tal como la lee el proveedor después. Si
   * esa lectura no muestra el cambio pedido (el proveedor puede responder "ok" y no aplicarlo),
   * lanza un `ErrorProveedorPagos` transitorio.
   */
  actualizarSuscripcion(
    token: string,
    id: string,
    cambio: CambioSuscripcion,
  ): Promise<SuscripcionProveedor>;
  /** El aviso de un cargo de suscripción, convertido en el pago que lo respalda. */
  consultarCargo(token: string, cargoId: string): Promise<PagoProveedor | null>;
  /**
   * Los cargos de una suscripción como pagos. Con `desde` solo los tocados ese día o después
   * (un cargo sin fecha se incluye siempre): no hace falta pedir el pago de cargos de hace meses.
   * `omitir`: números de pago que Corexa ya tiene anotados y no necesitan otra lectura; no se piden
   * (cada pago es una llamada aparte a Mercado Pago).
   */
  buscarCargos(
    token: string,
    suscripcionId: string,
    desde?: FechaISO,
    omitir?: ReadonlySet<string>,
  ): Promise<PagoProveedor[]>;
}

/**
 * Falla del proveedor. El mensaje es fijo y no hay `cause`: la respuesta cruda o el error original
 * podrían llevar tokens o datos del socio a los registros.
 */
export class ErrorProveedorPagos extends Error {
  override name = 'ErrorProveedorPagos';

  /**
   * `true`: límite de uso, caída o falta de conexión; repetir más tarde puede funcionar.
   * `mensaje` solo admite textos fijos de Corexa, nunca datos que vengan del proveedor.
   */
  constructor(
    readonly transitorio: boolean,
    mensaje?: string,
  ) {
    super(
      mensaje ??
        (transitorio
          ? 'El proveedor de pagos no respondió; se puede reintentar.'
          : 'El proveedor de pagos rechazó la solicitud.'),
    );
  }
}

const ESTADO_PEDIDO: Record<
  NonNullable<CambioSuscripcion['estado']>,
  EstadoSuscripcionProveedor
> = { activa: 'activa', pausada: 'pausada', cancelada: 'cancelada' };

/**
 * Comprueba que la suscripción leída después de un cambio muestre lo pedido. Devuelve la lectura;
 * si no la hay o no coincide, lanza un error transitorio: el cambio no quedó y hay que reintentar
 * o revisar.
 */
export function exigirCambioAplicado(
  leida: SuscripcionProveedor | null,
  cambio: CambioSuscripcion,
): SuscripcionProveedor {
  const aplicado =
    leida !== null &&
    (cambio.monto === undefined || leida.monto === cambio.monto) &&
    (cambio.estado === undefined || leida.estado === ESTADO_PEDIDO[cambio.estado]);
  if (!aplicado) {
    throw new ErrorProveedorPagos(
      true,
      'Mercado Pago ignoró el cambio de la suscripción: al leerla de nuevo no quedó aplicado.',
    );
  }
  return leida;
}
