import { calcularEstadoCobranza } from './cobranza.js';
import { diferenciaEnDias, ZONA_HORARIA_CHILE, type FechaISO } from './fechas.js';

/** Reglas de los recordatorios de cobranza (CLAUDE.md §12). */

export const TIPOS_AVISO = ['preventivo', 'vencido', 'moroso', 'pago_recibido'] as const;
export type TipoAviso = (typeof TIPOS_AVISO)[number];

export const CANALES_AVISO = ['whatsapp', 'correo'] as const;
export const ESTADOS_RECORDATORIO = [
  'pendiente',
  'enviando',
  'enviado',
  'fallido',
  'omitido',
] as const;

export const MAX_AVISOS_MOROSO = 3;
export const DIAS_ENTRE_AVISOS_MOROSO = 7;
/**
 * Días de calendario entre el aviso de plan vencido y uno de moroso: dos días completos
 * de por medio. La Ley 21.320 exige separar las gestiones de cobranza al menos dos días.
 */
export const DIAS_ENTRE_AVISOS_DE_DEUDA = 3;

/** Ventana de envío en hora de Chile: desde las 09:00 hasta las 20:59. */
const HORA_DESDE = 9;
const HORA_HASTA = 21;

export interface AvisoEnviado {
  tipo: TipoAviso;
  /** Día en Chile en que se envió. */
  fecha: FechaISO;
}

export interface AvisoPendiente {
  tipo: Exclude<TipoAviso, 'pago_recibido'>;
  /** Número del aviso dentro del ciclo: 1, salvo en moroso (1 a 3). */
  numero: number;
}

/**
 * El aviso que toca hoy para una membresía activa, o null si no toca ninguno.
 *
 * `enviados` son los avisos del ciclo actual (mismo vencimiento); los de moroso deben
 * ser solo los enviados con éxito. Si el job no corrió algún día, el aviso se recupera
 * mientras el socio siga en el mismo estado. Nunca toca más de un aviso por día, y el de
 * plan vencido y los de moroso esperan `DIAS_ENTRE_AVISOS_DE_DEUDA` entre sí.
 */
export function avisoQueCorresponde(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  diasAviso: number;
  diasGracia: number;
  enviados: readonly AvisoEnviado[];
}): AvisoPendiente | null {
  const estado = calcularEstadoCobranza({ ...p, estadoMembresia: 'activa' });
  const unico = (tipo: 'preventivo' | 'vencido') =>
    p.enviados.some((aviso) => aviso.tipo === tipo) ? null : { tipo, numero: 1 };
  const huboHaceMenosDe = (dias: number, tipo: 'vencido' | 'moroso') =>
    p.enviados.some((aviso) => aviso.tipo === tipo && diferenciaEnDias(p.hoy, aviso.fecha) < dias);

  if (estado === 'por_vencer') return unico('preventivo');

  // Sin días de gracia el socio es moroso desde el primer día, pero ese día lleva el
  // aviso de plan vencido (y no además el de moroso).
  const primerDiaSinGracia = p.diasGracia === 0 && diferenciaEnDias(p.vencimiento, p.hoy) === -1;
  if (estado === 'vencido' || primerDiaSinGracia) {
    // Puede haber uno de moroso reciente si el gimnasio subió sus días de gracia.
    return huboHaceMenosDe(DIAS_ENTRE_AVISOS_DE_DEUDA, 'moroso') ? null : unico('vencido');
  }

  if (estado !== 'moroso') return null;
  const morosos = p.enviados.filter((aviso) => aviso.tipo === 'moroso');
  if (morosos.length >= MAX_AVISOS_MOROSO) return null;
  const muyPronto =
    huboHaceMenosDe(DIAS_ENTRE_AVISOS_MOROSO, 'moroso') ||
    huboHaceMenosDe(DIAS_ENTRE_AVISOS_DE_DEUDA, 'vencido');
  return muyPronto ? null : { tipo: 'moroso', numero: morosos.length + 1 };
}

const formateadorHora = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA_HORARIA_CHILE,
  hour: '2-digit',
  hourCycle: 'h23',
});

/** ¿Se pueden enviar mensajes en este instante? Respeta el cambio de horario de Chile. */
export function enVentanaDeEnvio(ahora: Date): boolean {
  const hora = Number(formateadorHora.format(ahora));
  return hora >= HORA_DESDE && hora < HORA_HASTA;
}
