import { formatearFecha, formatearPesos, type FechaISO, type ReporteMes } from '@corexa/shared';
import Link from 'next/link';
import { plural } from '@/components/dashboard/formato';
import { CLASE_ENLACE_PANEL, Tarjeta } from '@/components/ui/tarjeta';
import { cantidad, Cifra } from './cifra';

interface Total {
  nombre: string;
  valor: string;
  nota: string;
  enlace: string;
  destino: string;
}

function notaDeuda(socios: number): string {
  if (socios === 0) return 'Nadie debe';
  return socios === 1 ? '1 socio debe' : `${socios} socios deben`;
}

function totales({ porCobrar, socios, asistencia }: ReporteMes, conRescate: boolean): Total[] {
  const lista: Total[] = [
    {
      nombre: 'Por cobrar',
      valor: formatearPesos(porCobrar.total),
      nota: notaDeuda(porCobrar.socios),
      enlace: 'Ver a quién cobrar',
      destino: '/',
    },
    {
      nombre: 'Socios activos',
      valor: cantidad(socios.activos),
      nota: `${socios.alDia} al día y ${socios.porVencer} por vencer`,
      enlace: 'Ver socios',
      destino: '/socios',
    },
    {
      nombre: 'Socios morosos',
      valor: cantidad(socios.morosos),
      nota: `Además, ${plural(socios.vencidos, 'vencido', 'vencidos')}`,
      enlace: 'Ver morosos',
      destino: '/morosos',
    },
  ];
  if (asistencia !== null) {
    lista.push({
      nombre: 'Dejaron de venir',
      valor: cantidad(asistencia.sinVenir),
      nota: '15 días o más sin entrar',
      enlace: 'Ver quiénes son',
      destino: `/asistencia?vista=${conRescate ? 'rescate' : 'reportes'}`,
    });
  }
  return lista;
}

/** Los totales de hoy: no cambian con el mes elegido y por eso van aparte, con su fecha. */
export function ComoEstaHoy({
  datos,
  conRescate,
}: Readonly<{ datos: ReporteMes; conRescate: boolean }>) {
  // Sin asistencia son tres tarjetas: la rejilla no deja un hueco.
  const columnas = datos.asistencia === null ? 'sm:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4';
  return (
    <section className="mt-2">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-lg font-bold">Cómo está hoy</h2>
        <p className="text-sm text-text-muted">
          Al {formatearFecha(datos.hoy as FechaISO)}. No cambia con el mes que elijas.
        </p>
      </div>
      <div className={`grid gap-3 sm:gap-4 ${columnas}`}>
        {totales(datos, conRescate).map((total) => (
          <Tarjeta key={total.nombre} className="min-w-0">
            <Cifra nombre={total.nombre} valor={total.valor} nota={total.nota} />
            <Link
              href={total.destino}
              className={`-mb-2 inline-flex min-h-11 items-center ${CLASE_ENLACE_PANEL}`}
            >
              {total.enlace}
            </Link>
          </Tarjeta>
        ))}
      </div>
    </section>
  );
}
