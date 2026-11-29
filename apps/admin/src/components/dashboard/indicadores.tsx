import {
  formatearPesos,
  mismoDiaDelMesAnterior,
  type FechaISO,
  type ResumenDashboard,
} from '@corexa/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { nombreDeMes, plural } from './formato';

type Finanzas = NonNullable<ResumenDashboard['finanzas']>;

function Cifra({
  titulo,
  valor,
  detalle,
  href,
  destacada = false,
  className,
}: Readonly<{
  titulo: string;
  valor: string;
  detalle: ReactNode;
  href: string;
  /** Las cifras de dinero pesan más que los conteos. */
  destacada?: boolean;
  className: string;
}>) {
  const tamano = destacada ? 'text-2xl sm:text-3xl' : 'text-2xl';
  return (
    <Link
      href={href}
      className={`flex min-w-0 flex-col bg-white p-4 transition-colors hover:bg-surface focus-visible:-outline-offset-2 sm:px-5 ${className}`}
    >
      <span className="text-sm text-text-muted">{titulo}</span>
      <span
        className={`cifras mt-1 font-display font-bold tracking-tight text-text-titulo ${tamano}`}
      >
        {valor}
      </span>
      <span className="mt-1 text-xs text-text-strong sm:text-sm">{detalle}</span>
    </Link>
  );
}

/** Comparación con los mismos días del mes anterior; sin datos previos no hay porcentaje. */
function Comparacion({ variacion, hoy }: Readonly<{ variacion: number | null; hoy: FechaISO }>) {
  const anterior = mismoDiaDelMesAnterior(hoy);
  const dia = Number(anterior.slice(8));
  const mes = nombreDeMes(anterior);
  const periodo = dia === 1 ? `el 1 de ${mes}` : `del 1 al ${dia} de ${mes}`;
  if (variacion === null) return <>Sin ingresos {periodo}</>;
  if (variacion === 0) return <>Igual que {periodo}</>;
  const baja = variacion < 0;
  const porcentaje = Math.abs(variacion).toString().replace('.', ',');
  return (
    <>
      <span className={`font-semibold ${baja ? 'text-estado-moroso' : 'text-estado-al-dia'}`}>
        <span aria-hidden="true">{baja ? '▼ ' : '▲ '}</span>
        {porcentaje}% {baja ? 'menos' : 'más'}
      </span>{' '}
      que {periodo}
    </>
  );
}

function CifraIngresos({
  finanzas,
  hoy,
  className,
}: Readonly<{ finanzas: Finanzas; hoy: FechaISO; className: string }>) {
  return (
    <Cifra
      destacada
      titulo={`Ingresos de ${nombreDeMes(hoy)}`}
      valor={formatearPesos(finanzas.ingresosMes)}
      detalle={<Comparacion variacion={finanzas.variacion} hoy={hoy} />}
      href="/socios"
      className={className}
    />
  );
}

function detalleAsistencia({ hoy, conDeudaHoy }: ResumenDashboard['asistencia']): string {
  if (hoy === null) return 'Aún sin registros';
  return conDeudaHoy > 0 ? `${conDeudaHoy} con deuda` : 'Ninguna con deuda';
}

function detalleNuevos(cantidad: number): string {
  if (cantidad === 0) return 'Ninguno nuevo este mes';
  return plural(cantidad, 'ingresó este mes', 'ingresaron este mes');
}

/**
 * Cifras principales del día. El dinero cobrado solo aparece si la API lo envía; sin él,
 * las renovaciones pendientes son el dato que encabeza.
 */
export function Indicadores({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const { finanzas, renovacionesPendientes, vencenEnSieteDias, asistencia } = datos;
  const columnas =
    finanzas === null
      ? 'xl:grid-cols-[1.35fr_1fr_1fr_1fr]'
      : 'xl:grid-cols-[1.35fr_1.35fr_1fr_1fr_1fr]';
  const anchoPendiente = finanzas === null ? 'col-span-6' : 'col-span-3';
  const conteo = 'col-span-2 xl:col-span-1';
  return (
    <section
      aria-label="Indicadores"
      className={`grid grid-cols-6 gap-px border-b border-borde bg-borde ${columnas}`}
    >
      {finanzas !== null && (
        <CifraIngresos
          finanzas={finanzas}
          hoy={datos.hoy as FechaISO}
          className="col-span-3 xl:col-span-1"
        />
      )}
      <Cifra
        destacada
        titulo="Renovaciones pendientes"
        valor={formatearPesos(renovacionesPendientes.monto)}
        detalle={plural(
          renovacionesPendientes.socios,
          'socio vencido o moroso',
          'socios vencidos o morosos',
        )}
        href="/morosos"
        className={`${anchoPendiente} xl:col-span-1`}
      />
      <Cifra
        titulo="Socios activos"
        valor={String(datos.sociosActivos)}
        detalle={detalleNuevos(datos.sociosNuevosMes)}
        href="/socios"
        className={conteo}
      />
      <Cifra
        titulo="Asistencias de hoy"
        // Sin ningún registro no se muestra un 0 inventado.
        valor={asistencia.hoy === null ? '—' : String(asistencia.hoy)}
        detalle={detalleAsistencia(asistencia)}
        href="/asistencia"
        className={conteo}
      />
      <Cifra
        titulo="Vencen en 7 días"
        valor={String(vencenEnSieteDias.socios)}
        detalle={`${formatearPesos(vencenEnSieteDias.monto)} por renovar`}
        href="/socios?estado=por_vencer"
        className={conteo}
      />
    </section>
  );
}
