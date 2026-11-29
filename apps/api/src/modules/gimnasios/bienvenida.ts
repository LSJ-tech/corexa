import type { EnvioBienvenida } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { boton, credencial, logoDe, nota, paginaCorreo } from '../mensajeria/diseno.js';
import type { Canales } from '../mensajeria/fabrica.js';

export interface DatosBienvenida {
  usuarioId: string;
  nombre: string;
  email: string;
  gimnasio: string;
  /** Crea el enlace para elegir la contraseña; solo se llama si el correo va a salir. */
  crearEnlace: () => Promise<string | null>;
  /** Distingue un reenvío (otro correo) del primero de la cuenta. */
  envio?: string;
}

const AYUDA =
  'El enlace vence en 3 días y sirve una sola vez. Si venció, usa "Olvidé mi contraseña". ' +
  'Si no esperabas este correo, ignóralo.';

function correo(datos: DatosBienvenida, enlace: string, appUrl: string) {
  const saludo = `Hola ${datos.nombre}, se creó tu cuenta de administrador de ${datos.gimnasio} en COREXA Gym.`;
  return {
    destino: datos.email,
    asunto: 'Tu acceso a COREXA Gym',
    texto: [
      saludo,
      '',
      `Crea tu contraseña aquí:\n${enlace}`,
      '',
      `Después entras en ${appUrl}/login con el correo ${datos.email}.`,
      '',
      AYUDA,
    ].join('\n'),
    html: paginaCorreo(
      {
        gimnasio: null,
        logoUrl: logoDe(appUrl),
        titular: 'Tu acceso está listo',
        bajada: saludo,
      },
      [
        credencial(datos.gimnasio, [{ rotulo: 'Entras con el correo', valor: datos.email }]),
        boton('Crear mi contraseña', enlace),
        nota(AYUDA),
      ],
    ),
    claveIdempotencia: ['bienvenida', datos.usuarioId, datos.envio]
      .filter((parte) => parte !== undefined)
      .join(':'),
  };
}

/**
 * Envía al administrador nuevo el botón para crear su contraseña; la contraseña temporal
 * no viaja por correo (la ve el superadmin como respaldo). Nunca lanza ni registra el
 * enlace: el resultado le dice al superadmin si tiene que entregar la contraseña.
 */
export async function enviarBienvenida(
  canales: Canales,
  config: Pick<Config, 'APP_URL' | 'CORREO_MODO'>,
  datos: DatosBienvenida,
): Promise<EnvioBienvenida> {
  if (!canales.correoPermitido(datos.email)) return 'no_permitido';
  try {
    const enlace = await datos.crearEnlace();
    if (enlace === null) return 'fallido';
    const resultado = await canales.correo.enviarCorreo(correo(datos, enlace, config.APP_URL));
    if (!resultado.ok) return 'fallido';
  } catch {
    return 'fallido';
  }
  return config.CORREO_MODO === 'fake' ? 'simulado' : 'enviado';
}
