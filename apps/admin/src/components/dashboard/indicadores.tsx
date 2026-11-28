import { formatearPesos, type ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { nombreDeMes } from './formato';

function Indicador({
  titulo,
  valor,
  detalle,
  color,
  href,
}: Readonly<{ titulo: string; valor: string; detalle: ReactNode; color: string; href: string }>) {
  return (
    <Link
      href={href}
      className="rounded-tarjeta border border-borde bg-white p-4 transition-shadow hover:shadow-flotante"
    >
      <p className="text-sm text-text-strong">{titulo}</p>
      <p className="cifras mt-1 font-display text-3xl font-bold text-text-titulo">{valor}</p>
      <p className={`mt-1 text-sm font-semibold ${color}`}>{detalle}</p>
    </Link>
  );
}

function textoVariacion(variacion: number | null): { texto: string; color: string } {
  if (variacion === null) {
    return { texto: 'Sin ingresos en el período anterior', color: 'text-text-strong' };
  }
  const porcentaje = `${Math.abs(variacion).toString().replace('.', ',')}%`;
  if (variacion < 0) {
    return { texto: `▼ ${porcentaje} vs. mismo período anterior`, color: 'text-estado-moroso' };
  }
  return { texto: `▲ ${porcentaje} vs. mismo período anterior`, color: 'text-estado-al-dia' };
}

function plural(cantidad: number, uno: string, varios: string): string {
  return `${cantidad} ${cantidad === 1 ? uno : varios}`;
}

/** Los cuatro indicadores principales. El dinero ingresado solo aparece si la API lo envía. */
export function Indicadores({ datos }: Readonly<{ datos: ResumenDashboard }>) {
  const { finanzas, renovacionesPendientes, vencenEnSieteDias } = datos;
  const variacion = finanzas === null ? null : textoVariacion(finanzas.variacion);
  return (
    <section
      aria-label="Indicadores"
      className={`grid gap-3 sm:grid-cols-2 ${finanzas === null ? 'xl:grid-cols-4' : 'xl:grid-cols-5'}`}
    >
      {finanzas !== null && variacion !== null && (
        <Indicador
          titulo={`Ingresos de ${nombreDeMes(datos.hoy)}`}
          valor={formatearPesos(finanzas.ingresosMes)}
          detalle={variacion.texto}
          color={variacion.color}
          href="/socios"
        />
      )}
      <Indicador
        titulo="Socios activos"
        valor={String(datos.sociosActivos)}
        detalle={plural(datos.sociosNuevosMes, 'registrado este mes', 'registrados este mes')}
        color="text-estado-al-dia"
        href="/socios"
      />
      <Indicador
        titulo="Asistencias de hoy"
        // Sin ningún registro no se muestra un 0 inventado.
        valor={datos.asistencia.hoy === null ? '—' : String(datos.asistencia.hoy)}
        detalle={datos.asistencia.hoy === null ? 'Aún sin registros' : 'Ver los ingresos'}
        color="text-text-strong"
        href="/asistencia"
      />
      <Indicador
        titulo="Renovaciones pendientes"
        valor={formatearPesos(renovacionesPendientes.monto)}
        detalle={plural(
          renovacionesPendientes.socios,
          'socio vencido o moroso',
          'socios vencidos o morosos',
        )}
        color="text-estado-vencido"
        href="/morosos"
      />
      <Indicador
        titulo="Vencen en 7 días"
        valor={String(vencenEnSieteDias.socios)}
        detalle={`${formatearPesos(vencenEnSieteDias.monto)} por renovar`}
        color="text-estado-por-vencer"
        href="/socios?estado=por_vencer"
      />
    </section>
  );
}
