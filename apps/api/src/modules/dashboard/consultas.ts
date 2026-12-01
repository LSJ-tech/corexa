import {
  dateAFecha,
  fechaADate,
  hoyEnChile,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarDias,
  sumarMeses,
  variacionPorcentual,
  type FechaISO,
  type FiltrosPorCobrar,
  type PorCobrar,
  type ResumenDashboard,
} from '@corexa/shared';
import { asistenciaDeHoy } from '../asistencia/reportes.js';
import type { ClienteTx } from '../../lib/db/index.js';
import { contarPorEstado } from '../socios/consultas.js';

/** Fórmulas en docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md. Todo pasa por RLS. */

const DIAS_PROXIMOS = 7;
const DIAS_MOROSO_ANTIGUO = 30;
const MESES_EN_GRAFICO = 6;
const FILAS_POR_COBRAR = 10;
/** Un plan más corto (un pase diario) no se puede dar por renovado: no se proyecta. */
const DIAS_MINIMOS_PROYECTABLES = 28;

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

/**
 * Lo que vence de hoy a fin de mes, por plan, con lo que paga cada uno. Es una estimación:
 * supone que renuevan. Lo ya atrasado queda fuera (va aparte).
 */
async function proyeccion(tx: ClienteTx, hoy: FechaISO, cobrado: number) {
  const finDeMes = sumarDias(sumarMeses(hoy, 1), -1);
  const filas = await tx.$queryRaw<{ plan: string; socios: bigint; monto: bigint }[]>`
    SELECT p.nombre AS "plan", count(*) AS "socios",
           sum(coalesce(m.precio_especial, p.precio)) AS "monto"
    FROM v_estado_socios v
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_membresia = 'activa'
      AND v.vencimiento BETWEEN ${hoy}::date AND ${finDeMes}::date
      AND (p.duracion_meses IS NOT NULL OR p.duracion_dias >= ${DIAS_MINIMOS_PROYECTABLES})
    GROUP BY p.id, p.nombre
    ORDER BY 3 DESC, p.nombre`;
  const porPlan = filas.map((f) => ({
    plan: f.plan,
    socios: Number(f.socios),
    monto: Number(f.monto),
  }));
  const porVencer = {
    socios: porPlan.reduce((suma, f) => suma + f.socios, 0),
    monto: porPlan.reduce((suma, f) => suma + f.monto, 0),
  };
  return { porVencer, esperado: cobrado + porVencer.monto, porPlan };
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
    proyeccion: await proyeccion(tx, hoy, ingresosMes),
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

/** Por estado, cuántos hay que cobrar y cuánto pagan al renovar. */
async function montosPorCobrar(tx: ClienteTx) {
  const filas = await tx.$queryRaw<{ estado: string; socios: bigint; monto: bigint }[]>`
    SELECT v.estado_cobranza AS "estado", count(*) AS "socios",
           sum(coalesce(m.precio_especial, p.precio)) AS "monto"
    FROM v_estado_socios v
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza IN ('por_vencer', 'vencido', 'moroso')
    GROUP BY v.estado_cobranza`;
  const de = (estado: string) => {
    const fila = filas.find((f) => f.estado === estado);
    return { socios: Number(fila?.socios ?? 0), monto: Number(fila?.monto ?? 0) };
  };
  return { por_vencer: de('por_vencer'), vencido: de('vencido'), moroso: de('moroso') };
}

interface FilaPorCobrar {
  id: string;
  nombre: string;
  apellido: string;
  telefono: string;
  aceptaWhatsapp: boolean;
  plan: string;
  vencimiento: Date;
  diasParaVencer: number;
  estadoCobranza: PorCobrar['socios'][number]['estadoCobranza'];
  monto: number;
  total: bigint;
}

/**
 * A quién cobrar, por urgencia: primero lo que vence antes (hoy), después los vencidos y
 * al final los morosos, en ambos casos del atraso más reciente al más antiguo.
 */
export async function listaPorCobrar(tx: ClienteTx, filtros: FiltrosPorCobrar): Promise<PorCobrar> {
  const estado = filtros.estado ?? null;
  const filas = await tx.$queryRaw<FilaPorCobrar[]>`
    SELECT s.id::text AS "id", s.nombre, s.apellido, s.telefono,
           s.acepta_whatsapp AS "aceptaWhatsapp", p.nombre AS "plan", v.vencimiento,
           v.dias_para_vencer AS "diasParaVencer", v.estado_cobranza AS "estadoCobranza",
           coalesce(m.precio_especial, p.precio) AS "monto", count(*) OVER () AS "total"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza IN ('por_vencer', 'vencido', 'moroso')
      AND (${estado}::text IS NULL OR v.estado_cobranza = ${estado}::text)
    ORDER BY CASE v.estado_cobranza WHEN 'por_vencer' THEN 0 WHEN 'vencido' THEN 1 ELSE 2 END,
             CASE WHEN v.estado_cobranza = 'por_vencer' THEN v.dias_para_vencer
                  ELSE -v.dias_para_vencer END,
             lower(s.apellido), lower(s.nombre), s.id
    LIMIT ${FILAS_POR_COBRAR}`;
  return {
    // La respuesta se filtra por su esquema: la columna `total` no sale.
    socios: filas.map((fila) => ({ ...fila, vencimiento: dateAFecha(fila.vencimiento) })),
    total: Number(filas[0]?.total ?? 0),
  };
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
    WHERE fecha_ingreso BETWEEN ${primerDiaDelMes(hoy)}::date AND ${hoy}::date`;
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
    porCobrar: await montosPorCobrar(tx),
    vencenEnSieteDias: await vencenPronto(tx),
    alertas: await alertas(tx),
    finanzas: opciones.conFinanzas ? await finanzas(tx, hoy) : null,
    asistencia: await asistenciaDeHoy(tx, new Date()),
  };
}
