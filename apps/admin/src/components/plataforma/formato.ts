import { diferenciaEnDias, formatearFecha, hoyEnChile, type FechaISO } from '@corexa/shared';

/** "hoy", "ayer" o "hace 5 días" para una fecha de calendario. */
export function haceCuanto(fecha: string | null, hoy: FechaISO, nunca = 'Nunca'): string {
  if (fecha === null) return nunca;
  const dias = diferenciaEnDias(hoy, fecha as FechaISO);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'ayer';
  return `hace ${String(dias)} días`;
}

/** Lo mismo para un instante (por ejemplo, el último ingreso de alguien), con la fecha de Chile. */
export function haceCuantoInstante(
  instante: string | null,
  hoy: FechaISO,
  nunca = 'Nunca',
): string {
  return haceCuanto(instante === null ? null : hoyEnChile(new Date(instante)), hoy, nunca);
}

/** Pesos escritos con puntos o sin ellos; vacío es "sin monto". Nulo si no es un número entero. */
export function leerPesos(texto: string): number | null {
  const limpio = texto.trim().replaceAll('.', '');
  if (limpio === '' || !/^\d+$/.test(limpio)) return null;
  return Number(limpio);
}

export function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

/** "Se cancelará 1 cobro automático" / "Se cancelarán 3 cobros automáticos". */
export function textoCancelacion(vivos: number): string {
  return vivos === 1
    ? 'Se cancelará 1 cobro automático'
    : `Se cancelarán ${String(vivos)} cobros automáticos`;
}

/** Cómo llegó un pago a COREXA, para los historiales. */
export function origenDelPago(pago: { enLinea: boolean; fechaPago: string }): string {
  return pago.enLinea
    ? 'Pagado en línea · Mercado Pago'
    : `Transferido el ${formatearFecha(pago.fechaPago as FechaISO)}`;
}
