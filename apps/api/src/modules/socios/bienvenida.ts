import { formatearFecha, hoyEnChile, type FechaISO } from '@corexa/shared';
import { correoConQr, INSTRUCCIONES_QR } from '../asistencia/qr.js';
import type { Canales } from '../mensajeria/fabrica.js';

export interface BienvenidaSocio {
  socioId: string;
  nombre: string;
  email: string;
  gimnasio: string;
  plan: string;
  vencimiento: FechaISO;
  /** Código de acceso: el correo lleva su QR. */
  codigo: string;
}

/**
 * Bienvenida al socio recién inscrito a mano (no en la importación, para no disparar cientos de
 * correos de golpe), con su código QR de acceso. Quien llama ya comprobó que aceptó correo
 * (Ley 21.719). "omitido": la dirección no está permitida en este ambiente.
 */
export async function enviarBienvenidaSocio(
  canales: Canales,
  datos: BienvenidaSocio,
): Promise<'enviado' | 'omitido' | 'fallido'> {
  if (!canales.correoPermitido(datos.email)) return 'omitido';
  const estado = datos.vencimiento < hoyEnChile() ? 'venció el' : 'está vigente hasta el';
  const correo = await correoConQr({
    email: datos.email,
    codigo: datos.codigo,
    asunto: `Te damos la bienvenida a ${datos.gimnasio}`,
    parrafos: [
      `Hola ${datos.nombre}, te damos la bienvenida a ${datos.gimnasio}. ` +
        `Tu plan ${datos.plan} ${estado} ${formatearFecha(datos.vencimiento)}. ¡Te esperamos!`,
      INSTRUCCIONES_QR,
    ],
    claveIdempotencia: `bienvenida-socio:${datos.socioId}`,
  });
  const resultado = await canales.correo.enviarCorreo(correo);
  return resultado.ok ? 'enviado' : 'fallido';
}
