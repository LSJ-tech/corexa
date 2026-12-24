import { dateAFecha, type EstadoCobranza, type FechaISO } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado, type ErrorApp } from '../../lib/errores.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';

/**
 * Los cobros en línea: lo que se calcula cuando el socio aprieta "Pagar". El monto sale siempre
 * de la misma cuenta que usa recepción (`deudaDeFila`); el navegador solo dice cuántos periodos.
 */

/** Cuánto dura un cobro (y su preferencia en Mercado Pago). */
export const MS_VIGENCIA_COBRO = 60 * 60_000;

/**
 * Cuánto se espera, después de que vence un cobro, antes de darlo por no pagado. Mientras tanto
 * el pago puede estar en camino.
 */
export const MS_ESPERA_SIN_PAGO = 2 * 60 * 60_000;

/** Una sola respuesta para todo lo que no se puede mostrar: el código no revela por qué. */
export function pagoNoDisponible(): ErrorApp {
  return noEncontrado('El pago en línea no está disponible.');
}

const MENSAJE_RECEPCION = 'Acércate a recepción para ponerte al día.';
const MENSAJE_AL_DIA = 'Estás al día: no tienes nada que pagar.';

export interface CobroCreado {
  id: string;
  monto: number;
  periodos: number;
  expiraEn: Date;
  /** `null` mientras no se haya creado la preferencia en Mercado Pago. */
  urlPago: string | null;
}

/** Lo que el socio puede hacer hoy con su membresía. */
export type Situacion =
  | { tipo: 'recepcion' }
  | { tipo: 'al_dia'; vencimiento: FechaISO }
  | {
      tipo: 'puede_pagar';
      periodosMaximo: number;
      precioPorPeriodo: number;
      etiqueta: string;
      membresiaId: string;
      planId: string;
      vencimiento: Date;
    };

interface FilaMembresia extends Omit<FilaDeuda, 'estado'> {
  estado: EstadoCobranza;
  membresiaId: string;
  planId: string;
}

/**
 * Lo que debe el socio y qué puede hacer: pagar (por vencer, vencido o moroso), nada (al día) o
 * pasar por recepción (inactivo, congelado o sin plan). `null` si el socio no existe, está
 * eliminado o es de otro gimnasio (lo filtra RLS). El estado sale de la misma vista que el panel.
 */
export async function situacionDelSocio(
  tx: ClienteTx,
  socioId: string,
): Promise<{ nombre: string; situacion: Situacion } | null> {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { nombre: true, activo: true },
  });
  if (socio === null) return null;
  // Solo el nombre de pila: es lo único del socio que sale en una página sin sesión.
  const nombre = socio.nombre.trim().split(/\s+/)[0] ?? '';

  const [fila] = await tx.$queryRaw<FilaMembresia[]>`
    SELECT v.estado_cobranza AS "estado", v.vencimiento, m.dia_pago::int AS "diaPago",
           p.duracion_dias::int AS "duracionDias", p.duracion_meses::int AS "duracionMeses",
           p.precio AS "precioPlan", m.precio_especial AS "precioEspecial",
           m.id::text AS "membresiaId", p.id::text AS "planId"
    FROM v_estado_socios v
    JOIN membresias m ON m.id = v.membresia_id
    JOIN planes p ON p.id = m.plan_id
    WHERE v.socio_id = ${socioId}::uuid`;
  if (!socio.activo || fila === undefined || fila.estado === 'congelado') {
    return { nombre, situacion: { tipo: 'recepcion' } };
  }
  if (fila.estado === 'al_dia') {
    return {
      nombre,
      situacion: { tipo: 'al_dia', vencimiento: dateAFecha(fila.vencimiento) },
    };
  }
  const deuda = deudaDeFila(fila);
  return {
    nombre,
    situacion: {
      tipo: 'puede_pagar',
      // Igual que `registrarPago`: se pagan los periodos atrasados, y al menos uno.
      periodosMaximo: Math.max(1, deuda.periodos),
      precioPorPeriodo: deuda.precioPorPeriodo,
      // Se lo dice al socio, de tú; `etiquetaDeuda` es la del panel y habla de él.
      etiqueta:
        deuda.periodos > 1 ? `Debes ${String(deuda.periodos)} meses` : 'Renovación pendiente',
      membresiaId: fila.membresiaId,
      planId: fila.planId,
      vencimiento: fila.vencimiento,
    },
  };
}

/**
 * Crea el cobro de `periodos` periodos de la membresía del socio, o reutiliza el que ya está
 * creado, vigente y calculado igual. Guarda el vencimiento y el plan de este momento para
 * comprobar al confirmar el pago que nada cambió. Bloquea la membresía: una operación de
 * recepción a la vez no se mezcla con el cálculo.
 */
export async function crearCobro(
  tx: ClienteTx,
  p: { gimnasioId: string; enlaceId: string; socioId: string; periodos: number; ahora: Date },
): Promise<CobroCreado> {
  // El enlace es del socio y sigue vigente: las llaves foráneas no ligan a uno con el otro.
  const enlace = await tx.enlacePago.findFirst({
    where: { id: p.enlaceId, socioId: p.socioId, revocadoEn: null },
    select: { id: true },
  });
  if (enlace === null) throw pagoNoDisponible();

  await tx.$queryRaw`
    SELECT id FROM membresias WHERE socio_id = ${p.socioId}::uuid AND estado <> 'terminada'
    FOR UPDATE`;
  const actual = await situacionDelSocio(tx, p.socioId);
  if (actual === null) throw pagoNoDisponible();
  const { situacion } = actual;
  if (situacion.tipo === 'al_dia') throw conflicto(MENSAJE_AL_DIA);
  if (situacion.tipo === 'recepcion') throw conflicto(MENSAJE_RECEPCION);

  if (p.periodos > situacion.periodosMaximo) {
    const mensaje =
      situacion.periodosMaximo === 1
        ? 'Solo puedes pagar un periodo.'
        : `Debes ${String(situacion.periodosMaximo)} meses: no se pueden pagar más.`;
    throw errorDeValidacion([{ campo: 'periodos', mensaje }]);
  }
  const monto = p.periodos * situacion.precioPorPeriodo;
  if (monto <= 0) throw conflicto(MENSAJE_RECEPCION);

  const vigente = await tx.cobroEnLinea.findFirst({
    where: {
      membresiaId: situacion.membresiaId,
      enlaceId: p.enlaceId,
      estado: 'creado',
      periodos: p.periodos,
      monto,
      planId: situacion.planId,
      vencimientoBase: situacion.vencimiento,
      expiraEn: { gt: p.ahora },
    },
    orderBy: { id: 'desc' },
    select: { id: true, monto: true, periodos: true, expiraEn: true, urlPago: true },
  });
  if (vigente !== null) return vigente;

  return tx.cobroEnLinea.create({
    data: {
      gimnasioId: p.gimnasioId,
      membresiaId: situacion.membresiaId,
      enlaceId: p.enlaceId,
      monto,
      periodos: p.periodos,
      vencimientoBase: situacion.vencimiento,
      planId: situacion.planId,
      expiraEn: new Date(p.ahora.getTime() + MS_VIGENCIA_COBRO),
    },
    select: { id: true, monto: true, periodos: true, expiraEn: true, urlPago: true },
  });
}
