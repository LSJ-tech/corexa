import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  MONTO_MINIMO_SUSCRIPCION,
  rigeDesdeSubida,
  type EstadoCobranza,
  type FechaISO,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';
import { cancelar, registrarTocada, SIN_AVISO_DE_SUBIDA } from './cancelacion.js';
import type { SuscripcionCobro } from './inscripcion.js';

/**
 * El monto de una suscripción de cobro frente al precio de la membresía. Vive aparte de `alinear.ts`
 * porque también lo usa `sincronizar.ts` (al activar una inscripción), y `alinear.ts` ya depende de él.
 */

/** Lo que el cambio dejó por avisar al socio (los correos los envía la etapa de avisos). */
export interface ResultadoAlineacion {
  /** El socio tiene que volver a inscribirse: solo con `reactivar` (ver `debeReinscribir`). */
  reinscribir: boolean;
  /** Un monto más alto quedó anotado: hay que avisarle al socio antes de que rija. */
  subida: { suscripcionId: string; montoNuevo: number; rigeDesde: FechaISO } | null;
}

export const SIN_AVISOS: ResultadoAlineacion = { reinscribir: false, subida: null };

export interface FilaMembresia extends Omit<FilaDeuda, 'estado'> {
  estado: EstadoCobranza;
}

/** Lo que hace falta para saber cuánto cuesta hoy un periodo de la membresía. */
export async function filaDeMembresia(
  tx: ClienteTx,
  membresiaId: string,
): Promise<FilaMembresia | null> {
  const [fila] = await tx.$queryRaw<FilaMembresia[]>`
    SELECT v.estado_cobranza AS "estado", v.vencimiento, m.dia_pago::int AS "diaPago",
           p.duracion_dias::int AS "duracionDias", p.duracion_meses::int AS "duracionMeses",
           p.precio AS "precioPlan", m.precio_especial AS "precioEspecial"
    FROM v_estado_socios v
    JOIN membresias m ON m.id = v.membresia_id
    JOIN planes p ON p.id = m.plan_id
    WHERE m.id = ${membresiaId}::uuid`;
  return fila ?? null;
}

export async function anotarMonto(
  tx: ClienteTx,
  s: SuscripcionCobro,
  cambio: { antes: number; despues: number; rigeDesde: FechaISO | null; promovido?: true },
): Promise<void> {
  await registrarAuditoria(tx, {
    gimnasioId: s.gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO,
    entidad: 'suscripcion_cobro',
    entidadId: s.id,
    datos: cambio,
  });
}

/**
 * El precio de un periodo cambió. Lo que baja rige de inmediato; lo que sube se anota con la fecha
 * desde la que rige (el primer cargo con al menos `DIAS_AVISO_SUBIDA` días de aviso) y mientras
 * tanto se sigue cobrando el monto anterior. Una inscripción sin terminar toma el precio nuevo de
 * inmediato: todavía no hay nadie a quien avisarle.
 */
export async function alinearPrecio(
  tx: ClienteTx,
  vista: SuscripcionCobro,
  ahora: Date,
): Promise<ResultadoAlineacion> {
  // La fila que llega pudo leerse antes de que otra transacción la activara, la cancelara o le
  // anotara otro monto: se bloquea y se vuelve a leer, y todo se decide con lo que hay de verdad.
  await tx.$queryRaw`SELECT id FROM suscripciones_cobro WHERE id = ${vista.id}::uuid FOR UPDATE`;
  const s = await tx.suscripcionCobro.findUnique({ where: { id: vista.id } });
  if (s === null || s.estado === 'cancelada') return SIN_AVISOS;
  const fila = await filaDeMembresia(tx, s.membresiaId);
  if (fila === null) return SIN_AVISOS;
  const hoy = hoyEnChile(ahora);
  const nuevo = deudaDeFila(fila, hoy).precioPorPeriodo;
  if (nuevo < MONTO_MINIMO_SUSCRIPCION) {
    await cancelar(tx, s, 'monto_minimo', ahora);
    return SIN_AVISOS;
  }

  const subeConAviso = nuevo > s.monto && s.estado !== 'pendiente';
  if (subeConAviso) {
    // El mismo aumento ya anotado conserva su fecha: pedir otra vez no reinicia el aviso.
    if (s.montoNuevo === nuevo) return SIN_AVISOS;
    const proximoCargo =
      s.proximoCargo === null ? dateAFecha(fila.vencimiento) : dateAFecha(s.proximoCargo);
    const rigeDesde = rigeDesdeSubida({
      aviso: hoy,
      proximoCargo,
      periodoMeses: s.periodoMeses,
      diaPago: fila.diaPago ?? diaDe(proximoCargo),
    });
    await tx.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: nuevo,
        rigeDesde: fechaADate(rigeDesde),
        ...SIN_AVISO_DE_SUBIDA,
        desalineada: true,
      },
    });
    registrarTocada(tx, s.id);
    await anotarMonto(tx, s, { antes: s.monto, despues: nuevo, rigeDesde });
    return { reinscribir: false, subida: { suscripcionId: s.id, montoNuevo: nuevo, rigeDesde } };
  }

  // Igual o más bajo: rige ya, y un aumento anotado deja de tener sentido.
  if (nuevo === s.monto && s.montoNuevo === null) return SIN_AVISOS;
  await tx.suscripcionCobro.update({
    where: { id: s.id },
    data: {
      monto: nuevo,
      montoNuevo: null,
      rigeDesde: null,
      ...SIN_AVISO_DE_SUBIDA,
      desalineada: true,
    },
  });
  registrarTocada(tx, s.id);
  await anotarMonto(tx, s, { antes: s.montoNuevo ?? s.monto, despues: nuevo, rigeDesde: null });
  return SIN_AVISOS;
}
