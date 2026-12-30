import type { FechaISO } from '@corexa/shared';
import { nombreDeMes } from '@/components/dashboard/formato';

/** Un mes se escribe `AAAA-MM`, como en la dirección y en la API. */

/** "Noviembre de 2026" para "2026-11". */
export function textoMes(mes: string): string {
  const nombre = nombreDeMes(`${mes}-01` as FechaISO);
  return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} de ${mes.slice(0, 4)}`;
}

/** El mes en curso no lleva parámetro: así la pantalla abierta sigue al mes nuevo. */
export function direccionDeMes(mes: string, actual: string): string {
  return mes === actual ? '/reportes' : `/reportes?mes=${mes}`;
}

/** El mes que pide la dirección si la página lo ofrece; si no, el mes en curso. */
export function mesElegido(pedido: string | null, meses: string[]): string {
  if (pedido !== null && meses.includes(pedido)) return pedido;
  return meses[0] ?? '';
}
