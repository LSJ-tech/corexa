import { mismoDiaDelMesAnterior, type FechaISO } from '@corexa/shared';
import { nombreDeMes } from './formato';

/** "del 1 al 29 de noviembre": los mismos días del mes anterior. */
export function mismosDiasDelMesAnterior(fecha: FechaISO): string {
  const anterior = mismoDiaDelMesAnterior(fecha);
  const dia = Number(anterior.slice(8));
  const mes = nombreDeMes(anterior);
  return dia === 1 ? `el 1 de ${mes}` : `del 1 al ${dia} de ${mes}`;
}

/** Cuánto cambió lo cobrado; sin datos previos no hay porcentaje. */
export function Comparacion({
  variacion,
  periodo,
  sinDatos,
}: Readonly<{
  variacion: number | null;
  /** Contra qué se compara: "noviembre". */
  periodo: string;
  /** Lo que se dice cuando no hay contra qué comparar. */
  sinDatos: string;
}>) {
  if (variacion === null) return <>{sinDatos}</>;
  if (variacion === 0) return <>Igual que {periodo}</>;
  const baja = variacion < 0;
  const porcentaje = Math.abs(variacion).toString().replace('.', ',');
  return (
    <>
      <span className="font-semibold text-white">
        <span aria-hidden="true">{baja ? '▼ ' : '▲ '}</span>
        {porcentaje}% {baja ? 'menos' : 'más'}
      </span>{' '}
      que {periodo}
    </>
  );
}
