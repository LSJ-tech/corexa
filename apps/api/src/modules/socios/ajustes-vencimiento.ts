import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  previsionDeAjuste,
  type AjustePedido,
  type DuracionPlan,
  type FechaISO,
  type MembresiaAjustable,
  type TipoAjusteVencimiento,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { alinearMembresia } from '../cobro-automatico/alinear.js';
import {
  conSolicitante,
  exigirLaMisma,
  exigirMismoVencimiento,
  membresiaBloqueada,
  type Quien,
} from './membresia-bloqueada.js';

/** Los ingresos válidos del tramo. El día `desde` no cuenta: hasta ahí estaba pagado. */
export function ingresosDelTramo(
  tx: ClienteTx,
  p: { socioId: string; desde: FechaISO; hasta: FechaISO },
): Promise<number> {
  return tx.asistencia.count({
    where: {
      socioId: p.socioId,
      anuladaEn: null,
      fecha: { gt: fechaADate(p.desde), lte: fechaADate(p.hasta) },
    },
  });
}

/**
 * El único lugar que escribe en `ajustes_vencimiento`. Devuelve los ingresos que anotó. Sin
 * `tramo` (la fecha fue hacia atrás) no se dejó de cobrar nada.
 */
export async function anotarAjuste(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    socioId: string;
    membresiaId: string;
    tipo: TipoAjusteVencimiento;
    vencimientoAnterior: FechaISO;
    vencimientoNuevo: FechaISO;
    tramo: { desde: FechaISO; hasta: FechaISO } | null;
    motivo: string;
    solicitadoPorId?: string | undefined;
    registradoPorId: string;
  },
): Promise<number> {
  const { tramo } = p;
  const ingresos =
    tramo === null ? 0 : await ingresosDelTramo(tx, { socioId: p.socioId, ...tramo });
  await tx.ajusteVencimiento.create({
    data: {
      gimnasioId: p.gimnasioId,
      membresiaId: p.membresiaId,
      tipo: p.tipo,
      vencimientoAnterior: fechaADate(p.vencimientoAnterior),
      vencimientoNuevo: fechaADate(p.vencimientoNuevo),
      desde: tramo === null ? null : fechaADate(tramo.desde),
      hasta: tramo === null ? null : fechaADate(tramo.hasta),
      ingresos,
      motivo: p.motivo,
      solicitadoPorId: p.solicitadoPorId ?? null,
      registradoPorId: p.registradoPorId,
    },
  });
  return ingresos;
}

/** Una membresía guardada, como la pide el cálculo de `packages/shared`. */
export function comoAjustable(
  m: { inicio: Date; vencimiento: Date; diaPago: number | null; estado: string },
  plan: DuracionPlan,
): MembresiaAjustable {
  return {
    plan,
    inicio: dateAFecha(m.inicio),
    vencimiento: dateAFecha(m.vencimiento),
    diaPago: m.diaPago,
    congelada: m.estado === 'congelada',
  };
}

/** La membresía bloqueada y cómo queda con el ajuste, o el error que corresponde. */
async function preverAjuste(
  tx: ClienteTx,
  p: Quien & { ajuste: AjustePedido; vencimientoEsperado: FechaISO; hoy: FechaISO },
) {
  // Bloqueada: un pago a la vez no puede calcularse con el vencimiento que se está moviendo.
  const membresia = await membresiaBloqueada(tx, p.socioId);
  exigirLaMisma(membresia.id, p.membresiaEsperadaId);
  const anterior = dateAFecha(membresia.vencimiento);
  exigirMismoVencimiento(anterior, p.vencimientoEsperado);
  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: membresia.planId },
    select: { duracionDias: true, duracionMeses: true },
  });
  const ajustable = comoAjustable(membresia, plan);
  const prevision = previsionDeAjuste({ hoy: p.hoy, ajuste: p.ajuste, membresia: ajustable });
  if (!prevision.ok) {
    // Congelada: el pedido es válido, pero hoy no se puede.
    if (ajustable.congelada) throw conflicto(prevision.mensaje);
    throw errorDeValidacion([{ campo: `ajuste.${prevision.campo}`, mensaje: prevision.mensaje }]);
  }
  return { membresia, anterior, prevision };
}

/** Deja meses o días sin cobrar, o corrige el vencimiento. Los pagos no se tocan. */
export async function ajustarVencimiento(
  tx: ClienteTx,
  p: Quien & {
    ajuste: AjustePedido;
    vencimientoEsperado: FechaISO;
    motivo: string;
    hoy: FechaISO;
  },
): Promise<void> {
  const { membresia, anterior, prevision } = await preverAjuste(tx, p);
  const { vencimiento, diaPago, tramo } = prevision;
  const tipo = p.ajuste.tipo === 'fecha' ? 'correccion' : 'meses_no_cobrados';

  await tx.membresia.update({
    where: { id: membresia.id },
    data: { vencimiento: fechaADate(vencimiento), diaPago },
  });
  // Mercado Pago no mueve la fecha del próximo cargo: hay que volver a inscribirse.
  await alinearMembresia(tx, membresia.id, 'vencimiento', new Date());
  const ingresos = await anotarAjuste(tx, {
    gimnasioId: p.gimnasioId,
    socioId: p.socioId,
    membresiaId: membresia.id,
    tipo,
    vencimientoAnterior: anterior,
    vencimientoNuevo: vencimiento,
    tramo,
    motivo: p.motivo,
    solicitadoPorId: p.solicitadoPorId,
    registradoPorId: p.usuarioId,
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.MEMBRESIA_AJUSTAR_VENCIMIENTO,
    entidad: 'membresia',
    entidadId: membresia.id,
    datos: {
      socioId: p.socioId,
      tipo,
      vencimiento: { antes: anterior, despues: vencimiento },
      ...tramo,
      ingresos,
      motivo: p.motivo,
      ...conSolicitante(p),
    },
  });
}
