import { ACCIONES_AUDITORIA, type MotivoCancelacionCobro } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { enSerie } from '../../lib/serie.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import type { SuscripcionCobro } from './inscripcion.js';

/**
 * Cancelar suscripciones de cobro automático desde Corexa (base de datos solamente): las deja
 * `cancelada` y `desalineada`, y la sincronización las cancela en Mercado Pago después.
 */

/** Deja la suscripción cancelada y desalineada (la sincronización la cancela en Mercado Pago). */
export async function cancelar(
  tx: ClienteTx,
  s: SuscripcionCobro,
  motivo: MotivoCancelacionCobro,
  ahora: Date,
): Promise<void> {
  await tx.suscripcionCobro.update({
    where: { id: s.id },
    data: {
      estado: 'cancelada',
      motivoCancelacion: motivo,
      canceladaPorId: null,
      canceladaEn: ahora,
      // Un aumento anotado ya no tiene a quién aplicarse.
      montoNuevo: null,
      rigeDesde: null,
      desalineada: true,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId: s.gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    entidad: 'suscripcion_cobro',
    entidadId: s.id,
    datos: { motivo },
  });
}

/** Cancela todas las suscripciones vigentes de los que se pidan (ver `cancelarTodasDelGimnasio`). */
async function cancelarVigentes(
  tx: ClienteTx,
  filtro: { socioId?: string },
  motivo: MotivoCancelacionCobro,
  ahora: Date,
): Promise<number> {
  const vigentes = await tx.suscripcionCobro.findMany({
    where: {
      estado: { not: 'cancelada' },
      ...(filtro.socioId === undefined ? {} : { membresia: { socioId: filtro.socioId } }),
    },
    orderBy: { id: 'asc' },
  });
  await enSerie(vigentes, async (s) => {
    await cancelar(tx, s, motivo, ahora);
    return true;
  });
  return vigentes.length;
}

/** Todas las suscripciones vigentes del socio (por ejemplo, al desactivarlo). */
export function cancelarDelSocio(
  tx: ClienteTx,
  socioId: string,
  motivo: MotivoCancelacionCobro,
  ahora: Date,
): Promise<number> {
  return cancelarVigentes(tx, { socioId }, motivo, ahora);
}

/**
 * Todas las suscripciones vigentes del gimnasio del contexto: al apagar el cobro automático o al
 * pasar a un plan que ya no lo incluye. Devuelve cuántas canceló.
 */
export function cancelarTodasDelGimnasio(
  tx: ClienteTx,
  motivo: MotivoCancelacionCobro,
  ahora: Date = new Date(),
): Promise<number> {
  return cancelarVigentes(tx, {}, motivo, ahora);
}

/**
 * Si el plan comercial del gimnasio del contexto ya no trae `cobro_automatico`, cancela todas las
 * suscripciones (`gimnasio`). Se llama después de cambiar o devolver el plan.
 */
export async function cancelarSiPierdeElCobroAutomatico(
  tx: ClienteTx,
  ahora: Date = new Date(),
): Promise<void> {
  if ((await funcionesDelGimnasio(tx)).includes('cobro_automatico')) return;
  await cancelarTodasDelGimnasio(tx, 'gimnasio', ahora);
}

/**
 * ¿Hay cobro automático en curso? Con `incluirPorCancelar` también cuenta lo que ya está cancelado
 * en Corexa pero todavía vivo en Mercado Pago: sin la cuenta conectada no se puede cancelar allá,
 * así que el gimnasio no la puede soltar (desconectar) hasta que se sincronice.
 */
export async function hayCobroAutomaticoEnCurso(
  tx: ClienteTx,
  opciones: { incluirPorCancelar: boolean },
): Promise<boolean> {
  const hay = await tx.suscripcionCobro.findFirst({
    where: {
      OR: [
        { estado: { in: ['activa', 'pausada'] } },
        ...(opciones.incluirPorCancelar
          ? [{ estado: 'cancelada', desalineada: true, proveedorSuscripcionId: { not: null } }]
          : []),
      ],
    },
    select: { id: true },
  });
  return hay !== null;
}
