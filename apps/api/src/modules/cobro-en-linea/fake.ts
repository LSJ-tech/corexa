import {
  ErrorProveedorPagos,
  type DatosPreferencia,
  type PagoProveedor,
  type ProveedorPagos,
  type TokensCuenta,
} from './proveedor.js';

export interface PreferenciaGuardada extends DatosPreferencia {
  preferenciaId: string;
}

/**
 * Proveedor de pagos simulado, determinista y en memoria. Sirve para desarrollo, E2E y tests:
 * nunca sale a internet. Los tests guían el "pago" con `aprobar`, `devolver` y `fallarProximo`.
 */
export class ProveedorPagosFake implements ProveedorPagos {
  /** Cuenta de Mercado Pago que "conecta" cualquier gimnasio. */
  vendedorId = '111';
  readonly preferencias: PreferenciaGuardada[] = [];
  private readonly pagos = new Map<string, PagoProveedor>();
  private falla: { transitorio: boolean } | undefined;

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
    return this.conFalla(() => this.pagos.get(pagoId) ?? null);
  }

  buscarPorReferencia(_token: string, referencia: string): Promise<PagoProveedor[]> {
    return this.conFalla(() =>
      [...this.pagos.values()].filter((pago) => pago.referencia === referencia),
    );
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
    return Promise.resolve(accion());
  }
}
