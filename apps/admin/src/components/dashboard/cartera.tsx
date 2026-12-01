import type { ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { TEXTO_ESTADO } from '@/components/ui/estado-cobranza';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { plural } from './formato';

const ESTADOS = [
  ['al_dia', 'bg-solido-al-dia'],
  ['por_vencer', 'bg-solido-por-vencer'],
  ['vencido', 'bg-solido-vencido'],
  ['moroso', 'bg-solido-moroso'],
  ['congelado', 'bg-solido-neutro'],
  ['sin_membresia', 'bg-borde'],
] as const;

const ENLACE = '-mx-1.5 flex min-h-11 items-center gap-2 rounded-control px-1.5 hover:bg-surface';

/**
 * Toda la cartera en una barra: qué parte está al día y qué parte hay que cobrar. La leyenda
 * nombra y cuenta cada estado, y cada una abre su lista.
 */
export function EstadoDeCobranza({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  // Congelado y sin plan solo se muestran si hay alguno.
  const visibles = ESTADOS.filter(
    ([estado]) =>
      (estado !== 'congelado' && estado !== 'sin_membresia') || datos.porEstado[estado] > 0,
  );
  const total = visibles.reduce((suma, [estado]) => suma + datos.porEstado[estado], 0);
  const porcentaje = (cantidad: number) => (total === 0 ? 0 : Math.round((cantidad / total) * 100));

  return (
    <Tarjeta className="min-w-0">
      <TituloPanel titulo="Estado de cobranza">
        <p className="text-sm text-text-muted">
          <span>Socios activos</span>{' '}
          <strong className="cifras text-text-titulo">{datos.sociosActivos}</strong>
        </p>
      </TituloPanel>
      {datos.sociosNuevosMes > 0 && (
        <p className="text-xs text-text-muted">
          {plural(datos.sociosNuevosMes, 'ingresó este mes', 'ingresaron este mes')}
        </p>
      )}
      {total === 0 ? (
        <p className="mt-3 text-sm text-text-muted">Aún no hay socios activos.</p>
      ) : (
        <div aria-hidden="true" className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full">
          {visibles
            .filter(([estado]) => datos.porEstado[estado] > 0)
            .map(([estado, relleno]) => (
              <span
                key={estado}
                title={`${TEXTO_ESTADO[estado]}: ${datos.porEstado[estado]}`}
                className={`min-w-1.5 basis-0 ${relleno}`}
                style={{ flexGrow: datos.porEstado[estado] }}
              />
            ))}
        </div>
      )}
      <ul className="mt-1 grid grid-cols-2 gap-x-4">
        {visibles.map(([estado, relleno]) => (
          <li key={estado}>
            <Link href={`/socios?estado=${estado}`} className={ENLACE}>
              <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${relleno}`} />
              <span className="text-sm">{TEXTO_ESTADO[estado]}</span>
              <span className="cifras text-sm font-bold text-text-titulo">
                {datos.porEstado[estado]}
              </span>
              <span className="cifras text-xs text-text-muted">
                {porcentaje(datos.porEstado[estado])}%
              </span>
            </Link>
          </li>
        ))}
        <li>
          <Link href="/socios?activo=no" className={ENLACE}>
            <span className="text-sm text-text-muted">Inactivos</span>
            <span className="cifras text-sm font-bold text-text-titulo">
              {datos.sociosInactivos}
            </span>
          </Link>
        </li>
      </ul>
    </Tarjeta>
  );
}
