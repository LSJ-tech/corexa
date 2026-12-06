import { AVISO_SOLICITUD } from '@corexa/shared';
import { boton, logoDe, nota, paginaCorreo, parrafo } from '../mensajeria/diseno.js';

const ASUNTO = AVISO_SOLICITUD.cuerpo;
const EXPLICACION = 'Entra al panel para verla y aprobarla o rechazarla.';
const AYUDA =
  'Recibes este correo porque no tienes activados los avisos en tu celular. ' +
  'Puedes activarlos desde Solicitudes, en el panel.';

/**
 * Correo de respaldo cuando llega una solicitud y quien aprueba no tiene los avisos del celular.
 * Es genérico a propósito: no recibe datos del socio, del pago ni del motivo, así que no puede
 * mostrarlos. Quien lo recibe entra al panel para ver el detalle.
 */
export function armarCorreoDeAviso(urlPanel: string): {
  asunto: string;
  texto: string;
  html: string;
} {
  const enlace = `${urlPanel}${AVISO_SOLICITUD.ruta}`;
  return {
    asunto: ASUNTO,
    texto: [`${ASUNTO} en COREXA Gym.`, '', EXPLICACION, enlace, '', AYUDA].join('\n'),
    html: paginaCorreo(
      {
        gimnasio: null,
        logoUrl: logoDe(urlPanel),
        titular: ASUNTO,
        bajada: 'Alguien de tu equipo espera tu respuesta.',
      },
      [parrafo(EXPLICACION), boton('Ver solicitudes', enlace), nota(AYUDA)],
    ),
  };
}
