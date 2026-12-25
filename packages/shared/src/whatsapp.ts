import { formatearFecha, type FechaISO } from './fechas.js';
import { textoPlantilla } from './plantillas.js';

export type TipoWhatsappManual = 'plan_vencido' | 'recordatorio_moroso';

/**
 * Texto del WhatsApp manual (respaldo mientras no hay envío automático): el de la
 * plantilla correspondiente, sin datos sensibles. Con `urlPago` (cobro en línea encendido)
 * agrega el enlace de pago del socio.
 */
export function textoWhatsappManual(
  tipo: TipoWhatsappManual,
  d: { nombre: string; gimnasio: string; vencimiento: FechaISO; urlPago?: string },
): string {
  const texto = textoPlantilla(tipo, [d.nombre, d.gimnasio, formatearFecha(d.vencimiento)]);
  return d.urlPago === undefined ? texto : `${texto}\nPuedes pagar aquí: ${d.urlPago}`;
}

/**
 * Invitación a volver para la lista de rescate. No menciona días, plan ni deuda (diseño
 * 2026-12-25).
 */
export function textoWhatsappRescate(d: { nombre: string; gimnasio: string }): string {
  return `Hola ${d.nombre}, te echamos de menos en ${d.gimnasio}. ¿Todo bien? Si necesitas ayuda para retomar, cuéntanos. ¡Te esperamos!`;
}

/** Enlace wa.me: el teléfono va en E.164 sin el "+", y el texto codificado. */
export function enlaceWhatsapp(telefono: string, texto: string): string {
  return `https://wa.me/${telefono.replace('+', '')}?text=${encodeURIComponent(texto)}`;
}
