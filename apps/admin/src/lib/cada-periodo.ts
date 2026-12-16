/** "cada mes" o "cada N meses": lo que dura el periodo de un cobro automático. */
export function cadaPeriodo(meses: number): string {
  return meses === 1 ? 'cada mes' : `cada ${String(meses)} meses`;
}
