'use client';

import { esquemaReporteMes, type ReporteMes } from '@corexa/shared';
import type { ReactNode } from 'react';
import { plural } from '@/components/dashboard/formato';
import { ErrorCarga } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';
import { BarrasHorizontales, BarrasVerticales, type DatoVertical } from './barras';
import { cantidad } from './cifra';
import { Cobrado, TotalesDelMes } from './cobrado';
import { ComoEstaHoy } from './hoy';

/** Cuántos planes se muestran antes de "Ver todos". */
const PLANES_VISIBLES = 8;

/** De lunes (1) a domingo (7). */
const DIAS = [
  { eje: 'Lun', nombre: 'lunes' },
  { eje: 'Mar', nombre: 'martes' },
  { eje: 'Mié', nombre: 'miércoles' },
  { eje: 'Jue', nombre: 'jueves' },
  { eje: 'Vie', nombre: 'viernes' },
  { eje: 'Sáb', nombre: 'sábado' },
  { eje: 'Dom', nombre: 'domingo' },
];

type Asistencia = NonNullable<ReporteMes['asistencia']>;

/** Una barra de ingresos promedio: "19 h: 12,1". */
function datoPromedio(eje: string, nombre: string, promedio: number): DatoVertical {
  const valor = String(promedio).replace('.', ',');
  const unidad = promedio === 1 ? 'ingreso' : 'ingresos';
  return {
    eje,
    valor: promedio,
    texto: `${eje}: ${valor}`,
    descripcion: `${nombre}: ${valor} ${unidad} en promedio`,
  };
}

function Panel({
  titulo,
  detalle,
  vacio,
  className,
  children,
}: Readonly<{
  titulo: string;
  detalle: string;
  /** Lo que se dice en vez del gráfico cuando no hay datos. */
  vacio: string | null;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <Tarjeta className={`min-w-0 ${className ?? ''}`}>
      <TituloPanel titulo={titulo} />
      <p className="mb-4 text-sm text-text-muted">{detalle}</p>
      {vacio === null ? children : <p className="text-sm text-text-strong">{vacio}</p>}
    </Tarjeta>
  );
}

function Dinero({ datos }: Readonly<{ datos: ReporteMes }>) {
  const sinPagos = 'Sin pagos en el mes';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        titulo="Cobrado por plan"
        detalle="Según el plan que tiene hoy cada socio"
        vacio={datos.porPlan.length === 0 ? sinPagos : null}
      >
        <BarrasHorizontales
          etiqueta="Cobrado por plan"
          limite={PLANES_VISIBLES}
          filas={datos.porPlan.map((p) => ({
            nombre: p.plan,
            detalle: plural(p.pagos, 'pago', 'pagos'),
            monto: p.monto,
          }))}
        />
      </Panel>
      <Panel
        titulo="Cobrado por medio de pago"
        detalle="Cómo entró el dinero del mes"
        vacio={datos.porMedio.length === 0 ? sinPagos : null}
      >
        <BarrasHorizontales
          etiqueta="Cobrado por medio de pago"
          filas={datos.porMedio.map((m) => ({ nombre: m.medio, monto: m.monto }))}
        />
      </Panel>
    </div>
  );
}

function Llegadas({ asistencia }: Readonly<{ asistencia: Asistencia }>) {
  const vacio = asistencia.ingresos === 0 ? 'Sin ingresos en el mes' : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel titulo="A qué hora vienen" detalle="Ingresos por hora, promedio por día" vacio={vacio}>
        <BarrasVerticales
          etiqueta="Ingresos por hora"
          datos={asistencia.porHora.map((h) =>
            datoPromedio(`${h.hora} h`, plural(h.hora, 'hora', 'horas'), h.promedio),
          )}
        />
      </Panel>
      <Panel
        titulo="Qué días vienen"
        detalle="Ingresos por día de la semana, promedio"
        vacio={vacio}
      >
        <BarrasVerticales
          etiqueta="Ingresos por día de la semana"
          datos={asistencia.porDiaSemana.map((d) => {
            const dia = DIAS[d.dia - 1];
            return datoPromedio(dia?.eje ?? '', dia?.nombre ?? '', d.promedio);
          })}
        />
      </Panel>
      <Panel
        titulo="Ingresos por plan"
        detalle="Según el plan que tenía cada socio al entrar"
        vacio={vacio}
        className="lg:col-span-2"
      >
        <BarrasHorizontales
          etiqueta="Ingresos por plan"
          limite={PLANES_VISIBLES}
          formato={cantidad}
          filas={asistencia.porPlan.map((p) => ({ nombre: p.plan, monto: p.ingresos }))}
        />
      </Panel>
    </div>
  );
}

/** La forma del tablero mientras llegan los datos: así nada salta al aparecer. */
function EsqueletoTablero() {
  const bloque = 'animate-pulse rounded-tarjeta bg-borde';
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Cargando…</span>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className={`h-96 xl:h-80 lg:col-span-2 ${bloque}`} />
        <div className={`h-72 lg:h-auto ${bloque}`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`h-80 ${bloque}`} />
        <div className={`h-80 ${bloque}`} />
      </div>
      <div className={`h-40 ${bloque}`} />
    </div>
  );
}

/** Los totales del mes elegido y, aparte, cómo está el gimnasio hoy. */
export function Tablero({
  mes,
  meses,
  conRescate,
}: Readonly<{ mes: string; meses: string[]; conRescate: boolean }>) {
  // Mientras carga otro mes no hay datos: nunca quedan números de un mes con el título de otro.
  const { datos, error, recargar } = useConsulta(
    () => pedir(`/v1/reportes/mes?mes=${mes}`, { esquema: esquemaReporteMes }),
    mes,
  );
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (datos === null) return <EsqueletoTablero />;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Cobrado datos={datos} meses={meses} className="lg:col-span-2" />
        <TotalesDelMes datos={datos} />
      </div>
      <Dinero datos={datos} />
      {datos.asistencia !== null && <Llegadas asistencia={datos.asistencia} />}
      <ComoEstaHoy datos={datos} conRescate={conRescate} />
    </div>
  );
}
