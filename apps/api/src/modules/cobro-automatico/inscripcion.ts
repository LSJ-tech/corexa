import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  formatearPesos,
  hoyEnChile,
  MONTO_MINIMO_SUSCRIPCION,
  type AutomaticoActivo,
  type AutomaticoPagina,
  type EstadoCobranza,
  type FechaISO,
  type MotivoCancelacionCobro,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { pagoNoDisponible } from '../cobro-en-linea/cobros.js';
import { cuentaAlcanzaMercadoPago } from '../cobro-en-linea/cuenta.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';

/**
 * Inscribir y cancelar el cobro automático desde la página del socio. Todo lo de aquí es base de
 * datos: lo que hay que llevar a Mercado Pago lo hace `sincronizar.ts`, fuera de toda transacción,
 * a partir de la marca `desalineada` que dejan estas funciones.
 */

/** Una inscripción sin terminar sirve una hora; pasado ese plazo se descarta. */
export const MS_VIGENCIA_INSCRIPCION = 60 * 60_000;

/** Se reutiliza hasta unos minutos antes del plazo, para no devolver una dirección a punto de vencer. */
const MS_REUTILIZABLE = MS_VIGENCIA_INSCRIPCION - 5 * 60_000;

/**
 * Los motivos de cancelación de esta etapa, con nombre. La lista completa es
 * `MOTIVOS_CANCELACION_COBRO` (en `@corexa/shared`).
 */
export const MOTIVOS_CANCELACION = {
  socio: 'socio',
  mercadoPago: 'mercado_pago',
  gimnasio: 'gimnasio',
  expirada: 'expirada',
} as const satisfies Record<string, MotivoCancelacionCobro>;

export type SuscripcionCobro = NonNullable<
  Awaited<ReturnType<ClienteTx['suscripcionCobro']['findFirst']>>
>;

interface FilaMembresia extends Omit<FilaDeuda, 'estado'> {
  estado: EstadoCobranza;
  membresiaId: string;
}

interface Evaluacion {
  opcion: AutomaticoPagina | null;
  /** Solo con la opción `disponible`: lo que se guardaría al inscribir. */
  inscripcion?: {
    membresiaId: string;
    monto: number;
    periodoMeses: number;
    vencimiento: FechaISO;
  };
  /** Por qué no hay opción, cuando el motivo merece un mensaje propio. */
  razon?: 'monto_minimo' | 'vence_hoy';
}

/**
 * El cobro automático en curso del socio (activo o pausado), sin mirar si el gimnasio todavía lo
 * ofrece, si el socio sigue activo ni si pasa por recepción: mientras Mercado Pago pueda cobrarle,
 * el socio tiene que poder verlo y cancelarlo. `null` si no tiene ninguno.
 */
export async function cobroVigenteDelSocio(
  tx: ClienteTx,
  socioId: string,
): Promise<AutomaticoActivo | null> {
  const vigente = await tx.suscripcionCobro.findFirst({
    where: { estado: { in: ['activa', 'pausada'] }, membresia: { socioId } },
    select: { monto: true, proximoCargo: true },
    orderBy: { id: 'asc' },
  });
  if (vigente === null) return null;
  return {
    tipo: 'activo',
    monto: vigente.monto,
    proximoCargo: vigente.proximoCargo === null ? null : dateAFecha(vigente.proximoCargo),
    llegaAMercadoPago: await cuentaAlcanzaMercadoPago(tx),
  };
}

/**
 * Qué puede hacer hoy el socio con el cobro automático. Mira el mismo estado que la página de
 * pago (vista `v_estado_socios`) y la misma cuenta de lo que debe que usa recepción.
 */
async function evaluar(tx: ClienteTx, socioId: string, ahora: Date): Promise<Evaluacion> {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { activo: true },
  });
  if (socio?.activo !== true) return { opcion: null };

  const [fila] = await tx.$queryRaw<FilaMembresia[]>`
    SELECT v.estado_cobranza AS "estado", v.vencimiento, m.dia_pago::int AS "diaPago",
           p.duracion_dias::int AS "duracionDias", p.duracion_meses::int AS "duracionMeses",
           p.precio AS "precioPlan", m.precio_especial AS "precioEspecial",
           m.id::text AS "membresiaId"
    FROM v_estado_socios v
    JOIN membresias m ON m.id = v.membresia_id
    JOIN planes p ON p.id = m.plan_id
    WHERE v.socio_id = ${socioId}::uuid`;
  if (fila === undefined || fila.estado === 'congelado') return { opcion: null };

  const vigente = await cobroVigenteDelSocio(tx, socioId);
  if (vigente !== null) return { opcion: vigente };

  // Solo planes por meses: un plan por días no tiene "periodo" que cobrar cada mes.
  if (fila.duracionMeses === null) return { opcion: null };
  if (fila.estado === 'vencido' || fila.estado === 'moroso') {
    return { opcion: { tipo: 'ponte_al_dia' } };
  }

  // Mercado Pago toma un inicio futuro como días gratis y cobra ese día: el inicio tiene que ser
  // mañana o después. El mismo día del vencimiento el socio solo ve el pago normal.
  const hoy = hoyEnChile(ahora);
  const vencimiento = dateAFecha(fila.vencimiento);
  if (vencimiento <= hoy) return { opcion: null, razon: 'vence_hoy' };
  const monto = deudaDeFila(fila, hoy).precioPorPeriodo;
  if (monto < MONTO_MINIMO_SUSCRIPCION) return { opcion: null, razon: 'monto_minimo' };
  return {
    opcion: { tipo: 'disponible', monto, periodoMeses: fila.duracionMeses, desde: vencimiento },
    inscripcion: {
      membresiaId: fila.membresiaId,
      monto,
      periodoMeses: fila.duracionMeses,
      vencimiento,
    },
  };
}

/**
 * Lo que la página pública dice del cobro automático de un socio: `disponible`, `activo`,
 * `ponte_al_dia` o `null`. Quien llama ya comprobó que el gimnasio lo ofrece.
 */
export async function opcionAutomatica(
  tx: ClienteTx,
  socioId: string,
  ahora: Date = new Date(),
): Promise<AutomaticoPagina | null> {
  return (await evaluar(tx, socioId, ahora)).opcion;
}

function mensajeNoDisponible(evaluacion: Evaluacion): string {
  switch (evaluacion.opcion?.tipo) {
    case 'activo':
      return 'Tu cobro automático ya está activo.';
    case 'ponte_al_dia':
      return 'Ponte al día para activar el cobro automático.';
    default:
  }
  if (evaluacion.razon === 'monto_minimo') {
    return `El cobro automático necesita un monto de al menos ${formatearPesos(MONTO_MINIMO_SUSCRIPCION)} por periodo. Puedes pagar con el botón normal.`;
  }
  if (evaluacion.razon === 'vence_hoy') {
    return 'Tu plan vence hoy: paga con el botón normal y activa el cobro automático desde mañana.';
  }
  return 'El cobro automático no está disponible para tu plan.';
}

/** El enlace es del socio y sigue vigente: las llaves foráneas no ligan a uno con el otro. */
async function exigirEnlaceDelSocio(tx: ClienteTx, enlaceId: string, socioId: string) {
  const enlace = await tx.enlacePago.findFirst({
    where: { id: enlaceId, socioId, revocadoEn: null },
    select: { id: true },
  });
  if (enlace === null) throw pagoNoDisponible();
}

/** Bloquea las membresías del socio: el cálculo no se mezcla con una operación de recepción. */
async function bloquearMembresias(tx: ClienteTx, socioId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM membresias WHERE socio_id = ${socioId}::uuid FOR UPDATE`;
}

/**
 * Deja la inscripción del socio lista para llevarla a Mercado Pago: una suscripción `pendiente` con
 * lo que cuesta un periodo hoy y el vencimiento actual como primer cargo. Vuelve a revisar todo con
 * la membresía bloqueada. El enlace y la membresía tienen que ser del mismo socio (la base solo
 * fija que sean del mismo gimnasio): la membresía sale de `socioId` y el enlace se busca con él.
 *
 * Una inscripción anterior sin terminar se reutiliza si tiene menos de una hora (con un margen de
 * unos minutos), el mismo correo y los mismos términos, y:
 * - todavía no existe en Mercado Pago (falló al crearla), o
 * - existe y quien llama ya comprobó con Mercado Pago, fuera de la transacción, que sigue pendiente
 *   (`verificada`); la dirección de inscripción la lee quien llama de esa misma consulta.
 * En cualquier otro caso se descarta (`cancelada`, motivo `expirada`, `desalineada`) y se crea una
 * nueva; la sincronización cancela la vieja allá. Nunca se descarta una que exista en Mercado Pago
 * sin haberla comprobado: el socio pudo autorizarla (ver `rutas-publicas.ts`). Hay a lo sumo una no
 * cancelada por membresía.
 */
export async function inscribir(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    enlaceId: string;
    socioId: string;
    correo: string;
    ahora: Date;
    /** La suscripción pendiente que Mercado Pago confirmó como todavía sin autorizar. */
    verificada?: { suscripcionId: string };
  },
): Promise<SuscripcionCobro> {
  await exigirEnlaceDelSocio(tx, p.enlaceId, p.socioId);
  await bloquearMembresias(tx, p.socioId);
  const evaluacion = await evaluar(tx, p.socioId, p.ahora);
  if (evaluacion.inscripcion === undefined) throw conflicto(mensajeNoDisponible(evaluacion));
  const { membresiaId, monto, periodoMeses, vencimiento } = evaluacion.inscripcion;
  const proximoCargo = fechaADate(vencimiento);
  const correo = p.correo.trim().toLowerCase();

  const pendiente = await tx.suscripcionCobro.findFirst({
    where: { membresiaId, estado: 'pendiente' },
  });
  if (pendiente !== null) {
    const reutilizable =
      (pendiente.proveedorSuscripcionId === null || p.verificada?.suscripcionId === pendiente.id) &&
      p.ahora.getTime() - pendiente.creadoEn.getTime() < MS_REUTILIZABLE &&
      pendiente.correoPagador.toLowerCase() === correo &&
      pendiente.enlaceId === p.enlaceId &&
      pendiente.monto === monto &&
      pendiente.periodoMeses === periodoMeses &&
      pendiente.proximoCargo?.getTime() === proximoCargo.getTime();
    if (reutilizable) return pendiente;
    await descartar(tx, pendiente.id, p);
  }

  const creada = await tx.suscripcionCobro.create({
    data: {
      gimnasioId: p.gimnasioId,
      membresiaId,
      enlaceId: p.enlaceId,
      correoPagador: correo,
      monto,
      periodoMeses,
      proximoCargo,
      // Todavía no existe en Mercado Pago.
      desalineada: true,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INSCRIBIR,
    entidad: 'suscripcion_cobro',
    entidadId: creada.id,
    datos: { monto, periodoMeses },
  });
  return creada;
}

/** Una inscripción vieja o distinta: queda cancelada, y la sincronización la cancela en Mercado Pago. */
async function descartar(
  tx: ClienteTx,
  id: string,
  p: { gimnasioId: string; ahora: Date },
): Promise<void> {
  await tx.suscripcionCobro.update({
    where: { id },
    data: {
      estado: 'cancelada',
      motivoCancelacion: MOTIVOS_CANCELACION.expirada,
      canceladaEn: p.ahora,
      desalineada: true,
    },
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    entidad: 'suscripcion_cobro',
    entidadId: id,
    datos: { motivo: MOTIVOS_CANCELACION.expirada },
  });
}

/**
 * El socio cancela su cobro automático (o descarta una inscripción sin terminar): todas las
 * suscripciones no canceladas de sus membresías, en orden. Deja cada fila `cancelada` y
 * `desalineada`; quien llama sincroniza después, fuera de la transacción, y si Mercado Pago falla
 * la tarea lo termina. Devuelve las canceladas; vacío si no tenía ninguna (cancelar dos veces no es
 * un error).
 */
export async function cancelarDesdeSocio(
  tx: ClienteTx,
  p: { gimnasioId: string; enlaceId: string; socioId: string; ahora: Date },
): Promise<SuscripcionCobro[]> {
  await exigirEnlaceDelSocio(tx, p.enlaceId, p.socioId);
  await bloquearMembresias(tx, p.socioId);
  const vigentes = await tx.suscripcionCobro.findMany({
    where: { estado: { not: 'cancelada' }, membresia: { socioId: p.socioId } },
    orderBy: { id: 'asc' },
  });
  const canceladas: SuscripcionCobro[] = [];
  for (const vigente of vigentes) {
    const cancelada = await tx.suscripcionCobro.update({
      where: { id: vigente.id },
      data: {
        estado: 'cancelada',
        motivoCancelacion: MOTIVOS_CANCELACION.socio,
        canceladaPorId: null,
        canceladaEn: p.ahora,
        desalineada: true,
      },
    });
    await registrarAuditoria(tx, {
      gimnasioId: p.gimnasioId,
      usuarioId: null,
      accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
      entidad: 'suscripcion_cobro',
      entidadId: cancelada.id,
      datos: { motivo: MOTIVOS_CANCELACION.socio },
    });
    canceladas.push(cancelada);
  }
  return canceladas;
}
