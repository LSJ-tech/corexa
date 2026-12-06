import { createECDH } from 'node:crypto';
import { sendNotification, WebPushError, type RequestOptions } from 'web-push';
import { ErrorConfiguracion } from '../../config/env.js';
import type {
  AvisoPush,
  CanalPush,
  DestinoPush,
  OpcionesPush,
  ResultadoPush,
} from './canal-push.js';

const TIEMPO_MAXIMO_MS = 10_000;

/**
 * Comprueba al arrancar que la clave privada corresponde a la pública. Si no, los aparatos se
 * suscriben bien (con la pública) pero cada envío falla y nadie recibe nada. El error nunca
 * incluye las claves.
 */
export function validarClavesVapid(clavePublica: string, clavePrivada: string): void {
  const publica = Buffer.from(clavePublica, 'base64url');
  const privada = Buffer.from(clavePrivada, 'base64url');
  if (publica.length !== 65 || publica[0] !== 4) {
    throw new ErrorConfiguracion('VAPID_PUBLIC_KEY no es una clave pública VAPID válida.');
  }
  if (privada.length !== 32) {
    throw new ErrorConfiguracion('VAPID_PRIVATE_KEY no es una clave privada VAPID válida.');
  }
  let derivada: Buffer;
  try {
    const curva = createECDH('prime256v1');
    curva.setPrivateKey(privada);
    derivada = curva.getPublicKey();
  } catch {
    throw new ErrorConfiguracion('VAPID_PRIVATE_KEY no es una clave privada VAPID válida.');
  }
  if (!derivada.equals(publica)) {
    throw new ErrorConfiguracion('VAPID_PRIVATE_KEY no corresponde a VAPID_PUBLIC_KEY.');
  }
}

type EnviarWebPush = (
  suscripcion: { endpoint: string; keys: { p256dh: string; auth: string } },
  carga: string,
  opciones: RequestOptions,
) => Promise<unknown>;

export interface OpcionesWebPush {
  clavePublica: string;
  clavePrivada: string;
  /** "mailto:..." o "https://...". */
  contacto: string;
  /** Solo para tests: reemplaza la librería. */
  enviar?: EnviarWebPush;
}

/** Códigos con que un servicio de push dice que el aparato ya no recibe avisos. */
const CODIGOS_CADUCADA = new Set([404, 410]);

export class CanalWebPush implements CanalPush {
  readonly modo = 'real' as const;
  readonly clavePublica: string;
  private readonly clavePrivada: string;
  private readonly contacto: string;
  private readonly enviarWebPush: EnviarWebPush;

  constructor(opciones: OpcionesWebPush) {
    this.clavePublica = opciones.clavePublica;
    this.clavePrivada = opciones.clavePrivada;
    this.contacto = opciones.contacto;
    this.enviarWebPush = opciones.enviar ?? ((...argumentos) => sendNotification(...argumentos));
  }

  async enviar(
    destino: DestinoPush,
    aviso: AvisoPush,
    opciones: OpcionesPush,
  ): Promise<ResultadoPush> {
    try {
      await this.enviarWebPush(
        { endpoint: destino.endpoint, keys: { p256dh: destino.p256dh, auth: destino.auth } },
        JSON.stringify(aviso),
        {
          vapidDetails: {
            subject: this.contacto,
            publicKey: this.clavePublica,
            privateKey: this.clavePrivada,
          },
          TTL: opciones.vigenciaSegundos,
          urgency: opciones.urgencia,
          topic: aviso.etiqueta,
          timeout: TIEMPO_MAXIMO_MS,
        },
      );
      return { ok: true };
    } catch (error) {
      // Solo el código: el mensaje de la librería puede traer el endpoint del aparato.
      const codigo = error instanceof WebPushError ? error.statusCode : undefined;
      return {
        ok: false,
        caducada: codigo !== undefined && CODIGOS_CADUCADA.has(codigo),
        error:
          codigo === undefined
            ? 'sin respuesta del servicio de avisos'
            : `estado ${String(codigo)}`,
      };
    }
  }
}
