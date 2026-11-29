import type { ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { Icono, TRAZOS } from '@/components/ui/icono';
import { plural } from './formato';

/** Lo que conviene resolver hoy. Cada aviso sale de un dato real y lleva a su lista. */
export function Atencion({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const pendientes = [
    {
      cantidad: datos.asistencia.conDeudaHoy,
      texto: ['ingreso con deuda hoy', 'ingresos con deuda hoy'],
      href: '/asistencia?alerta=si',
      icono: TRAZOS.alerta,
      color: 'text-estado-vencido',
    },
    {
      cantidad: datos.alertas.morososAntiguos,
      texto: ['socio moroso hace más de 30 días', 'socios morosos hace más de 30 días'],
      href: '/morosos',
      icono: TRAZOS.triangulo,
      color: 'text-estado-moroso',
    },
    {
      cantidad: datos.alertas.avisosFallidos,
      texto: ['aviso no se pudo enviar esta semana', 'avisos no se pudieron enviar esta semana'],
      href: '/morosos',
      icono: TRAZOS.reloj,
      color: 'text-estado-por-vencer',
    },
  ].filter((pendiente) => pendiente.cantidad > 0);

  return (
    <section className="flex flex-col gap-2 rounded-tarjeta border border-borde bg-white px-4 py-3 sm:px-5 xl:flex-row xl:items-center xl:gap-4">
      <h2 className="shrink-0 text-sm font-bold">Requiere tu atención</h2>
      {pendientes.length === 0 ? (
        <p className="text-sm text-text-muted">Nada pendiente por ahora.</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
          {pendientes.map(({ cantidad, texto: [uno = '', varios = ''], href, icono, color }) => (
            <li key={uno}>
              <Link
                href={href}
                className="flex min-h-11 items-center gap-2 rounded-control border border-borde px-3 text-sm font-medium text-text-titulo transition-colors hover:bg-surface"
              >
                <Icono trazo={icono} className={`size-4 ${color}`} />
                <span className="flex-1">{plural(cantidad, uno, varios)}</span>
                <Icono trazo={TRAZOS.flecha} className="size-4 text-text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
