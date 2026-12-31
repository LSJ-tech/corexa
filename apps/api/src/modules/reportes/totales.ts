import { fechaADate, type FechaISO, type ReporteMes } from '@corexa/shared';
import type { DatosInforme } from '../exportaciones/informe-datos.js';
import { horasConIngresos, resumenDeIngresos } from '../exportaciones/informe-tarjetas.js';

/**
 * Los totales que muestra la página Reportes, sacados de los mismos datos que el Excel del mes.
 * De las personas solo salen cantidades y sumas: se arma campo por campo para que no se cuele
 * ninguna.
 */

type Asistencia = NonNullable<DatosInforme['asistencia']>;

const unDecimal = (valor: number) => Math.round(valor * 10) / 10;

/** De 1 (lunes) a 7 (domingo). La fecha es medianoche UTC: no depende de la zona del equipo. */
const diaDeLaSemana = (fecha: Asistencia['porDia'][number]['fecha']) =>
  ((fechaADate(fecha as FechaISO).getUTCDay() + 6) % 7) + 1;

function porDiaSemana(porDia: Asistencia['porDia']) {
  return Array.from({ length: 7 }, (_, i) => {
    const delDia = porDia.filter((d) => d.ingresos > 0 && diaDeLaSemana(d.fecha) === i + 1);
    const total = delDia.reduce((suma, d) => suma + d.ingresos, 0);
    return { dia: i + 1, promedio: delDia.length === 0 ? 0 : unDecimal(total / delDia.length) };
  });
}

function totalesDeAsistencia(asistencia: DatosInforme['asistencia']): ReporteMes['asistencia'] {
  if (asistencia === null) return null;
  const { total, promedioPorDia } = resumenDeIngresos(asistencia.porDia);
  return {
    ingresos: total,
    promedioPorDia,
    porHora: horasConIngresos(asistencia.porHora),
    porDiaSemana: porDiaSemana(asistencia.porDia),
    sinVenir: asistencia.sinVenir.length,
    porPlan: asistencia.porPlan
      .filter((p) => p.ingresos > 0)
      .map(({ plan, ingresos }) => ({ plan, ingresos })),
  };
}

export function totalesDelMes(datos: DatosInforme): ReporteMes {
  const { mes, desde, hasta, hoy, enCurso, cobrado, porMes, porMedio, porPlan, socios } = datos;
  return {
    mes,
    desde,
    hasta,
    hoy,
    enCurso,
    cobrado,
    porMes,
    porMedio,
    porPlan,
    socios,
    porCobrar: {
      socios: datos.porCobrar.length,
      total: datos.porCobrar.reduce((suma, s) => suma + s.total, 0),
    },
    asistencia: totalesDeAsistencia(datos.asistencia),
  };
}
