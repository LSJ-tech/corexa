import { formatearFecha, hoyEnChile, type FechaISO } from '@corexa/shared';
import { correoConQr, INSTRUCCIONES_QR } from '../asistencia/qr.js';
import type { BajaCorreo } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';

export interface BienvenidaSocio {
  socioId: string;
  nombre: string;
  apellido: string;
  email: string;
  gimnasio: string;
  plan: string;
  vencimiento: FechaISO;
  /** Código de acceso: el correo lleva su QR. */
  codigo: string;
  /** Con Mi carnet encendido, el enlace a su carnet. */
  enlaceCarnet?: string;
  baja: BajaCorreo;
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
  const vencido = datos.vencimiento < hoyEnChile();
  const estado = vencido ? 'venció el' : 'está vigente hasta el';
  const fecha = formatearFecha(datos.vencimiento);
  const correo = await correoConQr({
    email: datos.email,
    codigo: datos.codigo,
    enlaceCarnet: datos.enlaceCarnet,
    baja: datos.baja,
    asunto: `Te damos la bienvenida a ${datos.gimnasio}`,
    parrafos: [
      `Hola ${datos.nombre}, te damos la bienvenida a ${datos.gimnasio}. ` +
        `Tu plan ${datos.plan} ${estado} ${fecha}. ¡Te esperamos!`,
      INSTRUCCIONES_QR,
    ],
    claveIdempotencia: `bienvenida-socio:${datos.socioId}`,
    carnet: {
      gimnasio: datos.gimnasio,
      nombre: `${datos.nombre} ${datos.apellido}`,
      titular: `Te damos la bienvenida, ${datos.nombre}`,
      bajada: 'Este es tu carnet para entrar. ¡Te esperamos!',
      datos: [
        ['Plan', datos.plan],
        [vencido ? 'Venció el' : 'Vigente hasta', fecha],
      ],
    },
  });
  const resultado = await canales.correo.enviarCorreo(correo);
  return resultado.ok ? 'enviado' : 'fallido';
}
