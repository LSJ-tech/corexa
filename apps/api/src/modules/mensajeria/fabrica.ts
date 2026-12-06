import { ErrorConfiguracion, type Config } from '../../config/env.js';
import { crearCanalPush } from '../avisos/fabrica.js';
import type { CanalPush } from '../avisos/canal-push.js';
import type { CanalCorreo, CanalMensajeria } from './canal.js';
import { CanalFake } from './fake.js';
import { ResendCorreo } from './resend.js';
import { WhatsAppCloudApi } from './whatsapp.js';

export interface Canales {
  /** null si WhatsApp está apagado. */
  whatsapp: CanalMensajeria | null;
  correo: CanalCorreo;
  /** Avisos al celular del administrador (Web Push). */
  push: CanalPush;
  /**
   * Protección de CORREO_SOLO_A. Quien envía debe consultarla antes de usar `correo` y,
   * si la dirección no está permitida, dejar el aviso como omitido.
   */
  correoPermitido: (destino: string) => boolean;
}

function exigir(valor: string | undefined, variable: string): string {
  if (valor === undefined) throw new ErrorConfiguracion(`Falta la variable ${variable}.`);
  return valor;
}

function canalCorreo(config: Config): CanalCorreo {
  if (config.CORREO_MODO === 'fake') return new CanalFake('correo');
  return new ResendCorreo({
    apiKey: exigir(config.RESEND_API_KEY, 'RESEND_API_KEY'),
    remitente: exigir(config.CORREO_REMITENTE, 'CORREO_REMITENTE'),
  });
}

function canalWhatsapp(config: Config): CanalMensajeria | null {
  if (config.WHATSAPP_MODO === 'apagado') return null;
  if (config.WHATSAPP_MODO === 'fake') return new CanalFake('whatsapp');
  return new WhatsAppCloudApi({
    token: exigir(config.WHATSAPP_TOKEN, 'WHATSAPP_TOKEN'),
    phoneNumberId: exigir(config.WHATSAPP_PHONE_NUMBER_ID, 'WHATSAPP_PHONE_NUMBER_ID'),
    version: exigir(config.WHATSAPP_API_VERSION, 'WHATSAPP_API_VERSION'),
  });
}

export function crearCanales(config: Config): Canales {
  const soloA = config.CORREO_SOLO_A;
  return {
    whatsapp: canalWhatsapp(config),
    correo: canalCorreo(config),
    push: crearCanalPush(config),
    correoPermitido: (destino) =>
      soloA === undefined || soloA.includes(destino.trim().toLowerCase()),
  };
}
