import { diferenciaEnDias, type FechaISO } from './fechas.js';

/** Estado de cobranza de un socio (calculado, nunca guardado a mano). */
export type EstadoCobranza = 'al_dia' | 'por_vencer' | 'vencido' | 'moroso' | 'congelado';

/** Estado de la membresía. No se mezcla con el estado de cobranza. */
export type EstadoMembresia = 'activa' | 'congelada' | 'terminada';

export interface DatosCobranza {
  vencimiento: FechaISO;
  /** Hoy en Chile (ver `hoyEnChile`). */
  hoy: FechaISO;
  estadoMembresia: EstadoMembresia;
  diasAviso: number;
  diasGracia: number;
}

/**
 * Estado de cobranza según CLAUDE.md, sección 9. Con `d = vencimiento − hoy`:
 * congelado (membresía congelada, tiene prioridad); al día si d > días de aviso;
 * por vencer si 0 ≤ d ≤ días de aviso; vencido si d < 0 y |d| ≤ días de gracia;
 * moroso si |d| > días de gracia. El plan vale hasta el final del día de vencimiento.
 *
 * Devuelve null para una membresía terminada: ya no tiene cobranza.
 */
export function calcularEstadoCobranza(datos: DatosCobranza): EstadoCobranza | null {
  const { diasAviso, diasGracia } = datos;
  if (!Number.isInteger(diasAviso) || diasAviso < 0) {
    throw new RangeError('Los días de aviso deben ser un entero mayor o igual a 0.');
  }
  if (!Number.isInteger(diasGracia) || diasGracia < 0) {
    throw new RangeError('Los días de gracia deben ser un entero mayor o igual a 0.');
  }

  if (datos.estadoMembresia === 'terminada') return null;
  if (datos.estadoMembresia === 'congelada') return 'congelado';

  const d = diferenciaEnDias(datos.vencimiento, datos.hoy);
  if (d > diasAviso) return 'al_dia';
  if (d >= 0) return 'por_vencer';
  if (-d <= diasGracia) return 'vencido';
  return 'moroso';
}
