import {
  calcularNuevoVencimiento,
  dateAFecha,
  diaDe,
  ESTADOS_COBRO_CONSULTABLES,
  hoyEnChile,
  MOTIVOS_COBRO as MOTIVOS,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx, type ContextoBD } from '../../lib/db/index.js';
import { buscarCuentaPorCodigoAviso } from '../../lib/db/sin-contexto.js';
import { ErrorApp } from '../../lib/errores.js';
import { enSerie } from '../../lib/serie.js';
import { confirmarCargo, revisarPagoDeCargo } from '../cobro-automatico/cargos.js';
import { registrarPago } from '../pagos/servicio.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { MS_ESPERA_SIN_PAGO } from './cobros.js';
import { tokenVigente } from './cuenta.js';
import { ErrorProveedorPagos, type PagoProveedor, type ProveedorPagos } from './proveedor.js';

/**
 * Confirmar un cobro en línea y aplicarlo. Al aviso, a la vuelta del socio y a la tarea programada
 * no se les cree nada: el pago se consulta a Mercado Pago con el token del gimnasio y se aplica
 * con `registrarPago`, la misma función que usa recepción. No hay otra forma de mover un
 * vencimiento.
 *
 * Mercado Pago se consulta siempre fuera de toda transacción. Después, en una sola, se bloquea el
 * cobro, se vuelve a mirar su estado y se aplica: de dos confirmaciones simultáneas, la segunda
 * ya lo ve aplicado.
 *
 * No se exige la función del plan ni el cobro encendido: la plata ya llegó.
 */

export type ResultadoConfirmacion =
  'aplicado' | 'por_revisar' | 'rechazado' | 'vencido' | 'sin_cambios';

export interface DependenciasConfirmacion {
  prisma: ClienteBD;
  proveedor: ProveedorPagos;
  config: Pick<Config, 'MP_CLAVE_CIFRADO'>;
  ahora: Date;
}

// Los motivos (`MOTIVOS_COBRO`) son textos fijos: esa columna no se redacta al eliminar los
// datos de un socio, así que nunca lleva nada del proveedor ni datos personales.

/** La tarea programada revisa los cobros creados hasta hace este tiempo. */
const MS_REVISION_PENDIENTES = 48 * 60 * 60_000;

/**
 * Los estados en que todavía se le pregunta a Mercado Pago. `rechazado` y `vencido` no son
 * definitivos ante un pago aprobado: en la misma preferencia el socio puede fallar con una tarjeta
 * y pagar con otra, y esa plata no se puede quedar sin aplicar ni sin avisar.
 */
const CONSULTABLES = new Set<string>(ESTADOS_COBRO_CONSULTABLES);

/** La forma de un número de pago del proveedor, venga de un aviso o de la vuelta del socio. */
export const ID_DE_PAGO = /^[A-Za-z0-9_-]{1,40}$/;
const CODIGO_DE_AVISO = /^[A-Za-z0-9_-]{22}$/;
const ID_DE_COBRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Credencial {
  token: string;
  vendedorId: string;
}

/** `null` si no hay servicio configurado o el gimnasio no tiene una cuenta conectada. */
export async function credencialDe(
  deps: DependenciasConfirmacion,
  contexto: ContextoBD,
): Promise<Credencial | null> {
  const clave = deps.config.MP_CLAVE_CIFRADO;
  if (clave === undefined) return null;
  return tokenVigente(deps.prisma, contexto, deps.proveedor, clave, { incluirApagada: true });
}

/** De los pagos de un cobro, el que manda: uno aprobado; si no, uno en curso; si no, el resto. */
export function elegirPago(pagos: PagoProveedor[], referencia: string): PagoProveedor | null {
  const propios = pagos.filter((pago) => pago.referencia === referencia);
  const de = (estado: PagoProveedor['estado']) => propios.find((pago) => pago.estado === estado);
  return de('aprobado') ?? de('pendiente') ?? de('otro') ?? propios[0] ?? null;
}

/** El pago de un número que pudo escribir cualquiera; `null` si el proveedor no lo acepta. */
export async function consultarPista(
  proveedor: ProveedorPagos,
  credencial: Credencial,
  pistaId: string,
): Promise<PagoProveedor | null> {
  try {
    return await proveedor.consultarPago(credencial.token, pistaId);
  } catch (error) {
    // Un rechazo definitivo es un número que no sirve. Si no respondió, se intenta después.
    if (!(error instanceof ErrorProveedorPagos) || error.transitorio) throw error;
    return null;
  }
}

/**
 * El pago de un cobro cuando la vuelta del socio trae un número de pago (la búsqueda puede
 * atrasarse). El número sale de una dirección que cualquiera puede escribir: solo cuenta si ese
 * pago es de este cobro y de esta cuenta; si no, es como si no viniera. Uno aprobado basta; con
 * cualquier otro se buscan además los del cobro, y manda el aprobado.
 */
export async function pagoConPista(
  proveedor: ProveedorPagos,
  credencial: Credencial,
  referencia: string,
  pistaId: string,
): Promise<PagoProveedor | null> {
  const pista = await consultarPista(proveedor, credencial, pistaId);
  const propia =
    pista?.referencia === referencia && pista.vendedorId === credencial.vendedorId ? pista : null;
  if (propia?.estado === 'aprobado') return propia;
  const encontrados = await proveedor.buscarPorReferencia(credencial.token, referencia);
  return elegirPago(propia === null ? encontrados : [...encontrados, propia], referencia);
}

export type Cobro = NonNullable<Awaited<ReturnType<ClienteTx['cobroEnLinea']['findUnique']>>>;

export async function porRevisar(
  tx: ClienteTx,
  cobroId: string,
  motivo: string,
  proveedorPagoId?: string,
): Promise<'por_revisar'> {
  await tx.cobroEnLinea.update({
    where: { id: cobroId },
    data: {
      estado: 'por_revisar',
      motivo,
      ...(proveedorPagoId === undefined ? {} : { proveedorPagoId }),
    },
  });
  return 'por_revisar';
}

/**
 * Un cobro que ya se aplicó: solo interesa si su pago se devolvió, o si llegó otro pago aprobado
 * del mismo cobro (el socio pagó dos veces). En los dos casos el pago de Corexa no se anula solo.
 */
async function revisarAplicado(
  tx: ClienteTx,
  cobro: Cobro,
  pago: PagoProveedor,
  vendedorId: string,
): Promise<ResultadoConfirmacion> {
  const motivo = motivoSobreAplicado(cobro.proveedorPagoId, pago, cobro.id, vendedorId);
  return motivo === null ? 'sin_cambios' : porRevisar(tx, cobro.id, motivo);
}

/** Por qué un cobro ya aplicado hay que revisarlo con este pago; `null` si no hay por qué. */
export function motivoSobreAplicado(
  proveedorPagoId: string | null,
  pago: PagoProveedor,
  referencia: string,
  vendedorId: string,
): string | null {
  if (pago.id === proveedorPagoId) {
    if (pago.estado === 'devuelto') return MOTIVOS.devuelto;
    if (pago.estado === 'contracargo') return MOTIVOS.contracargo;
    return null;
  }
  const otroAprobado =
    pago.estado === 'aprobado' && pago.referencia === referencia && pago.vendedorId === vendedorId;
  // El primer pago ya movió el vencimiento. El cobro conserva el id de ese pago.
  return otroAprobado ? MOTIVOS.repetido : null;
}

/** Lo que no coincide entre un pago aprobado y el cobro; `null` si coincide. */
export function motivoDeDiferencia(
  cobro: { monto: number },
  pago: PagoProveedor,
  vendedorId: string,
): string | null {
  if (pago.vendedorId !== vendedorId) return MOTIVOS.cuenta;
  if (pago.moneda !== 'CLP') return MOTIVOS.moneda;
  if (pago.monto !== cobro.monto) return MOTIVOS.monto;
  return null;
}

/** Aplica un pago aprobado y que coincide con el cobro, si la membresía sigue como al abrirlo. */
export async function aplicar(
  tx: ClienteTx,
  cobro: Cobro,
  pago: PagoProveedor,
  ahora: Date,
): Promise<ResultadoConfirmacion> {
  // El mismo bloqueo que toma `registrarPago`, antes de comparar: un pago de recepción que esté
  // en curso termina primero y aquí ya se ve.
  const [membresia] = await tx.$queryRaw<
    {
      socioId: string;
      planId: string;
      vencimiento: Date;
      diaPago: number | null;
      estado: string;
    }[]
  >`
    SELECT socio_id::text AS "socioId", plan_id::text AS "planId", vencimiento,
           dia_pago::int AS "diaPago", estado::text AS "estado"
    FROM membresias
    WHERE id = ${cobro.membresiaId}::uuid
    FOR UPDATE`;
  const base = dateAFecha(cobro.vencimientoBase);
  if (
    membresia === undefined ||
    membresia.estado !== 'activa' ||
    membresia.planId !== cobro.planId ||
    dateAFecha(membresia.vencimiento) !== base
  ) {
    return porRevisar(tx, cobro.id, MOTIVOS.cambio, pago.id);
  }

  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: cobro.planId },
    select: { duracionDias: true, duracionMeses: true },
  });
  const fechaPago = hoyEnChile(ahora);
  let registrado;
  try {
    registrado = await registrarPago(tx, {
      socioId: membresia.socioId,
      usuarioId: null,
      gimnasioId: cobro.gimnasioId,
      datos: {
        monto: cobro.monto,
        medio: 'link',
        fechaPago,
        referencia: `MP ${pago.id}`,
        periodos: cobro.periodos,
        vencimientoEsperado: calcularNuevoVencimiento({
          vencimiento: base,
          fechaPago,
          plan,
          diaPago: membresia.diaPago ?? diaDe(base),
          periodos: cobro.periodos,
        }),
        planEsperadoId: cobro.planId,
        claveEnvio: cobro.id,
        // El socio pudo pagar hoy otra mensualidad: aquí no hay a quién preguntarle.
        confirmarPagoRepetido: true,
      },
    });
  } catch (error) {
    // `registrarPago` rechaza antes de escribir nada, así que la transacción sigue sirviendo. Sea
    // un conflicto o una validación (el plan pudo pasar de meses a días), la plata ya llegó: queda
    // por revisar con su mensaje, que es fijo y sin datos personales.
    if (!(error instanceof ErrorApp)) throw error;
    const motivo = error.detalles?.[0]?.mensaje ?? error.message;
    return porRevisar(tx, cobro.id, motivo.slice(0, 200), pago.id);
  }
  await tx.cobroEnLinea.update({
    where: { id: cobro.id },
    data: {
      estado: 'aplicado',
      motivo: null,
      pagoId: registrado.pago.id,
      proveedorPagoId: pago.id,
    },
  });
  return 'aplicado';
}

/**
 * Con lo que respondió el proveedor, decide qué pasa con el cobro. Corre en una transacción con
 * el contexto del gimnasio: un cobro de otro gimnasio no existe aquí. `pago` es `null` si la
 * búsqueda por referencia no encontró ninguno.
 */
async function resolver(
  tx: ClienteTx,
  p: { cobroId: string; pago: PagoProveedor | null; vendedorId: string; ahora: Date },
): Promise<ResultadoConfirmacion> {
  await tx.$queryRaw`SELECT 1 FROM cobros_en_linea WHERE id = ${p.cobroId}::uuid FOR UPDATE`;
  const cobro = await tx.cobroEnLinea.findUnique({ where: { id: p.cobroId } });
  if (cobro === null || !CONSULTABLES.has(cobro.estado)) return 'sin_cambios';
  const { pago } = p;
  if (cobro.estado === 'aplicado') {
    return pago === null ? 'sin_cambios' : revisarAplicado(tx, cobro, pago, p.vendedorId);
  }

  return pago?.estado === 'aprobado'
    ? resolverAprobado(tx, cobro, pago, p)
    : resolverSinAprobar(tx, cobro, pago, p.ahora);
}

async function resolverAprobado(
  tx: ClienteTx,
  cobro: Parameters<typeof aplicar>[1],
  pago: PagoProveedor,
  p: { vendedorId: string; ahora: Date },
): Promise<ResultadoConfirmacion> {
  // Un pago de otro cobro no dice nada de este.
  if (pago.referencia !== cobro.id) return 'sin_cambios';
  // Si ese pago ya está anotado en otro cobro, no se aplica de nuevo.
  const usado = await tx.cobroEnLinea.findFirst({
    where: { proveedorPagoId: pago.id, id: { not: cobro.id } },
    select: { id: true },
  });
  if (usado !== null) return 'sin_cambios';
  const motivo = motivoDeDiferencia(cobro, pago, p.vendedorId);
  return motivo === null
    ? aplicar(tx, cobro, pago, p.ahora)
    : porRevisar(tx, cobro.id, motivo, pago.id);
}

/** Sin un pago aprobado solo cambia un cobro recién creado: queda rechazado o vencido. */
async function resolverSinAprobar(
  tx: ClienteTx,
  cobro: { id: string; estado: string; expiraEn: Date },
  pago: PagoProveedor | null,
  ahora: Date,
): Promise<ResultadoConfirmacion> {
  const estado = estadoSinAprobar(cobro, pago, cobro.id, ahora);
  if (estado === null) return 'sin_cambios';
  await tx.cobroEnLinea.update({ where: { id: cobro.id }, data: { estado } });
  return estado;
}

/** A qué pasa un cobro sin pago aprobado; `null` si queda como está. */
export function estadoSinAprobar(
  cobro: { estado: string; expiraEn: Date },
  pago: PagoProveedor | null,
  referencia: string,
  ahora: Date,
): 'rechazado' | 'vencido' | null {
  if (cobro.estado !== 'creado') return null;
  if (pago?.estado === 'rechazado') return pago.referencia === referencia ? 'rechazado' : null;
  // Un pago en curso todavía puede aprobarse.
  if (pago?.estado === 'pendiente' || pago?.estado === 'otro') return null;
  return ahora.getTime() > cobro.expiraEn.getTime() + MS_ESPERA_SIN_PAGO ? 'vencido' : null;
}

/**
 * Consulta el pago de un cobro y deja el cobro como corresponda: busca los pagos del cobro, o
 * revisa el ya aplicado. `pagoProveedorId` es el número que trae la vuelta del socio (ver
 * `pagoConPista`). Sin cuenta conectada no cambia nada. Si el proveedor falla, lanza
 * `ErrorProveedorPagos` y el cobro queda como estaba.
 */
export async function confirmarCobro(
  deps: DependenciasConfirmacion,
  p: { gimnasioId: string; cobroId: string; pagoProveedorId?: string },
): Promise<ResultadoConfirmacion> {
  // Un id en mayúsculas encuentra la misma fila, pero no la referencia de sus pagos.
  const cobroId = p.cobroId.toLowerCase();
  const contexto = contextoDeSistema(p.gimnasioId);
  const antes = await enContexto(deps.prisma, contexto, (tx) =>
    tx.cobroEnLinea.findUnique({
      where: { id: cobroId },
      select: { estado: true, proveedorPagoId: true },
    }),
  );
  if (antes === null || !CONSULTABLES.has(antes.estado)) return 'sin_cambios';
  const credencial = await credencialDe(deps, contexto);
  if (credencial === null) return 'sin_cambios';

  let pago: PagoProveedor | null;
  if (antes.estado === 'aplicado' && antes.proveedorPagoId !== null) {
    pago = await deps.proveedor.consultarPago(credencial.token, antes.proveedorPagoId);
    // Un id que el proveedor no conoce no prueba nada.
    if (pago === null) return 'sin_cambios';
  } else if (p.pagoProveedorId !== undefined) {
    pago = await pagoConPista(deps.proveedor, credencial, cobroId, p.pagoProveedorId);
  } else {
    pago = elegirPago(await deps.proveedor.buscarPorReferencia(credencial.token, cobroId), cobroId);
  }

  return enContexto(deps.prisma, contexto, (tx) =>
    resolver(tx, {
      cobroId,
      pago,
      vendedorId: credencial.vendedorId,
      ahora: deps.ahora,
    }),
  );
}

/**
 * Un aviso de Mercado Pago: el código de la URL dice de qué gimnasio es la cuenta, y la
 * referencia del pago consultado dice qué cobro es. El cobro tiene que ser de ese gimnasio.
 *
 * Con `cargo` el id es el de un cargo de una suscripción (cobro automático): se consulta como
 * cargo, que dice de qué suscripción viene, y lo aplica `confirmarCargo`.
 */
export async function confirmarPorAviso(
  deps: DependenciasConfirmacion,
  p: { codigoAviso: string; pagoProveedorId: string; cargo?: boolean },
): Promise<void> {
  if (!CODIGO_DE_AVISO.test(p.codigoAviso)) return;
  const cuenta = await buscarCuentaPorCodigoAviso(deps.prisma, p.codigoAviso);
  if (cuenta === null) return;
  const contexto = contextoDeSistema(cuenta.gimnasioId);
  const credencial = await credencialDe(deps, contexto);
  if (credencial === null) return;
  const pago =
    p.cargo === true
      ? await deps.proveedor.consultarCargo(credencial.token, p.pagoProveedorId)
      : await deps.proveedor.consultarPago(credencial.token, p.pagoProveedorId);
  if (pago !== null && pago.suscripcionId !== null) {
    await confirmarCargo(deps, {
      gimnasioId: cuenta.gimnasioId,
      pago,
      vendedorId: credencial.vendedorId,
    });
    return;
  }
  const cobroId = pago?.referencia;
  if (cobroId === null || cobroId === undefined || !ID_DE_COBRO.test(cobroId)) {
    // Un pago que no es de un cobro de Corexa puede ser el de un cargo automático ya aplicado, que
    // se devolvió o se desconoció: esos avisos llegan por el tema `payment`, sin el cargo.
    if (pago !== null && p.cargo !== true) {
      await revisarPagoDeCargo(deps, {
        gimnasioId: cuenta.gimnasioId,
        pago,
        vendedorId: credencial.vendedorId,
      });
    }
    return;
  }
  await enContexto(deps.prisma, contexto, (tx) =>
    resolver(tx, { cobroId, pago, vendedorId: credencial.vendedorId, ahora: deps.ahora }),
  );
}

/**
 * El recorrido de las tareas que revisan cobros: de a uno. Lo que falle se informa en `alFallar`;
 * si el proveedor no responde, el resto queda para la próxima vez. Devuelve cuántos revisó.
 */
export async function revisarCadaCobro<T>(
  cobros: T[],
  revisar: (cobro: T) => Promise<unknown>,
  alFallar: (error: unknown, cobro: T) => void,
): Promise<number> {
  let revisados = 0;
  await enSerie(cobros, async (cobro) => {
    try {
      await revisar(cobro);
      revisados += 1;
      return true;
    } catch (error) {
      alFallar(error, cobro);
      return !(error instanceof ErrorProveedorPagos && error.transitorio);
    }
  });
  return revisados;
}

/**
 * Revisa los cobros `creado` y `rechazado` de las últimas 48 horas de un gimnasio, por si un aviso
 * no llegó: después de una tarjeta rechazada el socio puede pagar con otra. Devuelve cuántos revisó. Lo que falle se informa en `alFallar`; si el proveedor no responde,
 * el resto queda para la próxima vez.
 */
export async function revisarCobrosPendientes(
  deps: DependenciasConfirmacion,
  gimnasioId: string,
  alFallar?: (error: unknown, cobroId: string) => void,
): Promise<number> {
  const desde = new Date(deps.ahora.getTime() - MS_REVISION_PENDIENTES);
  const cobros = await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.cobroEnLinea.findMany({
      where: { estado: { in: ['creado', 'rechazado'] }, creadoEn: { gte: desde } },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
  return revisarCadaCobro(
    cobros,
    ({ id }) => confirmarCobro(deps, { gimnasioId, cobroId: id }),
    (error, { id }) => {
      alFallar?.(error, id);
    },
  );
}
