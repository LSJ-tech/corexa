import { formatearPesos, type ResumenDashboard } from '@corexa/shared';
import { Tarjeta } from '@/components/ui/tarjeta';
import { mesCorto, nombreDeMes, pesosCortos } from './formato';

type Finanzas = NonNullable<ResumenDashboard['finanzas']>;

const MEDIOS = [
  ['transferencia', 'Transferencia'],
  ['efectivo', 'Efectivo'],
  ['tarjeta', 'Tarjeta'],
  ['link', 'Link de pago'],
] as const;

function Barras({ meses }: Readonly<{ meses: Finanzas['meses'] }>) {
  const maximo = Math.max(1, ...meses.map((m) => m.monto));
  const descripcion = meses
    .map((m) => `${nombreDeMes(m.mes)}: ${formatearPesos(m.monto)}`)
    .join('; ');
  return (
    <>
      <div
        role="img"
        aria-label={`Ingresos por mes. ${descripcion}`}
        className="mt-4 flex h-56 items-end gap-2 border-b border-borde sm:gap-5"
      >
        {meses.map((m, i) => (
          <div key={m.mes} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="cifras text-xs text-text-strong">{pesosCortos(m.monto)}</span>
            <div
              className={`w-full rounded-t-lg ${i === meses.length - 1 ? 'bg-brand-primary' : 'bg-violet-200'}`}
              style={{ height: `${Math.round((m.monto / maximo) * 85)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2 text-center text-xs text-text-strong sm:gap-5">
        {meses.map((m) => (
          <span key={m.mes} className="flex-1">
            {mesCorto(m.mes)}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-text-strong">El último es el mes en curso, hasta hoy.</p>
    </>
  );
}

/** Gráfico de barras de los últimos meses, con la descripción completa para lectores de pantalla. */
export function GraficoIngresos({ meses }: Readonly<{ meses: Finanzas['meses'] }>) {
  const sinPagos = meses.every((m) => m.monto === 0);
  return (
    <Tarjeta className="min-w-0 lg:col-span-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Ingresos de los últimos 6 meses</h2>
        <span className="text-xs text-text-strong">Pagos no anulados</span>
      </div>
      {sinPagos ? (
        <p className="mt-3 rounded-control bg-surface p-4 text-sm text-text-strong">
          Aún no hay pagos registrados en estos meses. El gráfico aparece cuando registres pagos.
        </p>
      ) : (
        <Barras meses={meses} />
      )}
    </Tarjeta>
  );
}

export function PagosPorMedio({
  porMedio,
  hoy,
}: Readonly<{ porMedio: Finanzas['porMedio']; hoy: string }>) {
  return (
    <Tarjeta>
      <h2 className="mb-3 text-base font-bold">Pagos de {nombreDeMes(hoy)} por medio</h2>
      <dl className="flex flex-col gap-2 text-sm">
        {MEDIOS.map(([clave, texto]) => (
          <div key={clave} className="flex justify-between gap-3">
            <dt>{texto}</dt>
            <dd className="cifras font-bold text-text-titulo">{formatearPesos(porMedio[clave])}</dd>
          </div>
        ))}
      </dl>
    </Tarjeta>
  );
}
