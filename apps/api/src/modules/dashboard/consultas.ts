import {
  dateAFecha,
  fechaADate,
  hoyEnChile,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarMeses,
  variacionPorcentual,
  type FechaISO,
  type ResumenDashboard,
} from '@corexa/shared';
import { asistenciaDeHoy } from '../asistencia/reportes.js';
import type { ClienteTx } from '../../lib/db/index.js';
import { contarPorEstado } from '../socios/consultas.js';

/** Fórmulas en docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md. Todo pasa por RLS. */

const DIAS_PROXIMOS = 7;
const DIAS_MOROSO_ANTIGUO = 30;
const MESES_EN_GRAFICO = 6;

async function sumaPagos(tx: ClienteTx, desde: FechaISO, hasta: FechaISO): Promise<number> {
  const { _sum } = await tx.pago.aggregate({
    where: { anulado: false, fechaPago: { gte: fechaADate(desde), lte: fechaADate(hasta) } },
    _sum: { monto: true },
  });
  return _sum.monto ?? 0;
}

async function porMes(tx: ClienteTx, hoy: FechaISO) {
  const desde = sumarMeses(hoy, 1 - MESES_EN_GRAFICO);
  const filas = await tx.$queryRaw<{ mes: Date; monto: bigint }[]>`
    SELECT date_trunc('month', fecha_pago)::date AS "mes", sum(monto) AS "monto"
    FROM pagos
    WHERE NOT anulado AND fecha_pago BETWEEN ${desde}::date AND ${hoy}::date
    GROUP BY 1`;
  const montos = new Map(filas.map((fila) => [dateAFecha(fila.mes), Number(fila.monto)]));
  return Array.from({ length: MESES_EN_GRAFICO }, (_, i) => {
    const mes = sumarMeses(hoy, i + 1 - MESES_EN_GRAFICO);
    return { mes, monto: montos.get(mes) ?? 0 };
  });
}

async function porMedio(tx: ClienteTx, hoy: FechaISO) {
  const grupos = await tx.pago.groupBy({
    by: ['medio'],
    where: {
      anulado: false,
      fechaPago: { gte: fechaADate(primerDiaDelMes(hoy)), lte: fechaADate(hoy) },
    },
    _sum: { monto: true },
  });
  const totales = { efectivo: 0, transferencia: 0, tarjeta: 0, link: 0 };
  for (const grupo of grupos) totales[grupo.medio] = grupo._sum.monto ?? 0;
  return totales;
}

async function finanzas(
  tx: ClienteTx,
  hoy: FechaISO,
): Promise<NonNullable<ResumenDashboard['finanzas']>> {
  // En serie: es la misma transacción (una sola conexión).
  const ingresosMes = await sumaPagos(tx, primerDiaDelMes(hoy), hoy);
  const anterior = mismoDiaDelMesAnterior(hoy);
  const ingresosMismoPeriodoAnterior = await sumaPagos(tx, primerDiaDelMes(anterior), anterior);
  return {
    ingresosMes,
    ingresosMismoPeriodoAnterior,
    variacion: variacionPorcentual(ingresosMes, ingresosMismoPeriodoAnterior),
    meses: await porMes(tx, hoy),
    porMedio: await porMedio(tx, hoy),
  };
}

async function renovacionesPendientes(tx: ClienteTx) {
  const [fila] = await tx.$queryRaw<{ socios: bigint; monto: bigint }[]>`
    SELECT count(*) AS "socios",
           coalesce(sum(coalesce(m.precio_especial, p.precio)), 0) AS "monto"
    FROM v_estado_socios v
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza IN ('vencido', 'moroso')`;
  return { socios: Number(fila?.socios ?? 0), monto: Number(fila?.monto ?? 0) };
}

interface FilaProximo {
  socioId: string;
  nombre: string;
  plan: string;
  precio: number;
  vencimiento: Date;
  total: bigint;
  monto: bigint;
}

async function vencenPronto(tx: ClienteTx) {
  const filas = await tx.$queryRaw<FilaProximo[]>`
    SELECT s.id::text AS "socioId", s.nombre || ' ' || s.apellido AS "nombre",
           p.nombre AS "plan", coalesce(m.precio_especial, p.precio) AS "precio", v.vencimiento,
           count(*) OVER () AS "total",
           sum(coalesce(m.precio_especial, p.precio)) OVER () AS "monto"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_membresia = 'activa'
      AND v.dias_para_vencer BETWEEN 0 AND ${DIAS_PROXIMOS}
    ORDER BY v.vencimiento, s.apellido, s.nombre
    LIMIT 5`;
  return {
    socios: Number(filas[0]?.total ?? 0),
    monto: Number(filas[0]?.monto ?? 0),
    proximos: filas.map((fila) => ({
      socioId: fila.socioId,
      nombre: fila.nombre,
      plan: fila.plan,
      precio: fila.precio,
      vencimiento: dateAFecha(fila.vencimiento),
    })),
  };
}

async function alertas(tx: ClienteTx) {
  const [fila] = await tx.$queryRaw<{ antiguos: bigint; fallidos: bigint }[]>`
    SELECT
      (SELECT count(*) FROM v_estado_socios
        WHERE socio_activo AND estado_cobranza = 'moroso'
          AND dias_para_vencer < ${-DIAS_MOROSO_ANTIGUO}) AS "antiguos",
      (SELECT count(*) FROM recordatorios
        WHERE estado = 'fallido' AND creado_en >= now() - interval '7 days') AS "fallidos"`;
  return {
    morososAntiguos: Number(fila?.antiguos ?? 0),
    avisosFallidos: Number(fila?.fallidos ?? 0),
  };
}

async function nuevosDelMes(tx: ClienteTx, hoy: FechaISO): Promise<number> {
  const [fila] = await tx.$queryRaw<{ cantidad: bigint }[]>`
    SELECT count(*) AS "cantidad" FROM socios
    WHERE (creado_en AT TIME ZONE 'America/Santiago')::date >= ${primerDiaDelMes(hoy)}::date`;
  return Number(fila?.cantidad ?? 0);
}

export async function resumenDashboard(
  tx: ClienteTx,
  opciones: { conFinanzas: boolean },
): Promise<ResumenDashboard> {
  const hoy = hoyEnChile();
  const estados = await contarPorEstado(tx);
  return {
    hoy,
    ...estados,
    sociosNuevosMes: await nuevosDelMes(tx, hoy),
    renovacionesPendientes: await renovacionesPendientes(tx),
    vencenEnSieteDias: await vencenPronto(tx),
    alertas: await alertas(tx),
    finanzas: opciones.conFinanzas ? await finanzas(tx, hoy) : null,
    asistencia: await asistenciaDeHoy(tx, new Date()),
  };
}
