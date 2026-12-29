import { cadaPeriodo, formatearFecha, formatearPesos, type FechaISO } from '@corexa/shared';
import type { BajaCorreo, CorreoSimple } from '../mensajeria/canal.js';
import { boton, nota, paginaCorreo, parrafo } from '../mensajeria/diseno.js';

/**
 * Los correos del cobro automático al socio, con el diseño de los demás correos al socio. El aviso de
 * subida va al correo del pagador (el que dio al inscribirse) y la invitación a volver a inscribirse,
 * al correo del propio socio si aceptó recibirlos. Lo mismo la invitación que manda recepción. Llevan
 * solo su nombre de pila, el gimnasio, los montos y un enlace a su página de pago: nunca RUT ni
 * teléfono. Las dos invitaciones llevan además el enlace para dejar de recibir correos; el aviso de
 * subida, no.
 */

interface Base {
  destino: string;
  nombre: string;
  gimnasio: string;
  /** La página de pago del socio, donde cancela o vuelve a inscribirse. */
  enlace: string;
  claveIdempotencia: string;
}

/** Los que dependen del permiso del socio; el de subida de monto se le debe y no lo lleva. */
type ConBaja = Base & { baja: BajaCorreo };

function armar(
  base: Base & { baja?: BajaCorreo },
  p: { asunto: string; titular: string; bajada: string; frase: string; etiquetaBoton: string },
): CorreoSimple {
  return {
    destino: base.destino,
    asunto: p.asunto,
    texto: `${p.frase} ${base.enlace}`,
    html: paginaCorreo(
      { gimnasio: base.gimnasio, titular: p.titular, bajada: p.bajada },
      [parrafo(p.frase), boton(p.etiquetaBoton, base.enlace)],
      base.baja,
    ),
    ...(base.baja === undefined ? {} : { baja: base.baja }),
    claveIdempotencia: base.claveIdempotencia,
  };
}

/** Aviso de que el monto del cobro automático sube desde `rigeDesde`. */
export function correoSubidaDeMonto(
  p: Base & { monto: number; montoNuevo: number; rigeDesde: FechaISO },
): CorreoSimple {
  return armar(p, {
    asunto: `Cambia el monto de tu cobro automático en ${p.gimnasio}`,
    titular: 'Cambia el monto de tu cobro automático',
    bajada: `Desde el ${formatearFecha(p.rigeDesde)}.`,
    frase:
      `Hola ${p.nombre}, desde el ${formatearFecha(p.rigeDesde)} tu cobro automático en ` +
      `${p.gimnasio} será de ${formatearPesos(p.montoNuevo)} (antes ${formatearPesos(p.monto)}). ` +
      'Si no estás de acuerdo, puedes cancelarlo en:',
    etiquetaBoton: 'Ver o cancelar mi cobro automático',
  });
}

/**
 * Invitación a volver a inscribirse. `porCongelar`: el cobro se detuvo al congelar el plan y el
 * socio lo supo recién al reactivarlo; si no, se detuvo porque cambió la fecha de su plan.
 */
export function correoReinscripcion(p: ConBaja & { porCongelar: boolean }): CorreoSimple {
  const frase = p.porCongelar
    ? `Hola ${p.nombre}, tu plan en ${p.gimnasio} se reactivó. Tu cobro automático se había ` +
      'detenido al congelarlo; si quieres seguir pagando de forma automática, actívalo de nuevo aquí:'
    : `Hola ${p.nombre}, tu cobro automático en ${p.gimnasio} se detuvo porque cambió la fecha de ` +
      'tu plan. Si quieres seguir pagando de forma automática, actívalo de nuevo aquí:';
  return armar(p, {
    asunto: `Vuelve a activar tu cobro automático en ${p.gimnasio}`,
    titular: 'Tu cobro automático se detuvo',
    bajada: 'Puedes activarlo de nuevo cuando quieras.',
    frase,
    etiquetaBoton: 'Activar mi cobro automático',
  });
}

const AVISO_SI_NO_LO_PEDIO = 'Si no lo pediste, ignora este correo.';

/**
 * La invitación que recepción manda para que el socio se inscriba al cobro automático. El botón va
 * a su página de pago (no directo a Mercado Pago): ahí vuelve a revisarse que la opción siga
 * disponible, así que el enlace no vence.
 */
export function correoInvitacion(
  p: ConBaja & { monto: number; periodoMeses: number; desde: FechaISO },
): CorreoSimple {
  const frase =
    `Hola ${p.nombre}, en ${p.gimnasio} puedes pagar tu plan de forma automática: se cobrará ` +
    `${formatearPesos(p.monto)} ${cadaPeriodo(p.periodoMeses)} en tu tarjeta, desde el ` +
    `${formatearFecha(p.desde)}. Para activarlo, entra aquí:`;
  return {
    destino: p.destino,
    asunto: `Activa el pago automático de tu plan en ${p.gimnasio}`,
    texto: `${frase} ${p.enlace}\n\n${AVISO_SI_NO_LO_PEDIO}`,
    html: paginaCorreo(
      {
        gimnasio: p.gimnasio,
        titular: 'Paga tu plan de forma automática',
        bajada: `${formatearPesos(p.monto)} ${cadaPeriodo(p.periodoMeses)}, desde el ${formatearFecha(p.desde)}.`,
      },
      [parrafo(frase), boton('Activar el pago automático', p.enlace), nota(AVISO_SI_NO_LO_PEDIO)],
      p.baja,
    ),
    baja: p.baja,
    claveIdempotencia: p.claveIdempotencia,
  };
}
