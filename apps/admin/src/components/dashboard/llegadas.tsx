'use client';

import { esquemaIngresosDeHoy, type IngresosDeHoy, type ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { EtiquetaAlerta } from '@/components/asistencia/alerta';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { CLASE_ENLACE_PANEL, Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { horaChile } from '@/lib/formato-asistencia';
import { useConsulta } from '@/lib/usar-consulta';

const MAXIMO = 6;

function Lista({ ingresos }: Readonly<{ ingresos: IngresosDeHoy['ingresos'] }>) {
  const vigentes = ingresos.filter((ingreso) => !ingreso.anulada).slice(0, MAXIMO);
  if (vigentes.length === 0) {
    return (
      <p className="mt-3 text-sm text-text-muted">
        Aún no hay llegadas hoy. Aparecen cuando un socio marca en la tablet o lo registras desde su
        ficha.
      </p>
    );
  }
  return (
    <ul className="mt-2 divide-y divide-borde">
      {vigentes.map((ingreso) => (
        <li key={ingreso.id}>
          <Link
            href={`/socios/${ingreso.socioId}`}
            className="flex items-center gap-3 py-2.5 text-sm hover:bg-surface"
          >
            <span className="cifras w-11 shrink-0 text-text-muted">
              {horaChile(ingreso.registradoEn)}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium text-text-titulo">
              {ingreso.nombre} {ingreso.apellido}
            </span>
            <EtiquetaAlerta alerta={ingreso.alerta} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Actividad real del día: quién ha llegado, del más reciente al más antiguo. */
export function UltimasLlegadas({
  asistencia,
}: Readonly<{ asistencia: ResumenDashboard['asistencia'] }>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/asistencia/hoy', { esquema: esquemaIngresosDeHoy }),
    'dashboard-llegadas',
  );
  return (
    <Tarjeta className="min-w-0">
      <TituloPanel titulo="Últimas llegadas">
        <Link href="/asistencia" className={CLASE_ENLACE_PANEL}>
          {/* Sin ningún registro no se muestra un 0 inventado. */}
          Asistencias de hoy: {asistencia.hoy ?? '—'}
        </Link>
      </TituloPanel>
      {asistencia.conDeudaHoy > 0 && (
        <p className="text-xs font-semibold text-estado-moroso">
          {asistencia.conDeudaHoy} con deuda
        </p>
      )}
      {cargando && (
        <div className="mt-3">
          <Esqueleto filas={3} />
        </div>
      )}
      {error !== null && (
        <div className="mt-3">
          <ErrorCarga mensaje={error.message} reintentar={recargar} />
        </div>
      )}
      {datos !== null && !cargando && <Lista ingresos={datos.ingresos} />}
    </Tarjeta>
  );
}
