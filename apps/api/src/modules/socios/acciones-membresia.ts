import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  diferenciaEnDias,
  fechaADate,
  sumarDias,
  type DatosPrecioEspecial,
  type FechaISO,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { alinearMembresia } from '../cobro-automatico/alinear.js';

export const MENSAJE_MEMBRESIA_CAMBIO = 'El plan del socio cambió desde que se pidió.';

/**
 * Precio especial, congelar y reactivar sobre la membresía vigente de un socio. Los usan la ruta
 * directa y la aprobación de una solicitud: es la misma regla en los dos caminos. Con
 * `membresiaEsperadaId` (una solicitud aprobada) se exige que la membresía siga siendo la que
 * se vio al pedir; con `solicitadoPorId` la auditoría guarda también a quien lo pidió.
 */
interface Quien {
  socioId: string;
  gimnasioId: string;
  usuarioId: string;
  membresiaEsperadaId?: string;
  solicitadoPorId?: string;
}

function conSolicitante(p: Quien): { solicitadoPorId?: string } {
  return p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId };
}

function exigirLaMisma(membresiaId: string, esperada: string | undefined): void {
  if (esperada !== undefined && esperada !== membresiaId) {
    throw conflicto(MENSAJE_MEMBRESIA_CAMBIO);
  }
}

/** La membresía vigente del socio, bloqueada: un pago a la vez no puede cruzarse. */
export async function membresiaBloqueada(tx: ClienteTx, socioId: string) {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  await tx.$queryRaw`
    SELECT 1 FROM membresias
    WHERE socio_id = ${socioId}::uuid AND estado <> 'terminada'
    FOR UPDATE`;
  const membresia = await tx.membresia.findFirst({
    where: { socioId, estado: { not: 'terminada' } },
  });
  if (membresia === null) throw conflicto('Este socio no tiene un plan vigente.');
  return membresia;
}

/**
 * Cuánto se corre el vencimiento al reactivar: los días congelados hasta `hoy`. Sin fecha de
 * congelamiento (datos anteriores a ese cambio) no hay días que sumar.
 */
export function calcularReactivacion(
  m: { vencimiento: FechaISO; congeladaDesde: FechaISO | null },
  hoy: FechaISO,
): { dias: number; vencimientoAntes: FechaISO; vencimientoDespues: FechaISO } {
  const dias = m.congeladaDesde === null ? 0 : Math.max(0, diferenciaEnDias(hoy, m.congeladaDesde));
  return {
    dias,
    vencimientoAntes: m.vencimiento,
    vencimientoDespues: sumarDias(m.vencimiento, dias),
  };
}

/** Pone (o quita, con null) el precio especial de la membresía vigente, y lo audita. */
export async function cambiarPrecioEspecial(
  tx: ClienteTx,
  p: Quien & { nuevo: DatosPrecioEspecial | null; planEsperadoId?: string },
): Promise<void> {
  // Bloqueada: un cambio de plan a la vez no puede dejar este precio en el plan nuevo.
  const membresia = await membresiaBloqueada(tx, p.socioId);
  exigirLaMisma(membresia.id, p.membresiaEsperadaId);
  exigirLaMisma(membresia.planId, p.planEsperadoId);
  const antes =
    membresia.precioEspecial === null
      ? null
      : { monto: membresia.precioEspecial, motivo: membresia.motivoPrecioEspecial };
  await tx.membresia.update({
    where: { id: membresia.id },
    data: {
      precioEspecial: p.nuevo?.monto ?? null,
      motivoPrecioEspecial: p.nuevo?.motivo ?? null,
    },
  });
  await alinearMembresia(tx, membresia.id, 'precio', new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PRECIO_ESPECIAL,
    entidad: 'membresia',
    entidadId: membresia.id,
    datos: { antes, despues: p.nuevo, ...conSolicitante(p) },
  });
}

export async function congelarMembresia(
  tx: ClienteTx,
  p: Quien & { desde: FechaISO; motivo: string; hoy: FechaISO },
): Promise<void> {
  const membresia = await membresiaBloqueada(tx, p.socioId);
  exigirLaMisma(membresia.id, p.membresiaEsperadaId);
  const vencimiento = dateAFecha(membresia.vencimiento);
  if (membresia.estado === 'congelada') throw conflicto('Esta membresía ya está congelada.');
  if (diferenciaEnDias(vencimiento, p.hoy) < 0) {
    throw conflicto('Solo se puede congelar a un socio al día o por vencer.');
  }
  if (
    diferenciaEnDias(p.desde, p.hoy) > 0 ||
    diferenciaEnDias(p.desde, dateAFecha(membresia.inicio)) < 0
  ) {
    throw errorDeValidacion([
      { campo: 'desde', mensaje: 'Elige una fecha entre el inicio del plan y hoy.' },
    ]);
  }
  await tx.membresia.update({
    where: { id: membresia.id },
    data: {
      estado: 'congelada',
      congeladaDesde: fechaADate(p.desde),
      motivoCongelamiento: p.motivo,
    },
  });
  await alinearMembresia(tx, membresia.id, 'congelar', new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR,
    entidad: 'membresia',
    entidadId: membresia.id,
    datos: { socioId: p.socioId, desde: p.desde, motivo: p.motivo, ...conSolicitante(p) },
  });
}

export async function reactivarMembresia(
  tx: ClienteTx,
  p: Quien & { hoy: FechaISO },
): Promise<void> {
  const membresia = await membresiaBloqueada(tx, p.socioId);
  exigirLaMisma(membresia.id, p.membresiaEsperadaId);
  if (membresia.estado !== 'congelada') throw conflicto('Esta membresía no está congelada.');
  const { dias, vencimientoAntes, vencimientoDespues } = calcularReactivacion(
    {
      vencimiento: dateAFecha(membresia.vencimiento),
      congeladaDesde:
        membresia.congeladaDesde === null ? null : dateAFecha(membresia.congeladaDesde),
    },
    p.hoy,
  );
  await tx.membresia.update({
    where: { id: membresia.id },
    data: {
      estado: 'activa',
      vencimiento: fechaADate(vencimientoDespues),
      // Si el vencimiento se corrió, el día de pago es el nuevo.
      ...(dias === 0 ? {} : { diaPago: diaDe(vencimientoDespues) }),
      congeladaDesde: null,
      motivoCongelamiento: null,
      // La lista de rescate cuenta la ausencia desde aquí, no desde antes de congelar.
      reactivadaEl: fechaADate(p.hoy),
    },
  });
  await alinearMembresia(tx, membresia.id, 'reactivar', new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.MEMBRESIA_REACTIVAR,
    entidad: 'membresia',
    entidadId: membresia.id,
    datos: {
      socioId: p.socioId,
      dias,
      vencimiento: { antes: vencimientoAntes, despues: vencimientoDespues },
      ...conSolicitante(p),
    },
  });
}
