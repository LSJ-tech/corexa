import {
  dateAFecha,
  fechaADate,
  hoyEnChile,
  TEXTO_PAGO_EN_REVISION,
  type CobroSuscripcion,
  type FechaISO,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto } from '../../lib/errores.js';
import { MS_VIGENCIA_COBRO } from '../cobro-en-linea/cobros.js';
import { servicioNoDisponible } from '../cobro-en-linea/cuenta.js';
import { diaCobroDeLaPlataforma, exigirSuscripcion, leerSuscripcion } from '../plataforma/comun.js';
import { cobroDeUnMes } from '../suscripcion/oferta-pro.js';
import { bloquearCuentaParaCobrar, pagoCorexaEncendido } from './cuenta.js';

/**
 * Los cobros de la mensualidad de COREXA: cuándo se puede pagar y qué se cobra al apretar
 * "Pagar". El monto y la fecha que cubre salen de `cobroDeUnMes`, igual que la transferencia; el
 * navegador no envía montos. Todo corre con el contexto corexa del gimnasio (`contextoDeCorexa`).
 */

/** Referencia del cobro en Mercado Pago: así no se confunde con el cobro de un socio. */
export const referenciaCorexa = (cobroId: string): string => `corexa-${cobroId}`;
export const REFERENCIA_COREXA = /^corexa-([0-9a-f-]{36})$/;

/**
 * El gimnasio pagó y ese pago no se ha registrado: COREXA lo tiene que mirar antes de que pague
 * de nuevo. Una devolución o un segundo pago de un cobro ya aplicado también quedan por revisar,
 * pero su mes está anotado: no le impiden pagar.
 */
export async function hayPagoEnRevision(tx: ClienteTx, gimnasioId: string): Promise<boolean> {
  const cobro = await tx.cobroCorexa.findFirst({
    where: { gimnasioId, estado: 'por_revisar', pagoId: null },
    select: { id: true },
  });
  return cobro !== null;
}

/**
 * La tarea deja `vencido` un cobro sin pago dos horas después de que expira, si pudo
 * consultarlo. Si Mercado Pago o la cuenta siguen sin responder, a los dos días se deja de
 * esperar: el aviso ya dice que no haga nada quien ya pagó.
 */
const MS_ESPERA_DE_UN_PAGO = 48 * 3_600_000;

/**
 * El gimnasio tiene un pago en línea sin resolver, que quizás ya hizo. Sin dirección de pago
 * nadie pudo pagarlo.
 */
export async function hayPagoAbierto(
  tx: ClienteTx,
  p: { gimnasioId: string; ahora: Date },
): Promise<boolean> {
  const cobro = await tx.cobroCorexa.findFirst({
    where: {
      gimnasioId: p.gimnasioId,
      estado: 'creado',
      urlPago: { not: null },
      expiraEn: { gt: new Date(p.ahora.getTime() - MS_ESPERA_DE_UN_PAGO) },
    },
    select: { id: true },
  });
  return cobro !== null;
}

/**
 * El mes que el gimnasio debería pagar hoy; nulo si no hay nada que cobrar, está suspendida o
 * cancelada, o hay un pago, un aviso o un pedido sin resolver.
 */
export async function mensualidadPorCobrar(
  tx: ClienteTx,
  p: { gimnasioId: string; hoy: FechaISO },
): Promise<{
  suscripcion: NonNullable<Awaited<ReturnType<typeof leerSuscripcion>>>;
  cobro: CobroSuscripcion;
} | null> {
  const { gimnasioId, hoy } = p;
  const suscripcion = await leerSuscripcion(tx, gimnasioId);
  if (suscripcion === null) return null;
  if (suscripcion.suspendidaEn !== null || suscripcion.canceladaEn !== null) return null;
  if (await hayPagoEnRevision(tx, gimnasioId)) return null;
  const pendiente = { where: { gimnasioId, estado: 'pendiente' }, select: { id: true } };
  if ((await tx.avisoPagoSuscripcion.findFirst(pendiente)) !== null) return null;
  if ((await tx.solicitudPlan.findFirst(pendiente)) !== null) return null;
  const dia = await diaCobroDeLaPlataforma(tx);
  const cobro = cobroDeUnMes(suscripcion, hoy, dia, suscripcion.precioMensual);
  return cobro.monto > 0 ? { suscripcion, cobro } : null;
}

/**
 * El botón de pagar: la cuenta de COREXA está encendida y hay una mensualidad por cobrar (así no
 * se paga dos veces).
 */
export async function puedePagarEnLinea(
  tx: ClienteTx,
  p: { gimnasioId: string; hoy: FechaISO },
): Promise<boolean> {
  if (!(await pagoCorexaEncendido(tx))) return false;
  return (await mensualidadPorCobrar(tx, p)) !== null;
}

export interface CobroCorexaCreado {
  id: string;
  monto: number;
  expiraEn: Date;
  /** `null` mientras no se haya creado la preferencia en Mercado Pago. */
  urlPago: string | null;
}

/** Con menos tiempo por delante no alcanza para pagar: se abre un cobro nuevo. */
const MS_MINIMO_PARA_REUTILIZAR = 10 * 60_000;

const CAMPOS_DEL_COBRO = { id: true, monto: true, expiraEn: true, urlPago: true } as const;

/**
 * Crea el cobro de un mes, o reutiliza el que ya está creado, vigente y calculado igual. Guarda
 * lo que se muestra hoy (monto y fechas) para comprobar al confirmar que nada cambió. Retiene la
 * cuenta y después bloquea la suscripción: de dos pedidos a la vez queda un solo cobro. Lanza
 * 409 si hoy no se puede pagar en línea.
 */
export async function crearCobroCorexa(
  tx: ClienteTx,
  p: { gimnasioId: string; usuarioId: string; ahora: Date },
): Promise<CobroCorexaCreado> {
  const { gimnasioId, ahora } = p;
  const hoy = hoyEnChile(ahora);
  if (!(await bloquearCuentaParaCobrar(tx))) throw servicioNoDisponible();
  const suscripcion = await exigirSuscripcion(tx, gimnasioId);
  if (await hayPagoEnRevision(tx, gimnasioId)) throw conflicto(TEXTO_PAGO_EN_REVISION);
  if (!(await puedePagarEnLinea(tx, { gimnasioId, hoy }))) throw servicioNoDisponible();

  const dia = await diaCobroDeLaPlataforma(tx);
  const cobro = cobroDeUnMes(suscripcion, hoy, dia, suscripcion.precioMensual);
  const mostrado = {
    gimnasioId,
    monto: cobro.monto,
    vigenteDesde:
      suscripcion.vigenteHasta === null ? null : fechaADate(dateAFecha(suscripcion.vigenteHasta)),
    cubreHasta: fechaADate(cobro.vigenteHasta),
  };

  const vigente = await tx.cobroCorexa.findFirst({
    where: {
      ...mostrado,
      estado: 'creado',
      expiraEn: { gte: new Date(ahora.getTime() + MS_MINIMO_PARA_REUTILIZAR) },
    },
    orderBy: { id: 'desc' },
    select: CAMPOS_DEL_COBRO,
  });
  if (vigente !== null) return vigente;

  return tx.cobroCorexa.create({
    data: {
      ...mostrado,
      fecha: fechaADate(hoy),
      creadoPorId: p.usuarioId,
      expiraEn: new Date(ahora.getTime() + MS_VIGENCIA_COBRO),
    },
    select: CAMPOS_DEL_COBRO,
  });
}
