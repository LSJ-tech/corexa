import type { Config } from '../../config/env.js';
import { ProveedorPagosFake } from './fake.js';
import { MercadoPago } from './mercado-pago.js';
import type { ProveedorPagos } from './proveedor.js';

/**
 * `apagado`: sin cobro en línea (`null`). `fake`: simulado, para desarrollo y E2E. `real`: Mercado
 * Pago; la configuración ya exige sus credenciales en ese modo.
 */
export function crearProveedorPagos(config: Config): ProveedorPagos | null {
  switch (config.PAGOS_MODO) {
    case 'apagado':
      return null;
    case 'fake':
      return new ProveedorPagosFake();
    case 'real':
      return new MercadoPago({
        clientId: config.MP_CLIENT_ID ?? '',
        clientSecret: config.MP_CLIENT_SECRET ?? '',
      });
  }
}
