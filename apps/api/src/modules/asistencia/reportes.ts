import {
  dateAFecha,
  DIAS_SIN_VENIR,
  diferenciaEnDias,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ReporteAsistencia,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

/** Reportes de asistencia (diseño §4.7). RLS limita todo al gimnasio del contexto. */

const MAXIMO_FRECUENCIA = 200;
const MAXIMO_ALERTAS = 500;
const unDecimal = (valor: number) => Math.round(valor * 10) / 10;

export interface Rango {
  desde: FechaISO;
  hasta: FechaISO;
}

async function porDia(tx: ClienteTx, rango: Rango) {
  const filas = await tx.asistencia.groupBy({
    by: ['fecha'],
    where: {
      anuladaEn: null,
      fecha: { gte: fechaADate(rango.desde), lte: fechaADate(rango.hasta) },
    },
    _count: { _all: true },
  });
  const cuentas = new Map(filas.map((f) => [dateAFecha(f.fecha), f._count._all]));
  const dias = diferenciaEnDias(rango.hasta, rango.desde) + 1;
  return Array.from({ length: dias }, (_, i) => {
    const fecha = sumarDias(rango.desde, i);
    return { fecha, ingresos: cuentas.get(fecha) ?? 0 };
  });
}

/** Promedio por hora de Chile, entre los días que tuvieron algún ingreso. */
async function porHora(tx: ClienteTx, rango: Rango, diasConIngresos: number) {
  const filas = await tx.$queryRaw<{ hora: number; total: number }[]>`
    SELECT extract(hour FROM registrado_en AT TIME ZONE 'America/Santiago')::int AS "hora",
           count(*)::int AS "total"
    FROM asistencias
    WHERE anulada_en IS NULL AND fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    GROUP BY 1`;
  const cuentas = new Map(filas.map((f) => [f.hora, f.total]));
  return Array.from({ length: 24 }, (_, hora) => ({
    hora,
    promedio: diasConIngresos === 0 ? 0 : unDecimal((cuentas.get(hora) ?? 0) / diasConIngresos),
  }));
}

async function frecuencia(tx: ClienteTx, rango: Rango) {
  const socios = await tx.$queryRaw<
    { socioId: string; nombre: string; apellido: string; visitas: number; ultima: Date }[]
  >`
    SELECT s.id::text AS "socioId", s.nombre, s.apellido, count(*)::int AS "visitas",
           max(a.fecha) AS "ultima"
    FROM asistencias a JOIN socios s ON s.id = a.socio_id
    WHERE s.activo AND a.anulada_en IS NULL AND a.fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    GROUP BY s.id
    ORDER BY "visitas" DESC, lower(s.apellido), lower(s.nombre), s.id`;
  const total = socios.reduce((suma, s) => suma + s.visitas, 0);
  return {
    promedio: socios.length === 0 ? 0 : unDecimal(total / socios.length),
    socios: socios.slice(0, MAXIMO_FRECUENCIA).map((s) => ({ ...s, ultima: dateAFecha(s.ultima) })),
  };
}

/**
 * Cada ingreso cuenta en el plan que el socio tenía al entrar; "No vinieron" son los activos
 * que hoy tienen el plan y no entraron en el rango con ninguno. Los ingresos sin plan guardado
 * toman el de su membresía.
 */
export async function porPlan(tx: ClienteTx, rango: Rango): Promise<ReporteAsistencia['porPlan']> {
  const filas = await tx.$queryRaw<
    Omit<ReporteAsistencia['porPlan'][number], 'visitasPorPersona'>[]
  >`
    WITH ingresos AS (
      SELECT a.socio_id, coalesce(a.plan_id, m.plan_id) AS plan_id
      FROM asistencias a LEFT JOIN membresias m ON m.id = a.membresia_id
      WHERE a.anulada_en IS NULL AND a.fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    ),
    uso AS (
      SELECT plan_id, count(*)::int AS ingresos, count(DISTINCT socio_id)::int AS personas
      FROM ingresos
      GROUP BY plan_id
    ),
    hoy AS (
      SELECT m.plan_id,
             count(*) FILTER (
               WHERE NOT EXISTS (SELECT 1 FROM ingresos i WHERE i.socio_id = s.id)
             )::int AS no_vinieron
      FROM socios s
      JOIN membresias m ON m.socio_id = s.id AND m.estado <> 'terminada'
      WHERE s.activo AND s.eliminado_en IS NULL
      GROUP BY m.plan_id
    )
    SELECT p.id::text AS "planId", coalesce(p.nombre, 'Sin plan') AS "plan",
           coalesce(u.ingresos, 0) AS "ingresos", coalesce(u.personas, 0) AS "personas",
           CASE WHEN p.id IS NOT NULL THEN coalesce(h.no_vinieron, 0) END AS "noVinieron"
    FROM uso u
    FULL JOIN hoy h ON h.plan_id = u.plan_id
    LEFT JOIN planes p ON p.id = coalesce(u.plan_id, h.plan_id)
    ORDER BY p.id IS NULL, "ingresos" DESC, lower(p.nombre), p.id`;
  return filas.map((f) => ({
    ...f,
    visitasPorPersona: f.personas === 0 ? 0 : unDecimal(f.ingresos / f.personas),
  }));
}

/**
 * Activos con plan y sin venir hace 15 días o más, contados desde lo más reciente entre el
 * primer ingreso del gimnasio, el alta del socio y el inicio de su membresía.
 */
async function sinVenir(tx: ClienteTx, hoy: FechaISO) {
  const limite = sumarDias(hoy, -DIAS_SIN_VENIR);
  const filas = await tx.$queryRaw<
    { socioId: string; nombre: string; apellido: string; ultima: Date | null }[]
  >`
    WITH validas AS (SELECT socio_id, fecha FROM asistencias WHERE anulada_en IS NULL),
    inicio AS (SELECT min(fecha) AS primera FROM validas),
    ultimas AS (SELECT socio_id, max(fecha) AS ultima FROM validas GROUP BY socio_id)
    SELECT s.id::text AS "socioId", s.nombre, s.apellido, u.ultima AS "ultima"
    FROM socios s
    JOIN membresias m ON m.socio_id = s.id AND m.estado <> 'terminada'
    CROSS JOIN inicio i
    LEFT JOIN ultimas u ON u.socio_id = s.id
    WHERE s.activo
      AND i.primera IS NOT NULL
      AND greatest(i.primera, (s.creado_en AT TIME ZONE 'America/Santiago')::date, m.inicio)
          <= ${limite}::date
      AND (u.ultima IS NULL OR u.ultima <= ${limite}::date)
    ORDER BY u.ultima DESC NULLS LAST, lower(s.apellido), lower(s.nombre), s.id`;
  return filas.map((f) => ({ ...f, ultima: f.ultima === null ? null : dateAFecha(f.ultima) }));
}

async function conAlerta(tx: ClienteTx, rango: Rango) {
  const filas = await tx.asistencia.findMany({
    where: {
      anuladaEn: null,
      fecha: { gte: fechaADate(rango.desde), lte: fechaADate(rango.hasta) },
      alerta: { not: null },
    },
    orderBy: { registradoEn: 'desc' },
    take: MAXIMO_ALERTAS,
    include: { socio: { select: { nombre: true, apellido: true } } },
  });
  return filas.map((f) => ({
    id: f.id,
    socioId: f.socioId,
    nombre: f.socio.nombre,
    apellido: f.socio.apellido,
    registradoEn: f.registradoEn.toISOString(),
    fecha: dateAFecha(f.fecha),
    alerta: f.alerta as ReporteAsistencia['conAlerta'][number]['alerta'],
  }));
}

/**
 * Días distintos por semana contra el máximo del plan con que entró. Una semana cortada por
 * el rango solo puede contar de menos.
 */
async function excedieron(tx: ClienteTx, rango: Rango) {
  const filas = await tx.$queryRaw<
    {
      socioId: string;
      nombre: string;
      apellido: string;
      semana: Date;
      dias: number;
      maximo: number;
    }[]
  >`
    SELECT s.id::text AS "socioId", s.nombre, s.apellido,
           date_trunc('week', a.fecha)::date AS "semana",
           count(DISTINCT a.fecha)::int AS "dias", p.visitas_semana::int AS "maximo"
    FROM asistencias a
    LEFT JOIN membresias m ON m.id = a.membresia_id
    JOIN planes p ON p.id = coalesce(a.plan_id, m.plan_id)
    JOIN socios s ON s.id = a.socio_id
    WHERE a.anulada_en IS NULL AND p.visitas_semana IS NOT NULL
      AND a.fecha BETWEEN ${rango.desde}::date AND ${rango.hasta}::date
    GROUP BY s.id, s.nombre, s.apellido, "semana", p.visitas_semana
    HAVING count(DISTINCT a.fecha) > p.visitas_semana
    ORDER BY "semana" DESC, lower(s.apellido), lower(s.nombre), s.id`;
  return filas.map((f) => ({ ...f, semana: dateAFecha(f.semana) }));
}

export async function reporteDeAsistencia(
  tx: ClienteTx,
  rango: Rango,
  ahora: Date,
): Promise<ReporteAsistencia> {
  const dias = await porDia(tx, rango);
  return {
    ...rango,
    porDia: dias,
    porHora: await porHora(tx, rango, dias.filter((d) => d.ingresos > 0).length),
    frecuencia: await frecuencia(tx, rango),
    sinVenir: await sinVenir(tx, hoyEnChile(ahora)),
    conAlerta: await conAlerta(tx, rango),
    excedieron: await excedieron(tx, rango),
    porPlan: await porPlan(tx, rango),
  };
}

/** Lo que muestra el Dashboard. `hoy` es null si el gimnasio nunca ha registrado ingresos. */
export async function asistenciaDeHoy(tx: ClienteTx, ahora: Date) {
  const fecha = fechaADate(hoyEnChile(ahora));
  const alguna = await tx.asistencia.findFirst({
    where: { anuladaEn: null },
    select: { id: true },
  });
  if (alguna === null) return { hoy: null, conDeudaHoy: 0 };
  return {
    hoy: await tx.asistencia.count({ where: { fecha, anuladaEn: null } }),
    conDeudaHoy: await tx.asistencia.count({
      where: { fecha, anuladaEn: null, alerta: 'con_deuda' },
    }),
  };
}
