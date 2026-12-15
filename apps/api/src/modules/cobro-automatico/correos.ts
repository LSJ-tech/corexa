import { formatearFecha, formatearPesos, type FechaISO } from '@corexa/shared';
import type { CorreoSimple } from '../mensajeria/canal.js';
import { boton, paginaCorreo, parrafo } from '../mensajeria/diseno.js';

/**
 * Los correos del cobro automático al socio, con el diseño de los demás correos al socio. El aviso de
 * subida va al correo del pagador (el que dio al inscribirse) y la invitación a volver a inscribirse,
 * al correo del propio socio si aceptó recibirlos. Llevan solo su nombre de pila, el gimnasio, los montos y un enlace a
 * su página de pago: nunca RUT ni teléfono.
 */

interface Base {
  destino: string;
  nombre: string;
  gimnasio: string;
  /** La página de pago del socio, donde cancela o vuelve a inscribirse. */
  enlace: string;
  claveIdempotencia: string;
}

function armar(
  base: Base,
  p: { asunto: string; titular: string; bajada: string; frase: string; etiquetaBoton: string },
): CorreoSimple {
  return {
    destino: base.destino,
    asunto: p.asunto,
    texto: `${p.frase} ${base.enlace}`,
    html: paginaCorreo({ gimnasio: base.gimnasio, titular: p.titular, bajada: p.bajada }, [
      parrafo(p.frase),
      boton(p.etiquetaBoton, base.enlace),
    ]),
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
export function correoReinscripcion(p: Base & { porCongelar: boolean }): CorreoSimple {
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
