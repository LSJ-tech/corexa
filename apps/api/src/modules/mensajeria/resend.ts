import { asuntoPlantilla, textoPlantilla } from '@corexa/shared';
import {
  esEstadoTransitorio,
  esExito,
  propiedad,
  publicarJson,
  type BajaCorreo,
  type CanalCorreo,
  type CorreoSimple,
  type MensajeSaliente,
  type ResultadoEnvio,
} from './canal.js';
import { DEJAR_DE_RECIBIR, porQueLlega } from './diseno.js';
import { htmlDePlantilla } from './plantillas-correo.js';

const URL_RESEND = 'https://api.resend.com/emails';
/** Pie del texto plano; el HTML lo trae el diseño. */
const PIE_TEXTO = '\n\n—\nCorexa Gym, un producto de DevQuad · https://devquad.cl';
/** Otra petición con la misma clave de idempotencia sigue en curso. */
const EN_CURSO = 'concurrent_idempotent_requests';
const SIN_CUPO = new Set(['daily_quota_exceeded', 'monthly_quota_exceeded']);

const textoDeBaja = ({ gimnasio, pagina }: BajaCorreo) =>
  `\n\n${porQueLlega(gimnasio)}\n${DEJAR_DE_RECIBIR}: ${pagina}`;

/** La baja de un clic (RFC 8058): el botón propio de Gmail y otros programas. */
function cabecerasDeBaja(baja: BajaCorreo | undefined) {
  if (baja?.unClic === undefined) return {};
  return {
    headers: {
      'List-Unsubscribe': `<${baja.unClic}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

function cuerpoDelCorreo(correo: CorreoSimple, remitente: string) {
  const baja = correo.baja === undefined ? '' : textoDeBaja(correo.baja);
  const adjuntos = correo.adjuntos?.map((adjunto) => ({
    filename: adjunto.nombre,
    content: adjunto.contenidoBase64,
    content_type: adjunto.tipo,
    ...(adjunto.idContenido === undefined ? {} : { content_id: adjunto.idContenido }),
  }));
  return {
    from: remitente,
    to: [correo.destino],
    subject: correo.asunto,
    text: `${correo.texto}${baja}${PIE_TEXTO}`,
    ...cabecerasDeBaja(correo.baja),
    ...(correo.html === undefined ? {} : { html: correo.html }),
    ...(adjuntos === undefined ? {} : { attachments: adjuntos }),
  };
}

/**
 * Correo por la API HTTP de Resend (Render bloquea SMTP). La cabecera Idempotency-Key
 * hace seguro repetir un envío cuyo resultado se perdió.
 */
export class ResendCorreo implements CanalCorreo {
  readonly canal = 'correo';

  constructor(
    private readonly opciones: {
      apiKey: string;
      remitente: string;
      fetch?: typeof fetch;
      esperaMs?: number;
    },
  ) {}

  async enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio> {
    let texto: string;
    try {
      texto = textoPlantilla(mensaje.plantilla, mensaje.variables);
    } catch {
      return { ok: false, error: 'Variables de la plantilla incompletas', reintentable: false };
    }
    return this.enviarCorreo({
      destino: mensaje.destino,
      asunto: asuntoPlantilla(mensaje.plantilla),
      texto,
      html: htmlDePlantilla(
        mensaje.plantilla,
        mensaje.variables,
        mensaje.gimnasio,
        mensaje.urlPago,
        mensaje.baja,
      ),
      ...(mensaje.baja === undefined ? {} : { baja: mensaje.baja }),
      claveIdempotencia: mensaje.claveIdempotencia,
    });
  }

  async enviarCorreo(correo: CorreoSimple): Promise<ResultadoEnvio> {
    const respuesta = await publicarJson({
      fetch: this.opciones.fetch ?? fetch,
      url: URL_RESEND,
      token: this.opciones.apiKey,
      cabeceras: { 'idempotency-key': correo.claveIdempotencia },
      cuerpo: cuerpoDelCorreo(correo, this.opciones.remitente),
      esperaMs: this.opciones.esperaMs,
    });

    if ('fallo' in respuesta) {
      const error =
        respuesta.fallo === 'sin_tiempo'
          ? 'Resend no respondió a tiempo'
          : 'No se pudo conectar con Resend';
      return { ok: false, error, reintentable: true, incierto: true };
    }

    const { estado, datos } = respuesta;
    if (esExito(estado)) {
      const id = propiedad(datos, 'id');
      return typeof id === 'string' && id !== ''
        ? { ok: true, proveedorId: id }
        : {
            ok: false,
            error: 'Resend respondió sin identificador',
            reintentable: true,
            incierto: true,
          };
    }

    // Solo el código del error: el mensaje puede traer la dirección del destinatario.
    const nombre = propiedad(datos, 'name');
    const codigo = typeof nombre === 'string' && /^[a-z_]{1,64}$/.test(nombre) ? nombre : null;
    const detalle = codigo === null ? '' : ` (${codigo})`;
    // Con un 5xx, o con otra petición igual en curso, el correo pudo haber salido.
    const incierto = estado >= 500 || codigo === EN_CURSO;
    return {
      ok: false,
      error: `Resend respondió ${estado}${detalle}`,
      reintentable: esEstadoTransitorio(estado) || codigo === EN_CURSO,
      ...(incierto ? { incierto } : {}),
      ...(codigo !== null && SIN_CUPO.has(codigo) ? { sinCupo: true } : {}),
    };
  }
}
