import type { EnvioBienvenida } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import type { Canales } from '../mensajeria/fabrica.js';

export interface DatosBienvenida {
  usuarioId: string;
  nombre: string;
  email: string;
  gimnasio: string;
  passwordTemporal: string;
  /** Distingue un reenvío (contraseña nueva) del primer correo de la cuenta. */
  envio?: string;
}

/**
 * Envía al administrador nuevo su contraseña temporal (debe cambiarla al entrar). Nunca lanza
 * ni escribe la contraseña en los registros: el resultado le dice al superadmin si tiene que
 * entregarla en persona.
 */
export async function enviarBienvenida(
  canales: Canales,
  config: Pick<Config, 'APP_URL' | 'CORREO_MODO'>,
  datos: DatosBienvenida,
): Promise<EnvioBienvenida> {
  if (!canales.correoPermitido(datos.email)) return 'no_permitido';
  try {
    const resultado = await canales.correo.enviarCorreo({
      destino: datos.email,
      asunto: 'Tu acceso a COREXA Gym',
      texto: [
        `Hola ${datos.nombre}, se creó tu cuenta de administrador de ${datos.gimnasio} en COREXA Gym.`,
        '',
        `Entra en ${config.APP_URL}/login`,
        `Correo: ${datos.email}`,
        `Contraseña temporal: ${datos.passwordTemporal}`,
        '',
        'Al entrar te pediremos cambiarla. Si no esperabas este correo, ignóralo.',
      ].join('\n'),
      claveIdempotencia: ['bienvenida', datos.usuarioId, datos.envio]
        .filter((parte) => parte !== undefined)
        .join(':'),
    });
    if (!resultado.ok) return 'fallido';
  } catch {
    return 'fallido';
  }
  return config.CORREO_MODO === 'fake' ? 'simulado' : 'enviado';
}
