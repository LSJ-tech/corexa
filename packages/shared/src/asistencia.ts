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

/** Lista de rescate: días sin venir para aparecer. */
export const DIAS_RESCATE = 7;
/** Un contacto saca al socio de la lista por este plazo. */
export const DIAS_OCULTO_TRAS_CONTACTO = 14;
/** Hasta cuándo se ve un contacto en "Contactados". */
export const DIAS_CONTACTADOS = 30;
/**
 * Desde cuándo el permiso de WhatsApp dice "y si dejo de venir": 2026-12-28 a las 11:44 de Chile.
 * Un permiso anterior no alcanza para escribirle a alguien porque dejó de venir.
 */
export const PERMISO_RESCATE_DESDE = '2026-12-28T14:44:00Z';

/** Si el permiso de WhatsApp, por cuándo se aceptó, sirve para la lista de rescate. */
export function permisoValeParaRescate(aceptaEn: Date | string | null): boolean {
  if (aceptaEn === null) return false;
  return new Date(aceptaEn).getTime() >= new Date(PERMISO_RESCATE_DESDE).getTime();
}

export const GRUPOS_RESCATE = ['7_14', '15_29', '30_mas'] as const;
export type GrupoRescate = (typeof GRUPOS_RESCATE)[number];

export function grupoDeRescate(dias: number): GrupoRescate {
  if (dias >= 30) return '30_mas';
  return dias >= 15 ? '15_29' : '7_14';
}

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

/**
 * Textos del ingreso con el bloqueo encendido (diseño 2026-12-03, pedido del dueño de Cosmos).
 *
 * El cartel solo pide el RUT, así que cualquiera puede escribir uno. Por eso quien tiene deuda y
 * quien no está inscrito (o no tiene plan, o está inactivo) ven **el mismo mensaje**: nadie
 * averigua con un RUT si una persona debe. Lo único que se puede deducir de un "ingreso
 * registrado" es que ese RUT es de un socio habilitado. Ningún texto lleva nombres ni montos.
 */
export const MENSAJES_INGRESO = {
  registrado: 'Ingreso registrado.',
  noHabilitado:
    'Ingreso no habilitado. Debes regularizar tu situación (pago pendiente o inscripción) para habilitar tu ingreso. Acércate a recepción.',
  /** La pantalla de la tablet la ve cualquiera que esté en la entrada: sin nombre ni motivo. */
  tabletNoHabilitado: 'Ingreso no habilitado. Acércate a recepción.',
  /** Lo que lee quien registra a mano: sabe quién es el socio y puede ver su deuda. */
  recepcionPorDeuda:
    'Ingreso no habilitado: este socio debe regularizar su situación financiera para habilitar su ingreso.',
  recepcionSinVigencia: 'Ingreso no habilitado: la membresía de este socio no está vigente.',
  /** Con el bloqueo apagado, quien registra a mano ve el aviso igual. */
  recepcionRegistradoConDeuda:
    'Ingreso registrado. Este socio debe regularizar su situación financiera: pídele que pase a pagar.',
} as const;

/** El código dentro de un QR de COREXA, o null si el texto no lo es. */
export function codigoDeQr(texto: string): string | null {
  if (!texto.startsWith(PREFIJO_QR)) return null;
  const codigo = texto.slice(PREFIJO_QR.length);
  return FORMATO_CODIGO.test(codigo) ? codigo : null;
}

export type MotivoNoHabilitado = 'con_deuda' | 'sin_vigencia';

export type DecisionDeIngreso =
  | { habilitado: true; alerta: AlertaAsistencia | null }
  | { habilitado: false; alerta: AlertaAsistencia; motivo: MotivoNoHabilitado };

/**
 * Si se puede registrar el ingreso (diseño 2026-12-03). Con el bloqueo apagado siempre se
 * registra, con su alerta. Con el bloqueo encendido no se registra a quien tiene deuda (vencido o
 * moroso), no tiene plan o está inactivo. Un socio congelado sigue entrando, como antes.
 */
export function decidirIngreso(p: {
  estadoCobranza: EstadoCobranza | null;
  activo: boolean;
  bloquear: boolean;
}): DecisionDeIngreso {
  const alerta = alertaDeIngreso(p);
  if (!p.bloquear || alerta === null || alerta === 'congelado') return { habilitado: true, alerta };
  return {
    habilitado: false,
    alerta,
    motivo: alerta === 'con_deuda' ? 'con_deuda' : 'sin_vigencia',
  };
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
