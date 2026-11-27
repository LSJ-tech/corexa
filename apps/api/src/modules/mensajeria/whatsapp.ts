import { textoPlantilla } from '@corexa/shared';
import {
  esExito,
  propiedad,
  publicarJson,
  type CanalMensajeria,
  type MensajeSaliente,
  type ResultadoEnvio,
} from './canal.js';

const IDIOMA_PLANTILLAS = 'es';

/**
 * WhatsApp Cloud API oficial, solo con plantillas aprobadas en Meta. No tiene clave de
 * idempotencia: si no se sabe si el mensaje salió (red, plazo o error 5xx), no se
 * reintenta. Solo el límite de envíos (429) asegura que no salió.
 */
export class WhatsAppCloudApi implements CanalMensajeria {
  readonly canal = 'whatsapp';

  constructor(
    private readonly opciones: {
      token: string;
      phoneNumberId: string;
      version: string;
      fetch?: typeof fetch | undefined;
      esperaMs?: number | undefined;
    },
  ) {}

  async enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio> {
    try {
      // Solo valida las variables: Meta arma el texto con su plantilla aprobada.
      textoPlantilla(mensaje.plantilla, mensaje.variables);
    } catch {
      return { ok: false, error: 'Variables de la plantilla incompletas', reintentable: false };
    }

    const { version, phoneNumberId } = this.opciones;
    const respuesta = await publicarJson({
      fetch: this.opciones.fetch ?? fetch,
      url: `https://graph.facebook.com/${version}/${phoneNumberId}/messages`,
      token: this.opciones.token,
      cuerpo: {
        messaging_product: 'whatsapp',
        to: mensaje.destino.replace('+', ''),
        type: 'template',
        template: {
          name: mensaje.plantilla,
          language: { code: IDIOMA_PLANTILLAS },
          components: [
            { type: 'body', parameters: mensaje.variables.map((text) => ({ type: 'text', text })) },
          ],
        },
      },
      esperaMs: this.opciones.esperaMs,
    });

    if ('fallo' in respuesta) {
      const error =
        respuesta.fallo === 'sin_tiempo'
          ? 'WhatsApp no respondió a tiempo'
          : 'No se pudo conectar con WhatsApp';
      return { ok: false, error, reintentable: false, incierto: true };
    }

    const { estado, datos } = respuesta;
    if (esExito(estado)) {
      const mensajes = propiedad(datos, 'messages');
      const id = Array.isArray(mensajes) ? propiedad(mensajes[0], 'id') : undefined;
      return typeof id === 'string' && id !== ''
        ? { ok: true, proveedorId: id }
        : {
            ok: false,
            error: 'WhatsApp respondió sin identificador',
            reintentable: false,
            incierto: true,
          };
    }

    // Solo el código numérico: el detalle de Meta puede traer el teléfono.
    const codigo = propiedad(propiedad(datos, 'error'), 'code');
    const detalle = typeof codigo === 'number' ? ` (${codigo})` : '';
    return {
      ok: false,
      error: `WhatsApp respondió ${estado}${detalle}`,
      reintentable: estado === 429,
      ...(estado >= 500 ? { incierto: true } : {}),
    };
  }
}
