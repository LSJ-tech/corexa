import { contenidoQr } from '@corexa/shared';
import QRCode from 'qrcode';
import type { BajaCorreo, CorreoSimple } from '../mensajeria/canal.js';
import { boton, carnet, nota, paginaCorreo } from '../mensajeria/diseno.js';

/** Nombre con que el HTML del correo referencia la imagen adjunta. */
const ID_IMAGEN = 'codigo-qr';

export const INSTRUCCIONES_QR =
  'Muestra este código QR a la tablet de la entrada para registrar tu ingreso. Es personal: no lo compartas.';

export interface DatosCorreoQr {
  email: string;
  codigo: string;
  asunto: string;
  /** El texto plano, párrafo por párrafo. */
  parrafos: string[];
  claveIdempotencia: string;
  baja: BajaCorreo;
  /** Con Mi carnet encendido: suma el botón para abrirlo y su dirección en el texto. */
  enlaceCarnet?: string;
  /** Lo que muestra el diseño. */
  carnet: {
    gimnasio: string;
    nombre: string;
    titular: string;
    bajada: string;
    datos?: [rotulo: string, valor: string][];
  };
}

/** Correo con el carnet del socio: su QR va incrustado y adjunto. */
export async function correoConQr(datos: DatosCorreoQr): Promise<CorreoSimple> {
  const png = await QRCode.toBuffer(contenidoQr(datos.codigo), {
    width: 400,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
  const { gimnasio, titular, bajada } = datos.carnet;
  const { enlaceCarnet } = datos;
  const conEnlace =
    enlaceCarnet === undefined
      ? { parrafos: [], botones: [] }
      : {
          parrafos: [`Abrir mi carnet: ${enlaceCarnet}`],
          botones: [boton('Abrir mi carnet', enlaceCarnet)],
        };
  return {
    destino: datos.email,
    asunto: datos.asunto,
    texto: [...datos.parrafos, ...conEnlace.parrafos].join('\n\n'),
    html: paginaCorreo(
      { gimnasio, titular, bajada },
      [
        carnet({ ...datos.carnet, idImagen: ID_IMAGEN }),
        ...conEnlace.botones,
        nota(INSTRUCCIONES_QR),
      ],
      datos.baja,
    ),
    baja: datos.baja,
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
