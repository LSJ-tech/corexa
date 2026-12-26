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

/** Para mandar a mano el enlace de Mi carnet (diseño 2026-12-25). */
export function textoWhatsappCarnet(d: { nombre: string; gimnasio: string; url: string }): string {
  return `Hola ${d.nombre}, este es tu carnet de ${d.gimnasio}: ${d.url}. Ábrelo y agrégalo a tu pantalla de inicio para mostrarlo en la entrada.`;
}

/** Enlace wa.me: el teléfono va en E.164 sin el "+", y el texto codificado. */
export function enlaceWhatsapp(telefono: string, texto: string): string {
  return `https://wa.me/${telefono.replace('+', '')}?text=${encodeURIComponent(texto)}`;
}

/**
 * Problemas de la cuenta de WhatsApp de un gimnasio (diseño 2026-12-25, §6). Es lo que se guarda
 * en `cuentas_whatsapp.problema`: un código propio, nunca el de Meta ni su texto.
 */
export const PROBLEMAS_WHATSAPP = ['pago', 'clave', 'restringida'] as const;

export type ProblemaWhatsapp = (typeof PROBLEMAS_WHATSAPP)[number];

/** Qué hacer ante cada uno. Lo usan el correo al administrador y el panel. */
export const TEXTO_PROBLEMA_WHATSAPP: Readonly<Record<ProblemaWhatsapp, string>> = {
  pago: 'Meta no pudo cobrar tu tarjeta. Revísala en Meta; mientras tanto los avisos salen por correo.',
  clave:
    'La conexión con tu WhatsApp dejó de funcionar. Vuelve a conectar tu número; mientras tanto los avisos salen por correo.',
  restringida:
    'Meta restringió tu cuenta de WhatsApp. Revisa su aviso en Meta; mientras tanto los avisos salen por correo.',
};

/** El mismo problema contado a COREXA (superadmin), sin hablarle al dueño de la cuenta. */
export const TEXTO_PROBLEMA_WHATSAPP_COREXA: Readonly<Record<ProblemaWhatsapp, string>> = {
  pago: 'Meta no pudo cobrar los mensajes de WhatsApp.',
  clave: 'Meta ya no acepta la conexión de WhatsApp.',
  restringida: 'Meta restringió la cuenta de WhatsApp.',
};
