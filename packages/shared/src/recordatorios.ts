import { calcularEstadoCobranza } from './cobranza.js';
import { diferenciaEnDias, ZONA_HORARIA_CHILE, type FechaISO } from './fechas.js';

/** Reglas de los recordatorios de cobranza (CLAUDE.md §12). */

/** Recordatorios que van solo por WhatsApp, como refuerzo del correo. */
export const TIPOS_REFUERZO = ['refuerzo_vence_hoy', 'refuerzo_pendiente'] as const;
export type TipoRefuerzo = (typeof TIPOS_REFUERZO)[number];

export function esRefuerzo(tipo: string): tipo is TipoRefuerzo {
  return (TIPOS_REFUERZO as readonly string[]).includes(tipo);
}

export const TIPOS_AVISO = [
  'preventivo',
  'vencido',
  'moroso',
  'pago_recibido',
  ...TIPOS_REFUERZO,
] as const;
export type TipoAviso = (typeof TIPOS_AVISO)[number];
/** Los que van siempre por correo. */
export type TipoAvisoCorreo = Exclude<TipoAviso, TipoRefuerzo>;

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
const MAX_AVISOS_DE_DEUDA_EN_7_DIAS = 2;
const DE_DEUDA: ReadonlySet<string> = new Set(['vencido', 'moroso', 'refuerzo_pendiente']);

/** Ventana de envío en hora de Chile: desde las 09:00 hasta las 20:59. */
const HORA_DESDE = 9;
const HORA_HASTA = 21;

export interface AvisoEnviado {
  tipo: TipoAviso;
  /** Día en Chile en que se envió. */
  fecha: FechaISO;
}

export interface AvisoDelCiclo extends AvisoEnviado {
  /** Al socio le llegó o pudo llegarle. */
  llego: boolean;
}

export interface AvisoPendiente {
  tipo: Exclude<TipoAvisoCorreo, 'pago_recibido'>;
  /** Número del aviso dentro del ciclo: 1, salvo en moroso (1 a 3). */
  numero: number;
}

/**
 * ¿Se puede mandar hoy otro aviso de deuda? Límite de cobranza para correo y WhatsApp:
 * al menos 3 días desde el anterior y no más de 2 en 7 días.
 */
export function respetaSeparacion(hoy: FechaISO, enviados: readonly AvisoEnviado[]): boolean {
  const dias = enviados
    .filter((aviso) => DE_DEUDA.has(aviso.tipo))
    .map((aviso) => diferenciaEnDias(hoy, aviso.fecha));
  const enLaSemana = dias.filter((d) => d < 7).length;
  return (
    dias.every((d) => d >= DIAS_ENTRE_AVISOS_DE_DEUDA) && enLaSemana < MAX_AVISOS_DE_DEUDA_EN_7_DIAS
  );
}

/**
 * El aviso que toca hoy para una membresía activa, o null si no toca ninguno.
 *
 * `enviados` son los avisos del ciclo actual (mismo vencimiento); los de moroso deben
 * ser solo los enviados con éxito. `deOtrosCiclos` son los que le llegaron al socio por otro
 * vencimiento: solo cuentan para `respetaSeparacion`, no para el máximo, los 7 días entre
 * morosos ni el número. Si el job no corrió algún día, el aviso se recupera mientras el
 * socio siga en el mismo estado. Nunca toca más de un aviso por día, y los de deuda
 * (incluido el refuerzo pendiente) cumplen `respetaSeparacion`.
 */
export function avisoQueCorresponde(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  diasAviso: number;
  diasGracia: number;
  enviados: readonly AvisoEnviado[];
  deOtrosCiclos?: readonly AvisoEnviado[];
}): AvisoPendiente | null {
  const separado = () => respetaSeparacion(p.hoy, [...p.enviados, ...(p.deOtrosCiclos ?? [])]);
  const estado = calcularEstadoCobranza({ ...p, estadoMembresia: 'activa' });
  const unico = (tipo: 'preventivo' | 'vencido') =>
    p.enviados.some((aviso) => aviso.tipo === tipo) ? null : { tipo, numero: 1 };

  if (estado === 'por_vencer') return unico('preventivo');

  // Sin días de gracia el socio es moroso desde el primer día, pero ese día lleva el
  // aviso de plan vencido (y no además el de moroso).
  const primerDiaSinGracia = p.diasGracia === 0 && diferenciaEnDias(p.vencimiento, p.hoy) === -1;
  if (estado === 'vencido' || primerDiaSinGracia) {
    // Puede haber uno de moroso reciente si el gimnasio subió sus días de gracia.
    return separado() ? unico('vencido') : null;
  }

  if (estado !== 'moroso') return null;
  const morosos = p.enviados.filter((aviso) => aviso.tipo === 'moroso');
  if (morosos.length >= MAX_AVISOS_MOROSO) return null;
  const muyPronto =
    !separado() ||
    morosos.some((aviso) => diferenciaEnDias(p.hoy, aviso.fecha) < DIAS_ENTRE_AVISOS_MOROSO);
  return muyPronto ? null : { tipo: 'moroso', numero: morosos.length + 1 };
}

/**
 * El WhatsApp de deuda solo va entre el primer y el segundo correo de moroso del ciclo.
 * `llegados` son todos los avisos recientes que le llegaron al socio.
 */
function tocaRefuerzoPendiente(
  hoy: FechaISO,
  avisos: readonly AvisoDelCiclo[],
  llegados: readonly AvisoEnviado[],
): boolean {
  const [primero, segundo] = avisos.filter((aviso) => aviso.tipo === 'moroso');
  if (!primero || segundo) return false;
  if (diferenciaEnDias(hoy, primero.fecha) < DIAS_ENTRE_AVISOS_DE_DEUDA) return false;
  return respetaSeparacion(hoy, llegados);
}

/**
 * El refuerzo por WhatsApp que toca hoy, o null. Se pide solo cuando `avisoQueCorresponde`
 * no devolvió nada. `avisos` son todos los del ciclo, hayan llegado o no; `deOtrosCiclos`,
 * los que le llegaron al socio por otro vencimiento: cuentan para "ya hubo un aviso hoy" y
 * para la separación de deuda.
 */
export function refuerzoQueCorresponde(p: {
  vencimiento: FechaISO;
  hoy: FechaISO;
  diasAviso: number;
  diasGracia: number;
  avisos: readonly AvisoDelCiclo[];
  deOtrosCiclos?: readonly AvisoEnviado[];
}): TipoRefuerzo | null {
  const estado = calcularEstadoCobranza({ ...p, estadoMembresia: 'activa' });
  const llegados = [...p.avisos.filter((aviso) => aviso.llego), ...(p.deOtrosCiclos ?? [])];
  if (llegados.some((aviso) => aviso.fecha === p.hoy)) return null;
  const unico = (tipo: TipoRefuerzo) =>
    p.avisos.some((aviso) => aviso.tipo === tipo) ? null : tipo;

  if (p.hoy === p.vencimiento) return unico('refuerzo_vence_hoy');
  if (estado !== 'moroso' || !tocaRefuerzoPendiente(p.hoy, p.avisos, llegados)) return null;
  return unico('refuerzo_pendiente');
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
