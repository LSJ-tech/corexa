import {
  dateAFecha,
  hoyEnChile,
  type FiltrosMorosos,
  type ListaMorosos,
  type Moroso,
  type TramoAtraso,
  type UltimoRecordatorio,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';

export const MOROSOS_POR_PAGINA = 50;

/** Días de atraso mínimo y máximo de cada tramo (null: sin límite). */
const TRAMOS: Record<TramoAtraso, readonly [minimo: number | null, maximo: number | null]> = {
  todos: [null, null],
  hasta15: [null, 15],
  de16a30: [16, 30],
  mas30: [31, null],
};

/** Cuántos morosos hay en cada tramo y cuánto pagan al renovar. */
async function resumenDeMorosos(tx: ClienteTx): Promise<NonNullable<ListaMorosos['resumen']>> {
  const filas = await tx.$queryRaw<{ tramo: TramoAtraso; socios: bigint; monto: bigint }[]>`
    SELECT CASE WHEN -v.dias_para_vencer <= 15 THEN 'hasta15'
                WHEN -v.dias_para_vencer <= 30 THEN 'de16a30'
                ELSE 'mas30' END AS "tramo",
           count(*) AS "socios", sum(coalesce(m.precio_especial, p.precio)) AS "monto"
    FROM v_estado_socios v
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza = 'moroso'
    GROUP BY 1`;
  const de = (tramo: TramoAtraso) => {
    const fila = filas.find((f) => f.tramo === tramo);
    return { socios: Number(fila?.socios ?? 0), monto: Number(fila?.monto ?? 0) };
  };
  const hasta15 = de('hasta15');
  const de16a30 = de('de16a30');
  const mas30 = de('mas30');
  const todos = {
    socios: hasta15.socios + de16a30.socios + mas30.socios,
    monto: hasta15.monto + de16a30.monto + mas30.monto,
  };
  return { todos, hasta15, de16a30, mas30 };
}

export async function totalDeMorosos(tx: ClienteTx): Promise<number> {
  const [fila] = await tx.$queryRaw<{ total: bigint }[]>`
    SELECT count(*) AS "total" FROM v_estado_socios
    WHERE socio_activo AND estado_cobranza = 'moroso'`;
  return Number(fila?.total ?? 0);
}

interface FilaMoroso {
  id: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email: string | null;
  planId: string;
  planNombre: string;
  planPrecio: number;
  vencimiento: Date;
  diasAtraso: number;
  aceptaWhatsapp: boolean;
  avisoTipo: UltimoRecordatorio['tipo'] | null;
  avisoEstado: UltimoRecordatorio['estado'] | null;
  avisoCanal: UltimoRecordatorio['canal'];
  avisoFechaObjetivo: Date | null;
  avisoEnviadoEn: Date | null;
  total: bigint;
}

function ultimoRecordatorio(fila: FilaMoroso): UltimoRecordatorio | null {
  const { avisoTipo: tipo, avisoEstado: estado, avisoFechaObjetivo: objetivo } = fila;
  if (tipo === null || estado === null || objetivo === null) return null;
  const fecha = fila.avisoEnviadoEn ? hoyEnChile(fila.avisoEnviadoEn) : dateAFecha(objetivo);
  return { fecha, canal: fila.avisoCanal, estado, tipo };
}

function aMoroso(fila: FilaMoroso): Moroso {
  return {
    id: fila.id,
    nombre: fila.nombre,
    apellido: fila.apellido,
    telefono: fila.telefono,
    email: fila.email,
    plan: { id: fila.planId, nombre: fila.planNombre },
    vencimiento: dateAFecha(fila.vencimiento),
    diasAtraso: fila.diasAtraso,
    renovacionPendiente: fila.planPrecio,
    aceptaWhatsapp: fila.aceptaWhatsapp,
    ultimoRecordatorio: ultimoRecordatorio(fila),
  };
}

/**
 * Socios activos en estado moroso (vista v_estado_socios), los más atrasados primero, con
 * el último aviso de cada uno (de cualquier membresía, tipo y estado). Corre dentro de la
 * transacción con contexto: RLS deja ver solo lo del gimnasio.
 */
export async function listarMorosos(tx: ClienteTx, filtros: FiltrosMorosos): Promise<ListaMorosos> {
  const desplazamiento = (filtros.pagina - 1) * MOROSOS_POR_PAGINA;
  const [minimo, maximo] = TRAMOS[filtros.atraso];
  const filas = await tx.$queryRaw<FilaMoroso[]>`
    SELECT s.id::text AS "id", s.nombre, s.apellido, s.telefono, s.email,
           p.id::text AS "planId", p.nombre AS "planNombre", coalesce(vigente.precio_especial, p.precio) AS "planPrecio",
           v.vencimiento, -v.dias_para_vencer AS "diasAtraso",
           s.acepta_whatsapp AS "aceptaWhatsapp",
           u.tipo::text AS "avisoTipo", u.estado::text AS "avisoEstado",
           u.canal::text AS "avisoCanal", u.fecha_objetivo AS "avisoFechaObjetivo",
           u.enviado_en AS "avisoEnviadoEn", count(*) OVER () AS "total"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias vigente ON vigente.id = v.membresia_id
    LEFT JOIN LATERAL (
      SELECT r.tipo, r.estado, r.canal, r.fecha_objetivo, r.enviado_en
      FROM membresias m
      JOIN recordatorios r ON r.gimnasio_id = m.gimnasio_id AND r.membresia_id = m.id
      WHERE m.socio_id = s.id
      ORDER BY r.creado_en DESC, r.id DESC
      LIMIT 1
    ) u ON true
    WHERE v.socio_activo AND v.estado_cobranza = 'moroso'
      AND (${minimo}::int IS NULL OR -v.dias_para_vencer >= ${minimo}::int)
      AND (${maximo}::int IS NULL OR -v.dias_para_vencer <= ${maximo}::int)
    ORDER BY v.dias_para_vencer, lower(s.apellido), lower(s.nombre), s.id
    LIMIT ${MOROSOS_POR_PAGINA} OFFSET ${desplazamiento}`;

  return {
    morosos: filas.map(aMoroso),
    total: Number(filas[0]?.total ?? 0),
    pagina: filtros.pagina,
    porPagina: MOROSOS_POR_PAGINA,
    resumen: await resumenDeMorosos(tx),
  };
}
