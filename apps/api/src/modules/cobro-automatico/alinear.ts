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
  type MotivoCancelacionCobro,
} from '@corexa/shared';
import { enContexto, type ClienteTx } from '../../lib/db/index.js';
import { enSerie } from '../../lib/serie.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { deudaDeFila, type FilaDeuda } from '../pagos/deuda.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { enviarAvisos } from './avisos.js';
import { cancelar, registrarTocada, SIN_AVISO_DE_SUBIDA } from './cancelacion.js';
import type { SuscripcionCobro } from './inscripcion.js';
import {
  refrescarDesdeProveedor,
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from './sincronizar.js';

/**
 * Mantener las suscripciones de cobro automático iguales a la membresía. Todo lo de aquí es base de
 * datos y corre dentro de la transacción del cambio que lo causa (congelar, cambiar un precio, anular
 * un pago...): deja en la suscripción el estado que Corexa quiere y la marca `desalineada`. Nada se
 * llama a Mercado Pago aquí: `sincronizarPendientes` lo lleva allá después de confirmar, y la tarea
 * programada lo reintenta si falla. Así una falla de Mercado Pago nunca deshace el cambio en Corexa.
 *
 * Mercado Pago no mueve la fecha del próximo cargo de una suscripción ya creada (su PUT responde 200
 * y la ignora). Por eso todo cambio que mueve el vencimiento (congelar, anular un pago, cambiar el
 * día de pago o la duración del plan) cancela la suscripción en vez de pausarla o moverla: el socio
 * tiene que volver a inscribirse (el correo que se lo pide es de la etapa de avisos, ver
 * `debeReinscribir`).
 */

export type CambioMembresia = 'congelar' | 'reactivar' | 'precio' | 'vencimiento' | 'cancelar';

/** Lo que el cambio dejó por avisar al socio (los correos los envía la etapa de avisos). */
export interface ResultadoAlineacion {
  /** El socio tiene que volver a inscribirse: solo con `reactivar` (ver `debeReinscribir`). */
  reinscribir: boolean;
  /** Un monto más alto quedó anotado: hay que avisarle al socio antes de que rija. */
  subida: { suscripcionId: string; montoNuevo: number; rigeDesde: FechaISO } | null;
}

const SIN_AVISOS: ResultadoAlineacion = { reinscribir: false, subida: null };

/** Las suscripciones no canceladas de una membresía (a lo más una). */
function vigenteDe(tx: ClienteTx, membresiaId: string): Promise<SuscripcionCobro | null> {
  return tx.suscripcionCobro.findFirst({
    where: { membresiaId, estado: { not: 'cancelada' } },
  });
}

/**
 * Cancelar por un cambio de fechas (congelar, vencimiento). Una inscripción sin terminar nunca tuvo
 * una tarjeta autorizada: se descarta como `expirada` y no pide volver a inscribirse.
 */
function cancelarPorFechas(
  tx: ClienteTx,
  s: SuscripcionCobro,
  motivo: 'congelar' | 'reinscribir',
  ahora: Date,
): Promise<void> {
  return cancelar(tx, s, s.estado === 'pendiente' ? 'expirada' : motivo, ahora);
}

interface FilaMembresia extends Omit<FilaDeuda, 'estado'> {
  estado: EstadoCobranza;
}

/** Lo que hace falta para saber cuánto cuesta hoy un periodo de la membresía. */
async function filaDeMembresia(tx: ClienteTx, membresiaId: string): Promise<FilaMembresia | null> {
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

async function anotarMonto(
  tx: ClienteTx,
  s: SuscripcionCobro,
  cambio: { antes: number; despues: number; rigeDesde: FechaISO | null },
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
async function alinearPrecio(
  tx: ClienteTx,
  s: SuscripcionCobro,
  ahora: Date,
): Promise<ResultadoAlineacion> {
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

/**
 * ¿Tiene que volver a inscribirse? Sí si no tiene ninguna suscripción vigente y la última que se
 * canceló fue por congelar o por un cambio de fechas (`congelar`, `reinscribir`). Quien envía el
 * correo de reinscripción lo pregunta una vez, al reactivar.
 */
export async function debeReinscribir(tx: ClienteTx, membresiaId: string): Promise<boolean> {
  return (await suscripcionAReinscribir(tx, membresiaId)) !== null;
}

/** La suscripción cancelada cuyo socio tiene que volver a inscribirse (ver `debeReinscribir`). */
async function suscripcionAReinscribir(tx: ClienteTx, membresiaId: string): Promise<string | null> {
  if ((await vigenteDe(tx, membresiaId)) !== null) return null;
  const ultima = await tx.suscripcionCobro.findFirst({
    where: { membresiaId, estado: 'cancelada' },
    orderBy: { id: 'desc' },
    select: { id: true, motivoCancelacion: true },
  });
  const pide =
    ultima?.motivoCancelacion === 'congelar' || ultima?.motivoCancelacion === 'reinscribir';
  return pide ? ultima.id : null;
}

/**
 * Escribe en la suscripción no cancelada de la membresía lo que ahora corresponde, marcándola
 * `desalineada`. Quien llama ya bloqueó la membresía y ya guardó el cambio, así que se lee la
 * membresía tal como quedó.
 *
 * - `congelar`: cancelada, motivo `congelar` (Mercado Pago no puede mover la fecha del próximo
 *   cargo, así que pausar y reanudar cobraría en la fecha vieja).
 * - `reactivar`: no hay nada que reanudar. Dice en `reinscribir` si hay que pedirle al socio que
 *   vuelva a inscribirse, y deja esa suscripción cancelada entre las tocadas: la ruta la lleva a la
 *   etapa de avisos, que le manda el correo de reinscripción una sola vez.
 * - `vencimiento`: cancelada, motivo `reinscribir` (cambió el vencimiento, el día de pago o la duración).
 * - `precio`: el monto baja de inmediato o sube con aviso (ver `alinearPrecio`).
 * - `cancelar`: cancelada con el `motivo` dado.
 */
export async function alinearMembresia(
  tx: ClienteTx,
  membresiaId: string,
  cambio: CambioMembresia,
  ahora: Date,
  motivo?: MotivoCancelacionCobro,
): Promise<ResultadoAlineacion> {
  const vigente = await vigenteDe(tx, membresiaId);
  switch (cambio) {
    case 'reactivar': {
      // Con una vigente (no debería), el vencimiento ya cambió: tampoco sirve.
      if (vigente !== null) await cancelarPorFechas(tx, vigente, 'reinscribir', ahora);
      const aReinscribir = await suscripcionAReinscribir(tx, membresiaId);
      if (aReinscribir !== null) registrarTocada(tx, aReinscribir);
      return { reinscribir: aReinscribir !== null, subida: null };
    }
    case 'congelar':
      if (vigente !== null) await cancelarPorFechas(tx, vigente, 'congelar', ahora);
      return SIN_AVISOS;
    case 'vencimiento':
      if (vigente !== null) await cancelarPorFechas(tx, vigente, 'reinscribir', ahora);
      return SIN_AVISOS;
    case 'precio':
      return vigente === null ? SIN_AVISOS : alinearPrecio(tx, vigente, ahora);
    case 'cancelar':
      if (motivo === undefined) throw new TypeError('Cancelar una suscripción exige un motivo.');
      if (vigente !== null) await cancelar(tx, vigente, motivo, ahora);
      return SIN_AVISOS;
  }
}

/**
 * Las suscripciones de las membresías en curso de un plan, después de editarlo: sin meses se
 * cancelan (`plan_sin_meses`); con otra duración se cancelan para volver a inscribirse (el periodo
 * de la suscripción es la duración del plan); si no, se revisa el precio. Devuelve las subidas que
 * quedaron anotadas.
 */
export async function alinearPlan(
  tx: ClienteTx,
  planId: string,
  ahora: Date,
): Promise<NonNullable<ResultadoAlineacion['subida']>[]> {
  const subidas: NonNullable<ResultadoAlineacion['subida']>[] = [];
  const vigentes = await tx.suscripcionCobro.findMany({
    where: { estado: { not: 'cancelada' }, membresia: { planId, estado: { not: 'terminada' } } },
    orderBy: { id: 'asc' },
  });
  if (vigentes.length === 0) return subidas;
  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: planId },
    select: { duracionMeses: true },
  });
  await enSerie(vigentes, async (s) => {
    if (plan.duracionMeses === null) {
      await cancelar(tx, s, 'plan_sin_meses', ahora);
    } else if (plan.duracionMeses !== s.periodoMeses) {
      await cancelarPorFechas(tx, s, 'reinscribir', ahora);
    } else {
      const { subida } = await alinearPrecio(tx, s, ahora);
      if (subida !== null) subidas.push(subida);
    }
    return true;
  });
  return subidas;
}

/** Una inscripción sin terminar más joven que esto todavía la está terminando su propia ruta. */
const MINUTOS_INSCRIPCION_EN_CURSO = 2;
/** Una inscripción sin terminar que lleva tanto en Mercado Pago sin autorizarse se da por abandonada. */
const DIAS_INSCRIPCION_ABANDONADA = 7;
/** Lo más que una ruta lleva a Mercado Pago dentro de su propia solicitud; el resto es de la tarea. */
export const MAXIMO_SINCRONIZADAS_POR_RUTA = 20;

const MS_POR_MINUTO = 60_000;
const MS_POR_DIA = 86_400_000;

/**
 * Pasa a rige el monto anotado de una suscripción que ya llegó a su fecha. Solo escribe si la fila
 * sigue como se leyó: si entre la lectura y la escritura alguien cambió el precio (o canceló), esa
 * decisión más nueva gana y no se pisa. Devuelve si la promovió.
 */
export async function promoverMontoNuevo(tx: ClienteTx, s: SuscripcionCobro): Promise<boolean> {
  if (s.montoNuevo === null) return false;
  const { count } = await tx.suscripcionCobro.updateMany({
    where: {
      id: s.id,
      estado: s.estado,
      monto: s.monto,
      montoNuevo: s.montoNuevo,
      rigeDesde: s.rigeDesde,
      // Solo rige lo que el socio ya fue avisado (el correo sale antes que cualquier cargo nuevo).
      avisoSubidaEn: { not: null },
    },
    data: {
      monto: s.montoNuevo,
      montoNuevo: null,
      rigeDesde: null,
      ...SIN_AVISO_DE_SUBIDA,
      desalineada: true,
    },
  });
  if (count !== 1) return false;
  registrarTocada(tx, s.id);
  await anotarMonto(tx, s, { antes: s.monto, despues: s.montoNuevo, rigeDesde: null });
  return true;
}

/**
 * ¿El aumento anotado ya llegó a su fecha y el socio fue avisado? Rige desde el cargo cuyo
 * vencimiento es `rigeDesde`. Sin el correo enviado no rige nunca: no se cobra más sin avisar.
 */
function aumentoVencido(s: SuscripcionCobro): boolean {
  return (
    s.montoNuevo !== null &&
    s.avisoSubidaEn !== null &&
    s.rigeDesde !== null &&
    s.estado !== 'cancelada' &&
    s.proximoCargo !== null &&
    dateAFecha(s.proximoCargo) >= dateAFecha(s.rigeDesde)
  );
}

interface OpcionesSincronizacion {
  /**
   * Solo estas suscripciones (las que acaba de tocar una ruta): son las únicas que se llevan a
   * Mercado Pago. Sin esto se revisa todo lo desalineado del gimnasio (la tarea programada).
   */
  ids?: readonly string[];
}

/**
 * Lleva a Mercado Pago, de a una, las suscripciones `desalineada` del gimnasio (o solo las `ids`),
 * fuera de toda transacción. Antes pasa a rige el monto anotado de las que ya llegaron a su fecha
 * (el próximo cargo es el primero que lo lleva), porque Mercado Pago recibe siempre el `monto` de la
 * fila. Una falla del proveedor deja la fila desalineada y sigue con las demás; nunca lanza por eso.
 * Devuelve cuántas quedaron alineadas.
 */
export async function sincronizarPendientes(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
  opciones: OpcionesSincronizacion = {},
): Promise<number> {
  const { ids: pedidas } = opciones;
  const contexto = contextoDeSistema(gimnasioId);
  const ids = await enContexto(deps.prisma, contexto, async (tx) => {
    // Una inscripción que recién empezó la está terminando su ruta: la tarea no se le adelanta.
    const demasiadoNueva = new Date(
      deps.ahora.getTime() - MINUTOS_INSCRIPCION_EN_CURSO * MS_POR_MINUTO,
    );
    const filas = await tx.suscripcionCobro.findMany({
      where:
        pedidas === undefined
          ? {
              OR: [
                {
                  desalineada: true,
                  NOT: { estado: 'pendiente', creadoEn: { gt: demasiadoNueva } },
                },
                { montoNuevo: { not: null }, estado: { not: 'cancelada' } },
              ],
            }
          : { id: { in: [...pedidas] } },
      orderBy: { id: 'asc' },
    });
    const promovidas = new Set<string>();
    await enSerie(filas.filter(aumentoVencido), async (s) => {
      if (await promoverMontoNuevo(tx, s)) promovidas.add(s.id);
      return true;
    });
    return filas.filter((s) => s.desalineada || promovidas.has(s.id)).map((s) => s.id);
  });

  let alineadas = 0;
  await enSerie(ids, async (id) => {
    try {
      if ((await sincronizarSuscripcion(deps, gimnasioId, id)).alineada) alineadas += 1;
    } catch (error) {
      // Una falla interna de una fila no detiene a las demás: la tarea la reintenta.
      deps.alFallar?.(error);
    }
    return true;
  });
  return alineadas;
}

/**
 * Las inscripciones sin terminar que llevan más de `DIAS_INSCRIPCION_ABANDONADA` días en Mercado Pago
 * sin que el socio las autorice se dan por abandonadas: se cancelan (`expirada`) y quedan
 * desalineadas para que la sincronización las cancele también allá y la tarea deje de consultarlas.
 * Se salta las que Mercado Pago no pudo confirmar en esta vuelta (podrían estar autorizadas), y cada
 * fila va en su propia transacción: una falla se anota y no detiene a las demás.
 */
async function expirarInscripcionesAbandonadas(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
  sinConfirmar: ReadonlySet<string>,
): Promise<void> {
  const limite = new Date(deps.ahora.getTime() - DIAS_INSCRIPCION_ABANDONADA * MS_POR_DIA);
  const contexto = contextoDeSistema(gimnasioId);
  const abandonadas = await enContexto(deps.prisma, contexto, (tx) =>
    tx.suscripcionCobro.findMany({
      where: {
        estado: 'pendiente',
        proveedorSuscripcionId: { not: null },
        creadoEn: { lt: limite },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
  await enSerie(
    abandonadas.filter(({ id }) => !sinConfirmar.has(id)),
    async ({ id }) => {
      try {
        await enContexto(deps.prisma, contexto, async (tx) => {
          // Se vuelve a leer: el socio pudo autorizarla desde que se listó.
          const s = await tx.suscripcionCobro.findFirst({ where: { id, estado: 'pendiente' } });
          if (s !== null) await cancelar(tx, s, 'expirada', deps.ahora);
        });
      } catch (error) {
        deps.alFallar?.(error);
      }
      return true;
    },
  );
}

const CANCELADA_SIN_AVISAR = {
  estado: 'cancelada',
  desalineada: true,
  proveedorSuscripcionId: { not: null },
} as const;

/**
 * Antes de soltar la cuenta de Mercado Pago: lleva allá, de a una y sin tope, todas las
 * cancelaciones que Corexa ya decidió y Mercado Pago todavía no recibió (sin la cuenta conectada no
 * habría cómo hacerlo después). Devuelve cuántas siguen sin llegar.
 */
export async function sincronizarCancelacionesPendientes(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
): Promise<number> {
  const contexto = contextoDeSistema(gimnasioId);
  const pendientes = await enContexto(deps.prisma, contexto, (tx) =>
    tx.suscripcionCobro.findMany({
      where: CANCELADA_SIN_AVISAR,
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
  await enSerie(pendientes, async ({ id }) => {
    try {
      await sincronizarSuscripcion(deps, gimnasioId, id);
    } catch (error) {
      deps.alFallar?.(error);
    }
    return true;
  });
  return enContexto(deps.prisma, contexto, (tx) =>
    tx.suscripcionCobro.count({ where: CANCELADA_SIN_AVISAR }),
  );
}

/**
 * Lo que la tarea programada revisa de cada gimnasio: primero trae lo que Mercado Pago dice de las
 * inscripciones sin terminar (el socio pudo autorizarlas sin que llegara el aviso) y después lleva
 * a Mercado Pago lo desalineado (antes, si hay canales, reintenta los avisos al socio que no
 * salieron). Devuelve cuántas filas se revisaron y cuántas quedaron alineadas.
 */
export async function revisarSuscripciones(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
): Promise<{ pendientes: number; alineadas: number }> {
  const pendientes = await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.suscripcionCobro.findMany({
      where: { estado: 'pendiente', proveedorSuscripcionId: { not: null } },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
  const sinConfirmar = new Set<string>();
  await enSerie(pendientes, async ({ id }) => {
    try {
      await refrescarDesdeProveedor(deps, gimnasioId, id);
    } catch (error) {
      // Mercado Pago caído o una fila con problemas: se anota y la tarea sigue con las demás.
      sinConfirmar.add(id);
      deps.alFallar?.(error);
    }
    return true;
  });
  try {
    await expirarInscripcionesAbandonadas(deps, gimnasioId, sinConfirmar);
  } catch (error) {
    // Aunque falle, lo desalineado del gimnasio igual se sincroniza.
    deps.alFallar?.(error);
  }
  // Los correos pendientes (subidas de monto, reinscripciones) salen antes de sincronizar: un monto
  // más alto solo rige una vez que el socio fue avisado.
  if (deps.canales !== undefined) {
    try {
      await enviarAvisos(
        { ...deps, canales: deps.canales, config: deps.config, ahora: deps.ahora },
        gimnasioId,
      );
    } catch (error) {
      deps.alFallar?.(error);
    }
  }
  return {
    pendientes: pendientes.length,
    alineadas: await sincronizarPendientes(deps, gimnasioId),
  };
}
