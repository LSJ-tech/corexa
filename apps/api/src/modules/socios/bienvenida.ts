import { formatearFecha, hoyEnChile, type FechaISO } from '@corexa/shared';
import type { Canales } from '../mensajeria/fabrica.js';

export interface BienvenidaSocio {
  socioId: string;
  nombre: string;
  email: string;
  gimnasio: string;
  plan: string;
  vencimiento: FechaISO;
}

/**
 * Bienvenida al socio recién inscrito a mano (no en la importación, para no disparar cientos de
 * correos de golpe). Quien llama ya comprobó que aceptó correo (Ley 21.719). Devuelve false si
 * el envío falló, para dejar constancia sin datos personales.
 */
export async function enviarBienvenidaSocio(
  canales: Canales,
  datos: BienvenidaSocio,
): Promise<boolean> {
  if (!canales.correoPermitido(datos.email)) return true;
  const estado = datos.vencimiento < hoyEnChile() ? 'venció el' : 'está vigente hasta el';
  const resultado = await canales.correo.enviarCorreo({
    destino: datos.email,
    asunto: `Te damos la bienvenida a ${datos.gimnasio}`,
    texto:
      `Hola ${datos.nombre}, te damos la bienvenida a ${datos.gimnasio}. ` +
      `Tu plan ${datos.plan} ${estado} ${formatearFecha(datos.vencimiento)}. ¡Te esperamos!`,
    claveIdempotencia: `bienvenida-socio:${datos.socioId}`,
  });
  return resultado.ok;
}
