import { formatearPesos, type FechaISO, type ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { CLASE_ENLACE_PANEL, Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { cuandoVence } from './formato';

export function ProximosVencimientos({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const { proximos, socios, monto } = datos.vencenEnSieteDias;
  const hoy = datos.hoy as FechaISO;
  return (
    <Tarjeta className="min-w-0">
      <TituloPanel titulo="Vencimientos de los próximos 7 días">
        <Link href="/socios?estado=por_vencer" className={CLASE_ENLACE_PANEL}>
          Ver todos
        </Link>
      </TituloPanel>
      {monto > 0 && <p className="text-xs text-text-muted">{formatearPesos(monto)} por renovar</p>}
      {proximos.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">Nadie vence en los próximos 7 días.</p>
      ) : (
        <ul className="mt-2 divide-y divide-borde">
          {proximos.map((p) => {
            const cuando = cuandoVence(p.vencimiento as FechaISO, hoy);
            const urgente = p.vencimiento === hoy ? 'font-semibold text-estado-por-vencer' : '';
            return (
              <li key={p.socioId}>
                <Link
                  href={`/socios/${p.socioId}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 text-sm hover:bg-surface sm:grid-cols-[minmax(0,1fr)_8rem_5rem]"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold text-text-titulo">{p.nombre}</span>
                    <span className="truncate text-text-muted">
                      {p.plan}
                      <span className={`sm:hidden ${urgente}`}>, {cuando.toLowerCase()}</span>
                    </span>
                  </span>
                  <span className={`hidden sm:block ${urgente}`}>{cuando}</span>
                  <span className="cifras text-right font-medium text-text-titulo">
                    {formatearPesos(p.precio)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {socios > proximos.length && (
        <p className="mt-2 text-xs text-text-muted">
          Se muestran {proximos.length} de {socios}.
        </p>
      )}
    </Tarjeta>
  );
}
