import {
  fechaADate,
  hoyEnChile,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarDias,
  sumarMeses,
  variacionPorcentual,
  type FechaISO,
  type MedioPago,
  type ReporteAsistencia,
  type TipoAjusteVencimiento,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { reporteDeAsistencia, type Rango } from '../asistencia/reportes.js';
import { porMes, sociosIngresados, sumaPagos } from '../dashboard/consultas.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';
import { contarPorEstado } from '../socios/consultas.js';
import { MEDIOS } from './libro.js';

/**
 * Lo que muestra el informe del mes (diseño 2026-12-29). Todo pasa por RLS, en serie: es la
 * misma transacción (una sola conexión). No trae RUT, correo ni fecha de nacimiento.
 */

export interface DatosInforme {
  gimnasio: string;
  /** Primer día del mes elegido. */
  mes: FechaISO;
  desde: FechaISO;
  hasta: FechaISO;
  hoy: FechaISO;
  enCurso: boolean;
  cobrado: {
    monto: number;
    pagos: number;
    anulados: number;
    anterior: number;
    variacion: number | null;
  };
  porMes: { mes: FechaISO; monto: number }[];
  porMedio: { medio: string; monto: number }[];
  porPlan: { plan: string; pagos: number; monto: number }[];
  socios: {
    activos: number;
    alDia: number;
    porVencer: number;
    vencidos: number;
    morosos: number;
    nuevos: number;
  };
  pagos: {
    fecha: Date;
    nombre: string;
    apellido: string;
    plan: string;
    medio: string;
    referencia: string | null;
    registradoPor: string;
    monto: number;
    anulado: boolean;
    motivoAnulacion: string | null;
  }[];
  porCobrar: {
    nombre: string;
    apellido: string;
    telefono: string | null;
    plan: string;
    estado: 'vencido' | 'moroso';
    vencimiento: Date;
    diasAtraso: number;
    /** Cuotas que debe. */
    meses: number;
    total: number;
  }[];
  /** Los vencimientos movidos sin un pago, del más antiguo al más nuevo. */
  vencimientos: {
    /** El día en que se hizo, en Chile. */
    fecha: Date;
    nombre: string;
    apellido: string;
    tipo: TipoAjusteVencimiento;
    anterior: Date;
    nuevo: Date;
    /** Cuánto se movió: negativo si fue hacia atrás. */
    dias: number;
    desde: Date | null;
    hasta: Date | null;
    ingresos: number;
    motivo: string;
    solicitadoPor: string | null;
    registradoPor: string;
  }[];
  asistencia: Pick<ReporteAsistencia, 'porDia' | 'porHora' | 'sinVenir' | 'porPlan'> | null;
}

/** El mes elegido llega hasta hoy si todavía está en curso. */
function periodo(mes: string, hoy: FechaISO) {
  const desde = `${mes}-01` as FechaISO;
  const enCurso = desde === primerDiaDelMes(hoy);
  const hasta = enCurso ? hoy : sumarDias(sumarMeses(desde, 1), -1);
  return { desde, hasta, enCurso };
}

/** Los mismos días del mes anterior si el elegido está en curso; si no, ese mes completo. */
function periodoAnterior({ desde, hasta, enCurso }: ReturnType<typeof periodo>): Rango {
  const fin = enCurso ? mismoDiaDelMesAnterior(hasta) : sumarDias(desde, -1);
  return { desde: sumarMeses(desde, -1), hasta: fin };
}

function pagosDelRango(tx: ClienteTx, { desde, hasta }: Rango) {
  return tx.pago.findMany({
    where: { fechaPago: { gte: fechaADate(desde), lte: fechaADate(hasta) } },
    orderBy: [{ fechaPago: 'asc' }, { id: 'asc' }],
    include: {
      registradoPor: { select: { nombre: true } },
      membresia: {
        select: {
          socio: { select: { nombre: true, apellido: true } },
          plan: { select: { id: true, nombre: true } },
        },
      },
    },
  });
}

type PagoDelRango = Awaited<ReturnType<typeof pagosDelRango>>[number];

function filaDePago(p: PagoDelRango): DatosInforme['pagos'][number] {
  return {
    fecha: p.fechaPago,
    nombre: p.membresia.socio.nombre,
    apellido: p.membresia.socio.apellido,
    plan: p.membresia.plan.nombre,
    medio: MEDIOS[p.medio],
    referencia: p.referencia,
    registradoPor: p.registradoPor?.nombre ?? 'Pago en línea',
    monto: p.monto,
    anulado: p.anulado,
    motivoAnulacion: p.motivoAnulacion,
  };
}

function totalesPorMedio(validos: PagoDelRango[]): DatosInforme['porMedio'] {
  const montos = new Map<MedioPago, number>();
  for (const p of validos) montos.set(p.medio, (montos.get(p.medio) ?? 0) + p.monto);
  return [...montos]
    .map(([medio, monto]) => ({ medio: MEDIOS[medio], monto }))
    .sort((a, b) => b.monto - a.monto);
}

/** Por el plan que tiene hoy la membresía: el pago no guarda cuál era. */
function totalesPorPlan(validos: PagoDelRango[]): DatosInforme['porPlan'] {
  const planes = new Map<string, DatosInforme['porPlan'][number]>();
  for (const { monto, membresia } of validos) {
    const fila = planes.get(membresia.plan.id) ?? {
      plan: membresia.plan.nombre,
      pagos: 0,
      monto: 0,
    };
    fila.pagos += 1;
    fila.monto += monto;
    planes.set(membresia.plan.id, fila);
  }
  return [...planes.values()].sort(
    (a, b) => b.monto - a.monto || a.plan.localeCompare(b.plan, 'es'),
  );
}

async function sociosDelInforme(tx: ClienteTx, rango: Rango): Promise<DatosInforme['socios']> {
  const { sociosActivos, porEstado } = await contarPorEstado(tx);
  return {
    activos: sociosActivos,
    alDia: porEstado.al_dia,
    porVencer: porEstado.por_vencer,
    vencidos: porEstado.vencido,
    morosos: porEstado.moroso,
    nuevos: await sociosIngresados(tx, rango.desde, rango.hasta),
  };
}

interface FilaPorCobrar extends Omit<FilaDeuda, 'estado'> {
  nombre: string;
  apellido: string;
  telefono: string | null;
  plan: string;
  estado: 'vencido' | 'moroso';
  diasParaVencer: number;
}

/**
 * La deuda es la de hoy según la base (`v_estado_socios`), igual que en el Dashboard: por eso no
 * usa el `ahora` del informe.
 */
async function sociosPorCobrar(tx: ClienteTx): Promise<DatosInforme['porCobrar']> {
  const filas = await tx.$queryRaw<FilaPorCobrar[]>`
    SELECT s.nombre, s.apellido, s.telefono, p.nombre AS "plan",
           v.estado_cobranza AS "estado", v.vencimiento, v.dias_para_vencer AS "diasParaVencer",
           m.dia_pago::int AS "diaPago", p.duracion_dias::int AS "duracionDias",
           p.duracion_meses::int AS "duracionMeses", p.precio AS "precioPlan",
           m.precio_especial AS "precioEspecial"
    FROM v_estado_socios v
    JOIN socios s ON s.id = v.socio_id
    JOIN planes p ON p.id = v.plan_id
    JOIN membresias m ON m.id = v.membresia_id
    WHERE v.socio_activo AND v.estado_cobranza IN ('vencido', 'moroso')
    ORDER BY v.dias_para_vencer, lower(s.apellido), lower(s.nombre), s.id`;
  return filas.map((fila) => {
    const deuda = deudaDeFila(fila);
    return {
      nombre: fila.nombre,
      apellido: fila.apellido,
      telefono: fila.telefono,
      plan: fila.plan,
      estado: fila.estado,
      vencimiento: fila.vencimiento,
      diasAtraso: -fila.diasParaVencer,
      meses: deuda.periodos,
      total: deuda.total,
    };
  });
}

function vencimientosCambiados(
  tx: ClienteTx,
  { desde, hasta }: Rango,
): Promise<DatosInforme['vencimientos']> {
  return tx.$queryRaw<DatosInforme['vencimientos']>`
    SELECT (a.creado_en AT TIME ZONE 'America/Santiago')::date AS "fecha",
           s.nombre, s.apellido, a.tipo,
           a.vencimiento_anterior AS "anterior", a.vencimiento_nuevo AS "nuevo",
           (a.vencimiento_nuevo - a.vencimiento_anterior)::int AS "dias",
           a.desde, a.hasta, a.ingresos::int AS "ingresos", a.motivo,
           pidio.nombre AS "solicitadoPor", hizo.nombre AS "registradoPor"
    FROM ajustes_vencimiento a
    JOIN membresias m ON m.id = a.membresia_id
    JOIN socios s ON s.id = m.socio_id
    JOIN usuarios hizo ON hizo.id = a.registrado_por
    LEFT JOIN usuarios pidio ON pidio.id = a.solicitado_por
    WHERE (a.creado_en AT TIME ZONE 'America/Santiago')::date
          BETWEEN ${desde}::date AND ${hasta}::date
    ORDER BY a.creado_en, a.id`;
}

/** Null si el gimnasio no registraba ingresos hasta el fin del período. */
async function asistenciaDelInforme(
  tx: ClienteTx,
  rango: Rango,
  ahora: Date,
): Promise<DatosInforme['asistencia']> {
  const alguna = await tx.asistencia.findFirst({
    where: { anuladaEn: null, fecha: { lte: fechaADate(rango.hasta) } },
    select: { id: true },
  });
  if (alguna === null) return null;
  const { porDia, porHora, sinVenir, porPlan } = await reporteDeAsistencia(tx, rango, ahora);
  return { porDia, porHora, sinVenir, porPlan };
}

export async function datosDelInforme(
  tx: ClienteTx,
  p: { gimnasioId: string; mes: string; ahora: Date },
): Promise<DatosInforme> {
  const hoy = hoyEnChile(p.ahora);
  const elegido = periodo(p.mes, hoy);
  const { desde, hasta, enCurso } = elegido;
  const rango = { desde, hasta };

  const gimnasio = await tx.gimnasio.findUniqueOrThrow({
    where: { id: p.gimnasioId },
    select: { nombre: true },
  });
  const pagos = await pagosDelRango(tx, rango);
  const validos = pagos.filter((pago) => !pago.anulado);
  const monto = validos.reduce((suma, pago) => suma + pago.monto, 0);
  const previo = periodoAnterior(elegido);
  const anterior = await sumaPagos(tx, previo.desde, previo.hasta);
  const meses = await porMes(tx, hasta);

  return {
    gimnasio: gimnasio.nombre,
    mes: desde,
    desde,
    hasta,
    hoy,
    enCurso,
    cobrado: {
      monto,
      pagos: validos.length,
      anulados: pagos.length - validos.length,
      anterior,
      variacion: variacionPorcentual(monto, anterior),
    },
    porMes: meses,
    porMedio: totalesPorMedio(validos),
    porPlan: totalesPorPlan(validos),
    socios: await sociosDelInforme(tx, rango),
    pagos: pagos.map(filaDePago),
    porCobrar: await sociosPorCobrar(tx),
    vencimientos: await vencimientosCambiados(tx, rango),
    asistencia: await asistenciaDelInforme(tx, rango, p.ahora),
  };
}
