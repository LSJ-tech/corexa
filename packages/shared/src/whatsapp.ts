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
  d: { nombre: string; gimnasio: string; vencimiento: FechaISO; urlPago?: string | undefined },
): string {
  const texto = textoPlantilla(tipo, [d.nombre, d.gimnasio, formatearFecha(d.vencimiento)]);
  return d.urlPago === undefined ? texto : `${texto}\nPuedes pagar aquí: ${d.urlPago}`;
}

/** Enlace wa.me: el teléfono va en E.164 sin el "+", y el texto codificado. */
export function enlaceWhatsapp(telefono: string, texto: string): string {
  return `https://wa.me/${telefono.replace('+', '')}?text=${encodeURIComponent(texto)}`;
}
