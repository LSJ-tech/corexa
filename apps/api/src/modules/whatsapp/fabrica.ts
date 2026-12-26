import type { Config } from '../../config/env.js';
import { MetaWhatsapp } from './meta.js';
import type { ProveedorWhatsapp } from './proveedor.js';
import { ProveedorWhatsappSimulado } from './simulado.js';

/**
 * `apagado`: sin WhatsApp (`null`). `fake`: simulado, para desarrollo y E2E. `real`: Meta; la
 * configuración ya exige sus variables en ese modo.
 */
export function crearProveedorWhatsapp(config: Config): ProveedorWhatsapp | null {
  switch (config.WHATSAPP_MODO) {
    case 'apagado':
      return null;
    case 'fake':
      return new ProveedorWhatsappSimulado();
    case 'real':
      return new MetaWhatsapp({
        appId: config.META_APP_ID ?? '',
        appSecret: config.META_APP_SECRET ?? '',
        version: config.WHATSAPP_API_VERSION ?? '',
        appUrl: config.APP_URL,
      });
  }
}
