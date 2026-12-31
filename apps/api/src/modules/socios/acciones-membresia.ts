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
import { conflicto, errorDeValidacion } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { alinearMembresia } from '../cobro-automatico/alinear.js';
import { anotarAjuste } from './ajustes-vencimiento.js';
import {
  conSolicitante,
  exigirLaMisma,
  exigirMismoVencimiento,
  membresiaBloqueada,
  type Quien,
} from './membresia-bloqueada.js';

const MENSAJE_DEBE = 'Este socio debe: congelarlo necesita la aprobación de un administrador.';

/**
 * Congelar a quien debe le saca la deuda de la vista: solo con permiso, y con el vencimiento que
 * mostró la pantalla. A quien está al día se le compara solo si la pantalla lo envió.
 */
function exigirPoderCongelar(
  vencimiento: FechaISO,
  p: { hoy: FechaISO; permiteDeuda: boolean; vencimientoEsperado?: FechaISO | undefined },
): void {
  // Vencido o moroso: el plan vale hasta el final del día de vencimiento.
  const debe = diferenciaEnDias(vencimiento, p.hoy) < 0;
  if (debe && !p.permiteDeuda) throw conflicto(MENSAJE_DEBE);
  if (p.vencimientoEsperado !== undefined) {
    exigirMismoVencimiento(vencimiento, p.vencimientoEsperado);
  } else if (debe) {
    throw errorDeValidacion([
      { campo: 'vencimientoEsperado', mensaje: 'Falta el vencimiento que muestra la pantalla.' },
    ]);
  }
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
  p: Quien & {
    desde: FechaISO;
    motivo: string;
    hoy: FechaISO;
    /** Si quien lo hace puede congelar a un vencido o moroso. */
    permiteDeuda: boolean;
    vencimientoEsperado?: FechaISO | undefined;
  },
): Promise<void> {
  const membresia = await membresiaBloqueada(tx, p.socioId);
  exigirLaMisma(membresia.id, p.membresiaEsperadaId);
  const vencimiento = dateAFecha(membresia.vencimiento);
  if (membresia.estado === 'congelada') throw conflicto('Esta membresía ya está congelada.');
  exigirPoderCongelar(vencimiento, p);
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
  const congeladaDesde =
    membresia.congeladaDesde === null ? null : dateAFecha(membresia.congeladaDesde);
  const { dias, vencimientoAntes, vencimientoDespues } = calcularReactivacion(
    { vencimiento: dateAFecha(membresia.vencimiento), congeladaDesde },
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
  // La otra forma de mover la fecha sin un pago: queda en el historial con los días congelados.
  if (congeladaDesde !== null && dias > 0) {
    await anotarAjuste(tx, {
      gimnasioId: p.gimnasioId,
      socioId: p.socioId,
      membresiaId: membresia.id,
      tipo: 'reactivacion',
      vencimientoAnterior: vencimientoAntes,
      vencimientoNuevo: vencimientoDespues,
      tramo: { desde: congeladaDesde, hasta: p.hoy },
      motivo: membresia.motivoCongelamiento ?? '',
      solicitadoPorId: p.solicitadoPorId,
      registradoPorId: p.usuarioId,
    });
  }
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
