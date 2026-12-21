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

/**
 * Lo que se deja en nulo cada vez que se anota (o se borra) un monto nuevo: el correo que avisa de
 * una subida es de ese monto y de esa fecha, y vale solo para ellos. La base lo exige (CHECK).
 */
export const SIN_AVISO_DE_SUBIDA = { avisoSubidaReservadoEn: null, avisoSubidaEn: null } as const;

const tocadasPorTransaccion = new WeakMap<ClienteTx, Set<string>>();

/**
 * Anota que esta transacción cambió la suscripción: después de confirmar, la ruta lleva a Mercado
 * Pago solo esas (`tocadasEn`) y deja el resto a la tarea programada.
 */
export function registrarTocada(tx: ClienteTx, suscripcionId: string): void {
  const ids = tocadasPorTransaccion.get(tx) ?? new Set<string>();
  ids.add(suscripcionId);
  tocadasPorTransaccion.set(tx, ids);
}

/** Las suscripciones que cambió esta transacción hasta ahora. */
export function tocadasEn(tx: ClienteTx): string[] {
  return [...(tocadasPorTransaccion.get(tx) ?? [])];
}

/**
 * Deja la suscripción cancelada y desalineada (la sincronización la cancela en Mercado Pago).
 * `usuarioId`: quien la cancela desde el panel; sin él la cancela el sistema (o el socio).
 */
export async function cancelar(
  tx: ClienteTx,
  s: SuscripcionCobro,
  motivo: MotivoCancelacionCobro,
  ahora: Date,
  usuarioId: string | null = null,
): Promise<void> {
  await tx.suscripcionCobro.update({
    where: { id: s.id },
    data: {
      estado: 'cancelada',
      motivoCancelacion: motivo,
      canceladaPorId: usuarioId,
      canceladaEn: ahora,
      // Un aumento anotado ya no tiene a quién aplicarse.
      montoNuevo: null,
      rigeDesde: null,
      ...SIN_AVISO_DE_SUBIDA,
      desalineada: true,
    },
  });
  registrarTocada(tx, s.id);
  await registrarAuditoria(tx, {
    gimnasioId: s.gimnasioId,
    usuarioId,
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
  usuarioId: string | null = null,
): Promise<number> {
  const vigentes = await tx.suscripcionCobro.findMany({
    where: {
      estado: { not: 'cancelada' },
      ...(filtro.socioId === undefined ? {} : { membresia: { socioId: filtro.socioId } }),
    },
    orderBy: { id: 'asc' },
  });
  await enSerie(vigentes, async (s) => {
    await cancelar(tx, s, motivo, ahora, usuarioId);
    return true;
  });
  return vigentes.length;
}

/**
 * Todas las suscripciones vigentes del socio (por ejemplo, al desactivarlo, o cuando el gimnasio
 * las cancela desde la ficha: entonces `usuarioId` es quien lo hizo).
 */
export function cancelarDelSocio(
  tx: ClienteTx,
  socioId: string,
  motivo: MotivoCancelacionCobro,
  ahora: Date,
  usuarioId: string | null = null,
): Promise<number> {
  return cancelarVigentes(tx, { socioId }, motivo, ahora, usuarioId);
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
 * ¿Hay cobro automático en curso? Son las suscripciones que Corexa todavía da por vivas: activas,
 * pausadas y, si `conPendientes`, las inscripciones sin terminar que ya existen en Mercado Pago.
 * Lo ya cancelado en Corexa no cuenta, aunque Mercado Pago no se haya enterado: sin una cuenta que
 * se pueda usar no hay cómo cancelarlo allá, y eso no puede dejar al gimnasio sin poder soltarla.
 */
export async function hayCobroAutomaticoEnCurso(
  tx: ClienteTx,
  opciones: { conPendientes: boolean },
): Promise<boolean> {
  const hay = await tx.suscripcionCobro.findFirst({
    where: {
      OR: [
        { estado: { in: ['activa', 'pausada'] } },
        ...(opciones.conPendientes
          ? [{ estado: 'pendiente', proveedorSuscripcionId: { not: null } }]
          : []),
      ],
    },
    select: { id: true },
  });
  return hay !== null;
}

/**
 * Cuántos cobros automáticos tiene hoy el gimnasio del contexto: los activos y pausados. Una
 * inscripción sin terminar todavía no cobra nada, así que no cuenta. Es lo que se cancelaría al
 * pasar el gimnasio a un plan sin la función.
 */
export function contarCobrosAutomaticosVivos(tx: ClienteTx): Promise<number> {
  return tx.suscripcionCobro.count({ where: { estado: { in: ['activa', 'pausada'] } } });
}

/**
 * Cuántas cancelaciones ya decididas en Corexa todavía no llegan a Mercado Pago (`cancelada` y
 * `desalineada`, con su suscripción creada allá): mientras tanto Mercado Pago puede seguir cobrando.
 */
export function contarCancelacionesSinAvisar(tx: ClienteTx): Promise<number> {
  return tx.suscripcionCobro.count({
    where: { estado: 'cancelada', desalineada: true, proveedorSuscripcionId: { not: null } },
  });
}

/**
 * Cuántas inscripciones sin terminar existen ya en Mercado Pago (`pendiente` con su suscripción
 * creada allá). No cobran, pero hay que cancelarlas allá antes de soltar la cuenta.
 */
export function contarInscripcionesSinTerminar(tx: ClienteTx): Promise<number> {
  return tx.suscripcionCobro.count({
    where: { estado: 'pendiente', proveedorSuscripcionId: { not: null } },
  });
}

/**
 * Cuántos cobros automáticos vivos (activos o pausados) hay en los gimnasios que tienen un plan
 * comercial, y en cuántos gimnasios. Lo usa el superadmin al quitarle la función al plan: la
 * seguridad por filas deja ver los cobros de un gimnasio a la vez, así que la transacción cambia de
 * gimnasio una vez por cada uno y al final deja el contexto sin gimnasio, como lo encontró.
 */
export async function contarCobrosAutomaticosDelPlan(
  tx: ClienteTx,
  planId: string,
): Promise<{ cobros: number; gimnasios: number }> {
  const suscripciones = await tx.suscripcion.findMany({
    where: { planId },
    select: { gimnasioId: true },
  });
  let cobros = 0;
  let gimnasios = 0;
  try {
    for (const { gimnasioId } of suscripciones) {
      await tx.$queryRaw`SELECT set_config('app.gimnasio_id', ${gimnasioId}, true)`;
      const vivos = await contarCobrosAutomaticosVivos(tx);
      cobros += vivos;
      if (vivos > 0) gimnasios += 1;
    }
  } finally {
    await tx.$queryRaw`SELECT set_config('app.gimnasio_id', '', true)`;
  }
  return { cobros, gimnasios };
}

/**
 * Cuáles de estas suscripciones llegaron a activarse alguna vez (el socio autorizó su tarjeta). Lo
 * dice la auditoría `cobro_automatico.activar`: una inscripción que se descartó o se canceló sin
 * terminar nunca tuvo cobro automático.
 */
export async function activadasAlgunaVez(tx: ClienteTx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const filas = await tx.auditoria.findMany({
    where: {
      entidad: 'suscripcion_cobro',
      entidadId: { in: ids },
      accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
    },
    select: { entidadId: true },
  });
  return new Set(filas.flatMap((f) => (f.entidadId === null ? [] : [f.entidadId])));
}
