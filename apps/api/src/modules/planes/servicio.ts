import { ACCIONES_AUDITORIA, type DatosPlan, type Plan } from '@corexa/shared';
import { esViolacionDeUnicidad, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';
import { alinearPlan } from '../cobro-automatico/alinear.js';

export const MENSAJE_NOMBRE_REPETIDO = 'Ya existe un plan con ese nombre.';
export const MENSAJE_PLAN_POR_MESES = 'Este plan dura meses. Recarga la página para editarlo.';
export const MENSAJE_PLAN_CAMBIO = 'El plan cambió desde que se pidió. Pide el cambio de nuevo.';
export const MENSAJE_PLAN_CON_HISTORIAL =
  'Este plan ya tuvo socios, así que no se puede eliminar: su historial quedaría sin plan. Puedes desactivarlo.';

/** Un plan con cuántas membresías en curso lo usan. */
export async function leerPlan(tx: ClienteTx, id: string): Promise<Plan | null> {
  const plan = await tx.plan.findUnique({
    where: { id },
    include: { _count: { select: { membresias: { where: { estado: { not: 'terminada' } } } } } },
  });
  if (plan === null) return null;
  return {
    id: plan.id,
    nombre: plan.nombre,
    precio: plan.precio,
    duracionDias: plan.duracionDias,
    duracionMeses: plan.duracionMeses,
    visitasSemana: plan.visitasSemana,
    activo: plan.activo,
    membresiasVigentes: plan._count.membresias,
  };
}

/**
 * Lo que se guarda de un plan. Si no vienen los meses, se conservan los que tenía; en un
 * plan por meses los días son siempre 30 × meses.
 */
export function planAGuardar(entrada: DatosPlan, mesesActuales: number | null) {
  const meses = entrada.duracionMeses === undefined ? mesesActuales : entrada.duracionMeses;
  const duracionDias = meses === null ? entrada.duracionDias : meses * 30;
  return { ...entrada, duracionMeses: meses, duracionDias };
}

/**
 * Al pasar un plan de días a meses, cada membresía en curso toma como día de pago el de
 * su vencimiento.
 */
async function fijarDiaDePago(tx: ClienteTx, planId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE membresias
    SET dia_pago = EXTRACT(DAY FROM vencimiento), actualizado_en = now()
    WHERE plan_id = ${planId}::uuid AND estado <> 'terminada'`;
}

async function planExistente(tx: ClienteTx, id: string): Promise<Plan> {
  const plan = await leerPlan(tx, id);
  if (plan === null) throw noEncontrado('No encontramos ese plan.');
  return plan;
}

/** El nombre es único por gimnasio: se revisa antes de escribir para no depender del error de base. */
async function exigirNombreLibre(tx: ClienteTx, nombre: string, exceptoId?: string): Promise<void> {
  const repetido = await tx.plan.findFirst({
    where: { nombre, ...(exceptoId === undefined ? {} : { id: { not: exceptoId } }) },
    select: { id: true },
  });
  if (repetido !== null) throw conflicto(MENSAJE_NOMBRE_REPETIDO);
}

/** Crea un plan. Lo usan la ruta directa y la aprobación de una solicitud. */
export async function crearPlan(
  tx: ClienteTx,
  p: { gimnasioId: string; usuarioId: string; datos: DatosPlan; solicitadoPorId?: string },
): Promise<Plan> {
  const datos = planAGuardar(p.datos, null);
  await exigirNombreLibre(tx, datos.nombre);
  let creado;
  try {
    creado = await tx.plan.create({ data: { ...datos, gimnasioId: p.gimnasioId } });
  } catch (error) {
    // Una carrera con otro alta del mismo nombre: igual es un 409, no un error de base.
    if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_NOMBRE_REPETIDO);
    throw error;
  }
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PLAN_CREAR,
    entidad: 'plan',
    entidadId: creado.id,
    datos: {
      ...datos,
      ...(p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId }),
    },
  });
  return planExistente(tx, creado.id);
}

/**
 * Elimina un plan que nunca tuvo membresías. Si alguna lo usó (aunque ya terminara), solo se
 * puede desactivar: lo decide la base, que es la única con permiso de borrar.
 */
export async function eliminarPlan(
  tx: ClienteTx,
  p: { id: string; gimnasioId: string | null; usuarioId: string },
): Promise<void> {
  // Se lee antes de borrar para dejar nombre y precio en la auditoría.
  const plan = await tx.plan.findUnique({
    where: { id: p.id },
    select: { nombre: true, precio: true },
  });
  if (plan === null) throw noEncontrado('No encontramos ese plan.');
  const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
    SELECT eliminar_plan_sin_membresias(${p.id}::uuid) AS resultado`;
  if (fila?.resultado === 'no_existe') throw noEncontrado('No encontramos ese plan.');
  if (fila?.resultado === 'con_historial') throw conflicto(MENSAJE_PLAN_CON_HISTORIAL);
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PLAN_ELIMINAR,
    entidad: 'plan',
    entidadId: p.id,
    datos: { nombre: plan.nombre, precio: plan.precio },
  });
}

/**
 * Edita un plan. Con `versionEsperada` (una solicitud aprobada) exige que el plan no haya
 * cambiado desde que se pidió: no se pisa en silencio la edición más nueva de un administrador.
 */
export async function editarPlan(
  tx: ClienteTx,
  p: {
    id: string;
    gimnasioId: string | null;
    usuarioId: string;
    datos: DatosPlan;
    versionEsperada?: Date;
    solicitadoPorId?: string;
  },
): Promise<Plan> {
  // La fila se bloquea antes de leerla: si otra edición está en curso, esta espera y después ve
  // la versión nueva (con `versionEsperada`, así no se pisa lo que acaba de guardar el administrador).
  await tx.$queryRaw`SELECT 1 FROM planes WHERE id = ${p.id}::uuid FOR UPDATE`;
  const actual = await tx.plan.findUnique({ where: { id: p.id } });
  if (actual === null) throw noEncontrado('No encontramos ese plan.');
  if (
    p.versionEsperada !== undefined &&
    actual.actualizadoEn.getTime() !== p.versionEsperada.getTime()
  ) {
    throw conflicto(MENSAJE_PLAN_CAMBIO);
  }
  // Un panel anterior no conoce los meses: se le avisa en vez de ignorar el cambio.
  const { duracionMeses, duracionDias } = p.datos;
  const sinMeses = duracionMeses === undefined && actual.duracionMeses !== null;
  if (sinMeses && duracionDias !== actual.duracionDias) throw conflicto(MENSAJE_PLAN_POR_MESES);
  const datos = planAGuardar(p.datos, actual.duracionMeses);
  await exigirNombreLibre(tx, datos.nombre, p.id);
  try {
    await tx.plan.update({ where: { id: p.id }, data: datos });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_NOMBRE_REPETIDO);
    throw error;
  }
  if (actual.duracionMeses === null && datos.duracionMeses !== null) {
    await fijarDiaDePago(tx, p.id);
  }
  // El precio o la duración cambiaron: las suscripciones de cobro de sus socios los siguen.
  await alinearPlan(tx, p.id, new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PLAN_EDITAR,
    entidad: 'plan',
    entidadId: p.id,
    datos: {
      ...cambios(actual, datos),
      ...(p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId }),
    },
  });
  return planExistente(tx, p.id);
}
