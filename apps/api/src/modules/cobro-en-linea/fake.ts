import { hoyEnChile, type FechaISO } from '@corexa/shared';
import {
  ErrorProveedorPagos,
  exigirCambioAplicado,
  type CambioSuscripcion,
  type DatosPreferencia,
  type DatosSuscripcionProveedor,
  type EstadoPagoProveedor,
  type PagoProveedor,
  type ProveedorPagos,
  type SuscripcionProveedor,
  type TokensCuenta,
} from './proveedor.js';

const urlDeInscripcion = (suscripcionId: string): string =>
  `https://pago.simulado/suscripcion/${suscripcionId}`;

export interface PreferenciaGuardada extends DatosPreferencia {
  preferenciaId: string;
}

export interface SuscripcionGuardada extends Omit<SuscripcionProveedor, 'urlInscripcion'> {
  datos: DatosSuscripcionProveedor;
}

/**
 * Proveedor de pagos simulado, determinista y en memoria. Sirve para desarrollo, E2E y tests:
 * nunca sale a internet. Los tests guían el "pago" con `aprobar`, `devolver` y `fallarProximo`, y
 * los cargos de una suscripción con `simularCargo`. En un cargo simulado, el id del cargo
 * (`consultarCargo`) es el mismo id del pago.
 */
export class ProveedorPagosFake implements ProveedorPagos {
  /** Cuenta de Mercado Pago que "conecta" cualquier gimnasio. */
  vendedorId = '111';
  readonly preferencias: PreferenciaGuardada[] = [];
  private readonly pagos = new Map<string, PagoProveedor>();
  readonly suscripciones = new Map<string, SuscripcionGuardada>();
  /** Día en que se simuló cada cargo, por id de pago. */
  readonly fechasDeCargo = new Map<string, FechaISO>();
  private falla: { transitorio: boolean } | undefined;
  private ignorarCambio = false;

  urlAutorizacion(state: string, urlRetorno: string): string {
    const parametros = new URLSearchParams({ state, redirect_uri: urlRetorno });
    return `https://pago.simulado/autorizar?${parametros.toString()}`;
  }

  canjearCodigo(): Promise<TokensCuenta> {
    return this.conFalla(() => this.tokens());
  }

  renovar(): Promise<TokensCuenta> {
    return this.conFalla(() => this.tokens());
  }

  crearPreferencia(
    _token: string,
    datos: DatosPreferencia,
  ): Promise<{ preferenciaId: string; urlPago: string }> {
    return this.conFalla(() => {
      const preferenciaId = `pref-${String(this.preferencias.length + 1)}`;
      this.preferencias.push({ ...datos, preferenciaId });
      return { preferenciaId, urlPago: `https://pago.simulado/${preferenciaId}` };
    });
  }

  consultarPago(_token: string, pagoId: string): Promise<PagoProveedor | null> {
    return this.conFalla(() => this.comoPagoSuelto(this.pagos.get(pagoId)) ?? null);
  }

  buscarPorReferencia(_token: string, referencia: string): Promise<PagoProveedor[]> {
    return this.conFalla(() =>
      [...this.pagos.values()]
        .filter((pago) => pago.referencia === referencia)
        .map((pago) => this.comoPagoSuelto(pago) as PagoProveedor),
    );
  }

  crearSuscripcion(
    _token: string,
    datos: DatosSuscripcionProveedor,
  ): Promise<{ suscripcionId: string; urlInscripcion: string }> {
    return this.conFalla(() => {
      const suscripcionId = `susc-${String(this.suscripciones.size + 1)}`;
      this.suscripciones.set(suscripcionId, {
        id: suscripcionId,
        estado: 'pendiente',
        monto: datos.monto,
        referencia: datos.referencia,
        vendedorId: this.vendedorId,
        proximoCargo: datos.inicio,
        datos,
      });
      return {
        suscripcionId,
        urlInscripcion: urlDeInscripcion(suscripcionId),
      };
    });
  }

  consultarSuscripcion(_token: string, id: string): Promise<SuscripcionProveedor | null> {
    return this.conFalla(() => this.leerSuscripcion(id));
  }

  actualizarSuscripcion(
    _token: string,
    id: string,
    cambio: CambioSuscripcion,
  ): Promise<SuscripcionProveedor> {
    return this.conFalla(() => {
      const guardada = this.suscripciones.get(id);
      if (!guardada) throw new ErrorProveedorPagos(false);
      // Como Mercado Pago: el cambio "se acepta" aunque a veces no se aplique.
      if (this.ignorarCambio) {
        this.ignorarCambio = false;
      } else {
        if (cambio.monto !== undefined) guardada.monto = cambio.monto;
        if (cambio.estado !== undefined) guardada.estado = cambio.estado;
      }
      return exigirCambioAplicado(this.leerSuscripcion(id), cambio);
    });
  }

  consultarCargo(_token: string, cargoId: string): Promise<PagoProveedor | null> {
    return this.conFalla(() => {
      const pago = this.pagos.get(cargoId);
      return pago?.suscripcionId ? pago : null;
    });
  }

  buscarCargos(
    _token: string,
    suscripcionId: string,
    desde?: FechaISO,
    omitir?: ReadonlySet<string>,
  ): Promise<PagoProveedor[]> {
    return this.conFalla(() =>
      [...this.pagos.values()].filter((pago) => {
        if (pago.suscripcionId !== suscripcionId) return false;
        if (omitir?.has(pago.id) === true) return false;
        const dia = this.fechasDeCargo.get(pago.id);
        return desde === undefined || dia === undefined || dia >= desde;
      }),
    );
  }

  /** Mercado Pago cobra un periodo de la suscripción. Devuelve el pago del cargo. */
  simularCargo(
    suscripcionId: string,
    cargo: { estado: EstadoPagoProveedor; monto?: number; fecha?: FechaISO; cargoId?: string },
  ): PagoProveedor {
    const suscripcion = this.suscripciones.get(suscripcionId);
    if (!suscripcion) throw new Error(`No existe la suscripción ${suscripcionId}`);
    const pago: PagoProveedor = {
      id: String(900_000 + this.pagos.size + 1),
      estado: cargo.estado,
      monto: cargo.monto ?? suscripcion.monto,
      moneda: 'CLP',
      referencia: suscripcion.referencia,
      vendedorId: this.vendedorId,
      suscripcionId,
      // Cada cargo simulado es un cargo nuevo, salvo que se diga de qué cargo es (un reintento).
      cargoId: cargo.cargoId ?? `cargo-${String(900_000 + this.pagos.size + 1)}`,
    };
    this.pagos.set(pago.id, pago);
    this.fechasDeCargo.set(pago.id, cargo.fecha ?? hoyEnChile());
    return pago;
  }

  /**
   * El socio inscribió su tarjeta en la página del proveedor: la suscripción pendiente queda
   * activa. (Por la API real no se puede: `actualizarSuscripcion` no autoriza sin tarjeta.)
   */
  autorizar(suscripcionId: string): SuscripcionProveedor {
    const guardada = this.suscripciones.get(suscripcionId);
    if (!guardada) throw new Error(`No existe la suscripción ${suscripcionId}`);
    if (guardada.estado === 'pendiente') guardada.estado = 'activa';
    return this.leerSuscripcion(suscripcionId) as SuscripcionProveedor;
  }

  /** El próximo `actualizarSuscripcion` responde bien pero no cambia nada, como a veces Mercado Pago. */
  ignorarSiguienteCambio(): void {
    this.ignorarCambio = true;
  }

  /** El socio paga la preferencia con esa referencia. Devuelve el pago aprobado. */
  aprobar(referencia: string, cambios: Partial<PagoProveedor> = {}): PagoProveedor {
    const preferencia = this.preferencias.findLast((p) => p.referencia === referencia);
    if (!preferencia) throw new Error(`No hay preferencia para la referencia ${referencia}`);
    const pago: PagoProveedor = {
      id: String(900_000 + this.pagos.size + 1),
      estado: 'aprobado',
      monto: preferencia.monto,
      moneda: 'CLP',
      referencia,
      vendedorId: this.vendedorId,
      suscripcionId: null,
      ...cambios,
    };
    this.pagos.set(pago.id, pago);
    return pago;
  }

  /** Mercado Pago devolvió el dinero al socio. */
  devolver(pagoId: string): PagoProveedor {
    const pago = this.pagos.get(pagoId);
    if (!pago) throw new Error(`No existe el pago ${pagoId}`);
    const devuelto: PagoProveedor = { ...pago, estado: 'devuelto' };
    this.pagos.set(pagoId, devuelto);
    return devuelto;
  }

  /** El dueño de la tarjeta desconoció el cargo. */
  contracargar(pagoId: string): PagoProveedor {
    const pago: PagoProveedor = { ...this.devolver(pagoId), estado: 'contracargo' };
    this.pagos.set(pagoId, pago);
    return pago;
  }

  /** La próxima llamada al proveedor falla (solo esa). */
  fallarProximo(transitorio: boolean): void {
    this.falla = { transitorio };
  }

  /** Alias de `fallarProximo`: la próxima llamada al proveedor falla (solo esa). */
  fallarSiguiente(transitorio: boolean): void {
    this.fallarProximo(transitorio);
  }

  /** Como el real: consultar un pago a secas nunca dice de qué suscripción viene. */
  private comoPagoSuelto(pago: PagoProveedor | undefined): PagoProveedor | undefined {
    return pago && { ...pago, suscripcionId: null };
  }

  private leerSuscripcion(id: string): SuscripcionProveedor | null {
    const guardada = this.suscripciones.get(id);
    if (!guardada) return null;
    const { id: suscripcionId, estado, monto, referencia, vendedorId, proximoCargo } = guardada;
    return {
      id: suscripcionId,
      estado,
      monto,
      referencia,
      vendedorId,
      proximoCargo,
      urlInscripcion: urlDeInscripcion(suscripcionId),
    };
  }

  private tokens(): TokensCuenta {
    return {
      accessToken: 'token-simulado',
      refreshToken: 'refresh-simulado',
      expiraEn: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      vendedorId: this.vendedorId,
    };
  }

  private conFalla<T>(accion: () => T): Promise<T> {
    if (this.falla) {
      const { transitorio } = this.falla;
      this.falla = undefined;
      return Promise.reject(new ErrorProveedorPagos(transitorio));
    }
    try {
      return Promise.resolve(accion());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
