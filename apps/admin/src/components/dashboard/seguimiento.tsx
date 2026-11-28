import {
  formatearFecha,
  formatearPesos,
  type FechaISO,
  type ResumenDashboard,
} from '@corexa/shared';
import Link from 'next/link';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { Tarjeta } from '@/components/ui/tarjeta';

const ESTADOS = [
  'al_dia',
  'por_vencer',
  'vencido',
  'moroso',
  'congelado',
  'sin_membresia',
] as const;

/** Distribución de los socios activos por estado; cada fila abre su lista. */
export function EstadoDeCobranza({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const total = Math.max(1, datos.sociosActivos);
  // Congelado y sin plan solo se muestran si hay alguno.
  const visibles = ESTADOS.filter(
    (e) => (e !== 'congelado' && e !== 'sin_membresia') || datos.porEstado[e] > 0,
  );
  return (
    <Tarjeta>
      <h2 className="mb-3 text-base font-bold">Estado de cobranza</h2>
      <ul className="flex flex-col gap-3">
        {visibles.map((estado) => (
          <li key={estado}>
            <Link href={`/socios?estado=${estado}`} className="block">
              <span className="flex items-center justify-between gap-3">
                <EtiquetaEstado estado={estado} />
                <span className="cifras font-bold text-text-titulo">{datos.porEstado[estado]}</span>
              </span>
              <span className="mt-1 block h-2 rounded-full bg-surface">
                <span
                  className="block h-2 rounded-full bg-brand-primary"
                  style={{ width: `${Math.round((datos.porEstado[estado] / total) * 100)}%` }}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href="/socios?activo=no"
        className="mt-3 flex min-h-11 items-center justify-between border-t border-borde pt-2 text-sm"
      >
        <EtiquetaEstado estado="inactivo" />
        <span className="cifras font-bold text-text-titulo">{datos.sociosInactivos}</span>
      </Link>
    </Tarjeta>
  );
}

export function ProximosVencimientos({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const { proximos } = datos.vencenEnSieteDias;
  return (
    <Tarjeta className="min-w-0 lg:col-span-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold">Vencimientos de los próximos 7 días</h2>
        <Link href="/socios?estado=por_vencer" className="text-sm font-semibold">
          Ver todos
        </Link>
      </div>
      {proximos.length === 0 ? (
        <p className="mt-4 text-sm text-text-strong">Nadie vence en los próximos 7 días.</p>
      ) : (
        <ul className="mt-3 divide-y divide-borde">
          {proximos.map((p) => (
            <li key={p.socioId}>
              <Link
                href={`/socios/${p.socioId}`}
                className="flex justify-between gap-3 py-3 text-sm"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold text-text-titulo">{p.nombre}</span>
                  <span>
                    {p.plan} ·{' '}
                    {p.vencimiento === datos.hoy
                      ? 'hoy'
                      : formatearFecha(p.vencimiento as FechaISO)}
                  </span>
                </span>
                <span className="cifras shrink-0">{formatearPesos(p.precio)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

export function Alertas({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const { morososAntiguos, avisosFallidos } = datos.alertas;
  const { conDeudaHoy } = datos.asistencia;
  return (
    <Tarjeta>
      <h2 className="mb-3 text-base font-bold">Requiere tu atención</h2>
      <div className="flex flex-col gap-2 text-sm">
        {conDeudaHoy > 0 && (
          <Link
            href="/asistencia?alerta=si"
            className="rounded-control bg-estado-vencido-fondo p-3 text-estado-vencido"
          >
            {conDeudaHoy === 1
              ? '1 ingreso con deuda hoy'
              : `${conDeudaHoy} ingresos con deuda hoy`}
          </Link>
        )}
        {morososAntiguos > 0 && (
          <Link
            href="/morosos"
            className="rounded-control bg-estado-moroso-fondo p-3 text-estado-moroso"
          >
            {morososAntiguos === 1
              ? '1 socio moroso hace más de 30 días'
              : `${morososAntiguos} socios morosos hace más de 30 días`}
          </Link>
        )}
        {avisosFallidos > 0 && (
          <Link
            href="/morosos"
            className="rounded-control bg-estado-por-vencer-fondo p-3 text-estado-por-vencer"
          >
            {avisosFallidos === 1
              ? '1 aviso no se pudo enviar esta semana'
              : `${avisosFallidos} avisos no se pudieron enviar esta semana`}
          </Link>
        )}
        {morososAntiguos === 0 && avisosFallidos === 0 && conDeudaHoy === 0 && (
          <p className="text-text-strong">Nada pendiente por ahora.</p>
        )}
      </div>
    </Tarjeta>
  );
}
