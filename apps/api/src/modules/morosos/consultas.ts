import {
  dateAFecha,
  TIPOS_REFUERZO,
  type FiltrosMorosos,
  type ListaMorosos,
  type Moroso,
  type TramoAtraso,
  type UltimoRecordatorio,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';
import { aUltimoRecordatorio } from '../recordatorios/ultimo.js';

export const MOROSOS_POR_PAGINA = 50;

/** Días de atraso mínimo y máximo de cada tramo (null: sin límite). */
const TRAMOS: Record<TramoAtraso, readonly [minimo: number | null, maximo: number | null]> = {
  todos: [null, null],
  hasta15: [null, 15],
  de16a30: [16, 30],
  mas30: [31, null],
};

function tramoDe(diasAtraso: number): 'hasta15' | 'de16a30' | 'mas30' {
  if (diasAtraso <= 15) return 'hasta15';
  return diasAtraso <= 30 ? 'de16a30' : 'mas30';
}

/** Cuántos morosos hay en cada tramo y cuánto deben en total. */
async function resumenDeMorosos(tx: ClienteTx): Promise<NonNullable<ListaMorosos['resumen']>> {
  const filas = await tx.$queryRaw<(Omit<FilaDeuda, 'estado'> & { diasAtraso: number })[]>`
    SELECT v.vencimiento, m.dia_pago::int AS "diaPago", p.duracion_dias::int AS "duracionDias",
           p.duracion_meses::int AS "duracionMeses", p.precio AS "precioPlan",
           m.precio_especial AS "precioEspecial", -v.dias_para_vencer AS "diasAtraso"
    FROM v_estado_socios v
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza = 'moroso'`;
  const tramos = {
    hasta15: { socios: 0, monto: 0 },
    de16a30: { socios: 0, monto: 0 },
    mas30: { socios: 0, monto: 0 },
  };
  for (const fila of filas) {
    const tramo = tramoDe(fila.diasAtraso);
    tramos[tramo].socios += 1;
    tramos[tramo].monto += deudaDeFila({ ...fila, estado: 'moroso' }).total;
  }
  const todos = {
    socios: tramos.hasta15.socios + tramos.de16a30.socios + tramos.mas30.socios,
    monto: tramos.hasta15.monto + tramos.de16a30.monto + tramos.mas30.monto,
  };
  return { todos, ...tramos };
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
  telefono: string | null;
  email: string | null;
  planId: string;
  planNombre: string;
  precioPlan: number;
  precioEspecial: number | null;
  duracionDias: number;
  duracionMeses: number | null;
  diaPago: number | null;
  vencimiento: Date;
  diasAtraso: number;
  aceptaWhatsapp: boolean;
  avisoTipo: UltimoRecordatorio['tipo'] | null;
  avisoEstado: UltimoRecordatorio['estado'] | null;
  avisoCanal: UltimoRecordatorio['canal'];
  avisoMotivoOmision: string | null;
  avisoFechaObjetivo: Date | null;
  avisoEnviadoEn: Date | null;
  avisoEntregadoEn: Date | null;
  avisoFalloEntrega: string | null;
  total: bigint;
}

function ultimoRecordatorio(fila: FilaMoroso): UltimoRecordatorio | null {
  const { avisoTipo: tipo, avisoEstado: estado, avisoFechaObjetivo: fechaObjetivo } = fila;
  if (tipo === null || estado === null || fechaObjetivo === null) return null;
  return aUltimoRecordatorio({
    tipo,
    estado,
    fechaObjetivo,
    canal: fila.avisoCanal,
    motivoOmision: fila.avisoMotivoOmision,
    enviadoEn: fila.avisoEnviadoEn,
    entregadoEn: fila.avisoEntregadoEn,
    falloEntrega: fila.avisoFalloEntrega,
  });
}

function aMoroso(fila: FilaMoroso): Moroso {
  const deuda = deudaDeFila({ ...fila, estado: 'moroso' });
  return {
    id: fila.id,
    nombre: fila.nombre,
    apellido: fila.apellido,
    telefono: fila.telefono,
    email: fila.email,
    plan: { id: fila.planId, nombre: fila.planNombre },
    vencimiento: dateAFecha(fila.vencimiento),
    diasAtraso: fila.diasAtraso,
    mesesAdeudados: deuda.periodos,
    montoAdeudado: deuda.total,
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
           p.id::text AS "planId", p.nombre AS "planNombre", p.precio AS "precioPlan",
           vigente.precio_especial AS "precioEspecial", p.duracion_dias::int AS "duracionDias",
           p.duracion_meses::int AS "duracionMeses", vigente.dia_pago::int AS "diaPago",
           v.vencimiento, -v.dias_para_vencer AS "diasAtraso",
           s.acepta_whatsapp AS "aceptaWhatsapp",
           u.tipo::text AS "avisoTipo", u.estado::text AS "avisoEstado",
           u.canal::text AS "avisoCanal", u.motivo_omision AS "avisoMotivoOmision",
           u.fecha_objetivo AS "avisoFechaObjetivo",
           u.enviado_en AS "avisoEnviadoEn", u.entregado_en AS "avisoEntregadoEn",
           u.fallo_entrega AS "avisoFalloEntrega", count(*) OVER () AS "total"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias vigente ON vigente.id = v.membresia_id
    LEFT JOIN LATERAL (
      SELECT r.tipo, r.estado, r.canal, r.motivo_omision, r.fecha_objetivo, r.enviado_en,
             r.entregado_en, r.fallo_entrega
      FROM membresias m
      JOIN recordatorios r ON r.gimnasio_id = m.gimnasio_id AND r.membresia_id = m.id
      WHERE m.socio_id = s.id
        -- Un refuerzo que no salió no le dice nada a recepción.
        AND NOT (r.estado = 'omitido' AND r.tipo::text = ANY(${[...TIPOS_REFUERZO]}::text[]))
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
