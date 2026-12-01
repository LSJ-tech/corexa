import type { EstadoCobranza } from '@corexa/shared';

const dias = (cantidad: number) => `${cantidad} ${cantidad === 1 ? 'día' : 'días'}`;

/** El plazo de un socio en palabras: "Vence hoy", "Venció ayer", "19 días de atraso". */
export function textoPlazo(estado: EstadoCobranza | null, paraVencer: number | null): string {
  if (paraVencer === null) return '';
  if (paraVencer === 0) return 'Vence hoy';
  if (paraVencer > 0) return `Vence en ${dias(paraVencer)}`;
  if (estado === 'moroso') return `${dias(-paraVencer)} de atraso`;
  return paraVencer === -1 ? 'Venció ayer' : `Venció hace ${dias(-paraVencer)}`;
}
