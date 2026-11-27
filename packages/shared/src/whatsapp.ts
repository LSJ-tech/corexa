import { formatearFecha, type FechaISO } from './fechas.js';

export type TipoWhatsappManual = 'plan_vencido' | 'recordatorio_moroso';

/**
 * Texto del WhatsApp manual (respaldo mientras no hay envío automático). Son los mismos
 * textos de las plantillas de CLAUDE.md §13, sin datos sensibles.
 */
export function textoWhatsappManual(
  tipo: TipoWhatsappManual,
  d: { nombre: string; gimnasio: string; vencimiento: FechaISO },
): string {
  const fecha = formatearFecha(d.vencimiento);
  if (tipo === 'plan_vencido') {
    return `Hola ${d.nombre}, tu plan en ${d.gimnasio} venció el ${fecha}. Renuévalo para seguir entrenando sin problemas.`;
  }
  return `Hola ${d.nombre}, en ${d.gimnasio} tenemos pendiente la renovación de tu plan, vencido el ${fecha}. Si ya pagaste, ignora este mensaje.`;
}

/** Enlace wa.me: el teléfono va en E.164 sin el "+", y el texto codificado. */
export function enlaceWhatsapp(telefono: string, texto: string): string {
  return `https://wa.me/${telefono.replace('+', '')}?text=${encodeURIComponent(texto)}`;
}
