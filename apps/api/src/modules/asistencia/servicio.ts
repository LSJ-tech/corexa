import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  decidirIngreso,
  fechaADate,
  hoyEnChile,
  MINUTOS_ANTIRREBOTE,
  primerDiaDelMes,
  sumarMeses,
  type Asistencia,
  type EstadoCobranza,
  type HistorialAsistencia,
  type IngresosDeHoy,
  type MotivoNoHabilitado,
  type OrigenAsistencia,
  diasVisitadosEnLaSemana,
  lunesDe,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/**
 * Registro y consulta de ingresos. Todo corre dentro de una transacción con contexto:
 * RLS limita cada consulta al gimnasio.
 */

interface FilaAsistencia {
  id: string;
  registradoEn: Date;
  fecha: Date;
  origen: string;
  estadoCobranza: string;
  alerta: string | null;
  anuladaEn: Date | null;
}

function aAsistencia(fila: FilaAsistencia): Asistencia {
  return {
    id: fila.id,
    registradoEn: fila.registradoEn.toISOString(),
    fecha: dateAFecha(fila.fecha),
    origen: fila.origen as Asistencia['origen'],
    estadoCobranza: fila.estadoCobranza as Asistencia['estadoCobranza'],
    alerta: fila.alerta as Asistencia['alerta'],
    anulada: fila.anuladaEn !== null,
  };
}

export interface DatosIngreso {
  gimnasioId: string;
  socioId: string;
  origen: OrigenAsistencia;
  /** Solo con origen "tablet". */
  dispositivoId?: string;
  /** Solo con origen "recepcion". */
  usuarioId?: string;
  /** Solo con origen "cartel". */
  cartelId?: string;
  /** Plazo en que otra marca es el mismo ingreso; por defecto, el de la tablet. */
  minutosAntirrebote?: number;
  /**
   * El gimnasio tiene encendido el bloqueo (ver `bloqueaIngreso`): no se registra a quien tiene
   * deuda, no tiene plan o está inactivo. Sin él, siempre se registra y queda la alerta.
   */
  bloquear?: boolean;
  /** Un administrador autorizó este ingreso aunque el bloqueo lo impida. */
  autorizado?: boolean;
  ahora: Date;
}

/** El socio no está habilitado a ingresar y el gimnasio tiene encendido el bloqueo. */
export class IngresoNoHabilitado extends Error {
  override name = 'IngresoNoHabilitado';

  constructor(readonly motivo: MotivoNoHabilitado) {
    super('Ingreso no habilitado.');
  }
}

/** Si el gimnasio del contexto tiene encendido el bloqueo del ingreso con deuda. */
export async function bloqueaIngreso(tx: ClienteTx, gimnasioId: string): Promise<boolean> {
  const gimnasio = await tx.gimnasio.findUnique({
    where: { id: gimnasioId },
    select: { bloquearIngresoConDeuda: true },
  });
  return gimnasio?.bloquearIngresoConDeuda ?? false;
}

/**
 * Registra el ingreso, salvo que el socio ya tenga uno dentro del plazo de antirrebote. El
 * bloqueo por socio hace que de dos lecturas simultáneas la segunda vea a la primera.
 *
 * Con `bloquear`, a quien no está habilitado no se le registra nada y se lanza
 * `IngresoNoHabilitado`; `autorizado` lo deja pasar y lo avisa en el resultado, para
 * auditarlo. Sin `bloquear`, quien llama decide qué hacer con un socio inactivo.
 */
export async function registrarIngreso(
  tx: ClienteTx,
  p: DatosIngreso,
): Promise<{ asistencia: Asistencia; repetido: boolean; autorizado: boolean }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${p.socioId}, 0))`;

  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { activo: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');

  const [estado] = await tx.$queryRaw<
    { membresiaId: string | null; planId: string | null; estadoCobranza: EstadoCobranza | null }[]
  >`SELECT membresia_id::text AS "membresiaId", plan_id::text AS "planId",
           estado_cobranza AS "estadoCobranza"
    FROM v_estado_socios WHERE socio_id = ${p.socioId}::uuid`;
  const estadoCobranza = estado?.estadoCobranza ?? null;

  // Se decide antes del antirrebote: quien ya no está habilitado no debe ver un "ya registrado".
  const bloquear = p.bloquear ?? false;
  const decision = decidirIngreso({ estadoCobranza, activo: socio.activo, bloquear });
  if (!decision.habilitado && p.autorizado !== true) throw new IngresoNoHabilitado(decision.motivo);
  const autorizado = !decision.habilitado;

  const minutos = p.minutosAntirrebote ?? MINUTOS_ANTIRREBOTE;
  const limite = new Date(p.ahora.getTime() - minutos * 60_000);
  const reciente = await tx.asistencia.findFirst({
    where: { socioId: p.socioId, anuladaEn: null, registradoEn: { gt: limite, lte: p.ahora } },
    orderBy: { registradoEn: 'desc' },
  });
  if (reciente !== null) return { asistencia: aAsistencia(reciente), repetido: true, autorizado };

  const creada = await tx.asistencia.create({
    data: {
      gimnasioId: p.gimnasioId,
      socioId: p.socioId,
      membresiaId: estado?.membresiaId ?? null,
      planId: estado?.planId ?? null,
      registradoEn: p.ahora,
      fecha: fechaADate(hoyEnChile(p.ahora)),
      origen: p.origen,
      dispositivoId: p.dispositivoId ?? null,
      registradoPorId: p.usuarioId ?? null,
      cartelId: p.cartelId ?? null,
      estadoCobranza: estadoCobranza ?? 'sin_plan',
      alerta: decision.alerta,
    },
  });
  return { asistencia: aAsistencia(creada), repetido: false, autorizado };
}

/**
 * Anula un ingreso (nunca se borra). El administrador puede anular cualquiera; quien no
 * lo es, solo los del día.
 */
export async function anularIngreso(
  tx: ClienteTx,
  p: {
    id: string;
    gimnasioId: string;
    usuarioId: string;
    motivo: string;
    soloDeHoy: boolean;
    ahora: Date;
  },
): Promise<Asistencia> {
  const actual = await tx.asistencia.findUnique({ where: { id: p.id } });
  if (actual === null) throw noEncontrado('No encontramos ese ingreso.');
  if (p.soloDeHoy && dateAFecha(actual.fecha) !== hoyEnChile(p.ahora)) {
    throw prohibido('Solo un administrador puede anular ingresos de otros días.');
  }
  // La condición hace que de dos anulaciones simultáneas solo una escriba.
  const { count } = await tx.asistencia.updateMany({
    where: { id: p.id, anuladaEn: null },
    data: { anuladaEn: p.ahora, anuladaPorId: p.usuarioId, motivoAnulacion: p.motivo },
  });
  if (count === 0) throw conflicto('Este ingreso ya estaba anulado.');
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.ASISTENCIA_ANULAR,
    entidad: 'asistencia',
    entidadId: p.id,
    datos: { socioId: actual.socioId, motivo: p.motivo },
  });
  return aAsistencia({ ...actual, anuladaEn: p.ahora });
}

export async function ingresosDeHoy(
  tx: ClienteTx,
  p: { soloConAlerta: boolean; ahora: Date },
): Promise<IngresosDeHoy> {
  const fecha = hoyEnChile(p.ahora);
  const filas = await tx.asistencia.findMany({
    where: {
      fecha: fechaADate(fecha),
      anuladaEn: null,
      ...(p.soloConAlerta ? { alerta: { not: null } } : {}),
    },
    orderBy: [{ registradoEn: 'desc' }, { id: 'desc' }],
    include: { socio: { select: { id: true, nombre: true, apellido: true } } },
  });
  return {
    fecha,
    ingresos: filas.map((fila) => ({
      ...aAsistencia(fila),
      socioId: fila.socio.id,
      nombre: fila.socio.nombre,
      apellido: fila.socio.apellido,
    })),
  };
}

const SEMANAS_EN_FICHA = 8;

/** Días distintos que vino en cada una de las últimas semanas, la actual al final. */
async function ultimasSemanas(tx: ClienteTx, socioId: string, hoy: FechaISO) {
  const primero = sumarDias(lunesDe(hoy), -7 * (SEMANAS_EN_FICHA - 1));
  const filas = await tx.asistencia.findMany({
    where: { socioId, anuladaEn: null, fecha: { gte: fechaADate(primero) } },
    select: { fecha: true },
  });
  const fechas = filas.map((fila) => dateAFecha(fila.fecha));
  return Array.from({ length: SEMANAS_EN_FICHA }, (_, i) => {
    const lunes = sumarDias(primero, 7 * i);
    return { lunes, dias: diasVisitadosEnLaSemana(fechas, sumarDias(lunes, 6)) };
  });
}

export async function historialDeAsistencia(
  tx: ClienteTx,
  p: { socioId: string; ahora: Date },
): Promise<HistorialAsistencia> {
  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');

  const hoy = hoyEnChile(p.ahora);
  const esteMes = fechaADate(primerDiaDelMes(hoy));
  const anterior = fechaADate(sumarMeses(hoy, -1));
  const contar = (fecha: { gte: Date; lt?: Date }) =>
    tx.asistencia.count({ where: { socioId: p.socioId, anuladaEn: null, fecha } });
  const ultimos = await tx.asistencia.findMany({
    where: { socioId: p.socioId },
    orderBy: { registradoEn: 'desc' },
    take: 20,
  });
  return {
    esteMes: await contar({ gte: esteMes }),
    mesAnterior: await contar({ gte: anterior, lt: esteMes }),
    ultimos: ultimos.map(aAsistencia),
    semanas: await ultimasSemanas(tx, p.socioId, hoy),
  };
}
