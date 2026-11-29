/**
 * Reglas de asistencia compartidas (diseño 2026-11-28). El QR del socio lleva solo un
 * código propio: nada de RUT, nombre ni identificadores.
 */
import type { EstadoCobranza } from './cobranza.js';

export const PREFIJO_QR = 'CXA1:';
/** 128 bits en base64url, sin relleno. */
const FORMATO_CODIGO = /^[A-Za-z0-9_-]{22}$/;

/** Dos lecturas dentro de este plazo son un solo ingreso. */
export const MINUTOS_ANTIRREBOTE = 10;
/** Por el cartel el plazo es mayor: marcar otra vez al rato no cuenta como otra visita. */
export const MINUTOS_ANTIRREBOTE_CARTEL = 180;
/** Días sin venir para aparecer en "socios que dejaron de venir". */
export const DIAS_SIN_VENIR = 15;

export const ORIGENES_ASISTENCIA = ['tablet', 'recepcion', 'cartel'] as const;
export type OrigenAsistencia = (typeof ORIGENES_ASISTENCIA)[number];

export const ALERTAS_ASISTENCIA = ['con_deuda', 'congelado', 'sin_plan', 'inactivo'] as const;
export type AlertaAsistencia = (typeof ALERTAS_ASISTENCIA)[number];

export const contenidoQr = (codigo: string): string => `${PREFIJO_QR}${codigo}`;

/** El código impreso en el cartel de entrada tiene el mismo formato que el de un socio. */
export const esCodigoCartel = (texto: string): boolean => FORMATO_CODIGO.test(texto);

/**
 * La única respuesta a un RUT marcado en el cartel. No dice si es socio, si está inactivo
 * ni si debe: con solo un RUT no se puede averiguar nada de otra persona.
 */
export const mensajeCartel = (gimnasio: string): string =>
  `Listo. Si estás inscrito en ${gimnasio}, tu ingreso quedó registrado.`;

/** El código dentro de un QR de COREXA, o null si el texto no lo es. */
export function codigoDeQr(texto: string): string | null {
  if (!texto.startsWith(PREFIJO_QR)) return null;
  const codigo = texto.slice(PREFIJO_QR.length);
  return FORMATO_CODIGO.test(codigo) ? codigo : null;
}

export function alertaDeIngreso(p: {
  estadoCobranza: EstadoCobranza | null;
  activo: boolean;
}): AlertaAsistencia | null {
  if (!p.activo) return 'inactivo';
  switch (p.estadoCobranza) {
    case null:
      return 'sin_plan';
    case 'vencido':
    case 'moroso':
      return 'con_deuda';
    case 'congelado':
      return 'congelado';
    default:
      return null;
  }
}
