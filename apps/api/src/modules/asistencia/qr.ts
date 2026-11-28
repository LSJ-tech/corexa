import { contenidoQr } from '@corexa/shared';
import QRCode from 'qrcode';
import type { CorreoSimple } from '../mensajeria/canal.js';

/** Nombre con que el HTML del correo referencia la imagen adjunta. */
const ID_IMAGEN = 'codigo-qr';

/** El nombre lo escribe el usuario: va escapado dentro del HTML. */
function escapar(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export interface DatosCorreoQr {
  email: string;
  codigo: string;
  asunto: string;
  /** Párrafos antes de la imagen. */
  parrafos: string[];
  claveIdempotencia: string;
}

/** Correo con el QR del socio incrustado y adjunto. */
export async function correoConQr(datos: DatosCorreoQr): Promise<CorreoSimple> {
  const png = await QRCode.toBuffer(contenidoQr(datos.codigo), {
    width: 400,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
  const parrafos = datos.parrafos.map((p) => `<p>${escapar(p)}</p>`).join('');
  return {
    destino: datos.email,
    asunto: datos.asunto,
    texto: datos.parrafos.join('\n\n'),
    html: `${parrafos}<p><img src="cid:${ID_IMAGEN}" alt="Tu código QR de acceso" width="240" height="240"></p>`,
    adjuntos: [
      {
        nombre: 'codigo-qr.png',
        tipo: 'image/png',
        contenidoBase64: png.toString('base64'),
        idContenido: ID_IMAGEN,
      },
    ],
    claveIdempotencia: datos.claveIdempotencia,
  };
}

export const INSTRUCCIONES_QR =
  'Muestra este código QR a la tablet de la entrada para registrar tu ingreso. Es personal: no lo compartas.';
