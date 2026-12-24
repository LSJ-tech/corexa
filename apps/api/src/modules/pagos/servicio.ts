import {
  ACCIONES_AUDITORIA,
  calcularNuevoVencimiento,
  dateAFecha,
  fechaADate,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  periodosAdeudados,
  validarFechaPago,
  type DatosRegistrarPago,
  type HistorialPagos,
  type Pago,
  diaDe,
  diaPagoPara,
  sumarMesesConDia,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, errorDeValidacion, noEncontrado, pagoRepetido } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { alinearMembresia } from '../cobro-automatico/alinear.js';
import { clavePagoRecibido } from '../recordatorios/generar.js';

/**
 * Pagos y anulaciones (políticas del Sprint 2, secciones 3 y 4). Cada operación corre
 * dentro de una sola transacción con contexto y parte bloqueando la membresía
 * (FOR UPDATE): dos operaciones simultáneas sobre la misma membresía se ejecutan una
 * después de la otra, y la segunda ve lo que dejó la primera.
 */

const incluirRegistrador = { registradoPor: { select: { id: true, nombre: true } } } as const;

type FilaPago = NonNullable<Awaited<ReturnType<typeof buscarPago>>>;

function buscarPago(tx: ClienteTx, id: string) {
  return tx.pago.findUnique({ where: { id }, include: incluirRegistrador });
}

function aPago(fila: FilaPago): Pago {
  return {
    id: fila.id,
    monto: fila.monto,
    medio: fila.medio,
    fechaPago: dateAFecha(fila.fechaPago),
    referencia: fila.referencia,
    vencimientoAnterior: dateAFecha(fila.vencimientoAnterior),
    vencimientoNuevo: dateAFecha(fila.vencimientoNuevo),
    anulado: fila.anulado,
    motivoAnulacion: fila.motivoAnulacion,
    anuladoEn: fila.anuladoEn?.toISOString() ?? null,
    registradoPor: fila.registradoPor,
    creadoEn: fila.creadoEn.toISOString(),
  };
}

/** El último pago válido de la membresía: el de mayor id (uuidv7) que no esté anulado. */
function ultimoPagoValido(tx: ClienteTx, membresiaId: string) {
  return tx.pago.findFirst({
    where: { membresiaId, anulado: false },
    orderBy: { id: 'desc' },
    select: { id: true, fechaPago: true },
  });
}

const MENSAJE_CONGELADA = 'La membresía está congelada. Reactívala antes de continuar.';

interface MembresiaBloqueada {
  estado: string;
  id: string;
  socioId: string;
  planId: string;
  vencimiento: Date;
  diaPago: number | null;
}

const MENSAJE_OTRA_FECHA =
  'El nuevo vencimiento no es el que muestra tu pantalla. Recarga la página y revisa antes de cobrar.';

const MENSAJE_OTRO_PLAN = 'El plan del socio cambió. Revisa los datos antes de cobrar.';

export const MENSAJE_CLAVE_USADA =
  'Este envío ya se había usado con otros datos. Revisa el historial de pagos.';

/**
 * El pago que ya se registró con esta clave, o null. Va después del bloqueo de la
 * membresía: de dos envíos simultáneos, el segundo ya ve al primero.
 */
async function pagoYaEnviado(
  tx: ClienteTx,
  p: { socioId: string; datos: DatosRegistrarPago },
): Promise<Pago | null> {
  const { claveEnvio, monto, medio, fechaPago, referencia } = p.datos;
  if (claveEnvio === undefined) return null;
  const fila = await tx.pago.findFirst({
    where: { claveEnvio },
    include: { ...incluirRegistrador, membresia: { select: { socioId: true } } },
  });
  if (fila === null) return null;
  const pago = aPago(fila);
  const mismo =
    fila.membresia.socioId === p.socioId &&
    pago.monto === monto &&
    pago.medio === medio &&
    pago.fechaPago === fechaPago &&
    pago.referencia === referencia;
  if (!mismo) throw conflicto(MENSAJE_CLAVE_USADA);
  if (pago.anulado) throw conflicto('Ese pago ya se registró y después se anuló.');
  return pago;
}

/**
 * El precio especial que tenía el socio si está moroso (lo pierde al pagar), o null si no
 * hay nada que quitar. El estado sale de la misma vista que ve el panel.
 */
async function quitarPrecioEspecialDeMoroso(
  tx: ClienteTx,
  membresia: { id: string; socioId: string },
): Promise<number | null> {
  const [estado] = await tx.$queryRaw<{ estado: string | null }[]>`
    SELECT estado_cobranza AS "estado" FROM v_estado_socios
    WHERE socio_id = ${membresia.socioId}::uuid`;
  if (estado?.estado !== 'moroso') return null;
  const actual = await tx.membresia.findUniqueOrThrow({
    where: { id: membresia.id },
    select: { precioEspecial: true },
  });
  return actual.precioEspecial;
}

/** Cada pago cubre desde el vencimiento anterior: se pueden pagar los meses atrasados, no más. */
function exigirPeriodos(
  periodos: number,
  membresia: Omit<Parameters<typeof periodosAdeudados>[0], 'hoy'>,
): void {
  const maximo = membresia.plan.duracionMeses
    ? Math.max(1, periodosAdeudados({ ...membresia, hoy: hoyEnChile() }))
    : 1;
  if (periodos <= maximo) return;
  const mensaje =
    maximo === 1
      ? 'Este socio solo puede pagar un periodo.'
      : `Este socio debe ${maximo} meses: no se pueden pagar más.`;
  throw errorDeValidacion([{ campo: 'periodos', mensaje }]);
}

/** Con otro plan cambian el precio y cuánto suma el pago: no se cobra con lo que ya no es. */
function exigirMismoPlan(esperado: string | undefined, actual: string): void {
  if (esperado !== undefined && esperado !== actual) throw conflicto(MENSAJE_OTRO_PLAN);
}

/** La membresía vigente del socio, bloqueada hasta el final de la transacción. */
async function bloquearMembresiaParaPagar(
  tx: ClienteTx,
  socioId: string,
): Promise<MembresiaBloqueada> {
  const [membresia] = await tx.$queryRaw<MembresiaBloqueada[]>`
    SELECT id::text AS "id", socio_id::text AS "socioId", plan_id::text AS "planId", vencimiento,
           dia_pago AS "diaPago", estado::text AS "estado"
    FROM membresias
    WHERE socio_id = ${socioId}::uuid AND estado <> 'terminada'
    FOR UPDATE`;
  if (membresia === undefined) {
    const socio = await tx.socio.findUnique({
      where: { id: socioId, eliminadoEn: null },
      select: { id: true },
    });
    if (socio === null) throw noEncontrado('No encontramos ese socio.');
    throw conflicto('Este socio no tiene un plan vigente al que sumar el pago');
  }
  if (membresia.estado === 'congelada') throw conflicto(MENSAJE_CONGELADA);
  return membresia;
}

/**
 * Registra un pago y extiende la membresía. `usuarioId` es null solo para un pago en línea
 * (medio `link`) que confirma Mercado Pago, sin persona que lo registre: con cualquier otro
 * medio es un error de programación, y la base lo rechaza igual.
 */
export async function registrarPago(
  tx: ClienteTx,
  p: { socioId: string; usuarioId: string | null; gimnasioId: string; datos: DatosRegistrarPago },
): Promise<{ pago: Pago; avisoId: string | null }> {
  if (p.usuarioId === null && p.datos.medio !== 'link') {
    throw new TypeError(
      'Un pago sin usuario que lo registre solo puede ser en línea (medio link).',
    );
  }
  // Primero el bloqueo: todo lo que se lea después ya incluye los pagos anteriores.
  const membresia = await bloquearMembresiaParaPagar(tx, p.socioId);

  // Un reenvío del mismo formulario no registra otro pago ni vuelve a avisar.
  const enviado = await pagoYaEnviado(tx, p);
  if (enviado !== null) return { pago: enviado, avisoId: null };

  exigirMismoPlan(p.datos.planEsperadoId, membresia.planId);

  const ultimo = await ultimoPagoValido(tx, membresia.id);
  const { fechaPago, monto, medio, referencia, confirmarPagoRepetido, claveEnvio } = p.datos;
  const mensaje = validarFechaPago({
    fechaPago,
    hoy: hoyEnChile(),
    ultimoPago: ultimo === null ? null : dateAFecha(ultimo.fechaPago),
  });
  if (mensaje !== null) throw errorDeValidacion([{ campo: 'fechaPago', mensaje }]);

  // Aviso de posible doble registro: cuenta cualquier membresía del socio. Va después del
  // bloqueo, así que de dos envíos iguales y simultáneos el segundo ya ve al primero.
  const repetido = await tx.pago.findFirst({
    where: {
      membresia: { socioId: membresia.socioId },
      fechaPago: fechaADate(fechaPago),
      anulado: false,
    },
    orderBy: { id: 'desc' },
    select: { monto: true },
  });
  if (repetido !== null && !confirmarPagoRepetido) {
    throw pagoRepetido(
      `Ya hay un pago de ${formatearPesos(repetido.monto)} con fecha ${formatearFecha(fechaPago)}. ` +
        'Si es otro pago distinto, confirma para registrarlo.',
    );
  }

  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: membresia.planId },
    select: { duracionDias: true, duracionMeses: true },
  });
  const anterior = dateAFecha(membresia.vencimiento);
  const diaPago = membresia.diaPago ?? diaDe(anterior);
  const { periodos } = p.datos;
  exigirPeriodos(periodos, { vencimiento: anterior, plan, diaPago });
  const nuevo = calcularNuevoVencimiento({
    vencimiento: anterior,
    fechaPago,
    plan,
    diaPago,
    periodos,
  });
  // No se cobra con una fecha distinta de la que vio quien registra.
  const { vencimientoEsperado } = p.datos;
  const exigeFecha = plan.duracionMeses !== null;
  if ((exigeFecha || vencimientoEsperado !== undefined) && vencimientoEsperado !== nuevo) {
    throw conflicto(MENSAJE_OTRA_FECHA);
  }

  const pago = await tx.pago.create({
    data: {
      gimnasioId: p.gimnasioId,
      membresiaId: membresia.id,
      monto,
      medio,
      referencia,
      fechaPago: fechaADate(fechaPago),
      registradoPorId: p.usuarioId,
      vencimientoAnterior: membresia.vencimiento,
      vencimientoNuevo: fechaADate(nuevo),
      claveEnvio: claveEnvio ?? null,
    },
    include: incluirRegistrador,
  });
  // Un moroso que paga pierde su precio especial: el administrador lo vuelve a asignar a mano.
  const especialPerdido = await quitarPrecioEspecialDeMoroso(tx, membresia);
  await tx.membresia.update({
    where: { id: membresia.id },
    data: {
      vencimiento: fechaADate(nuevo),
      diaPago: diaPagoPara(plan, diaPago, nuevo),
      ...(especialPerdido === null ? {} : { precioEspecial: null, motivoPrecioEspecial: null }),
    },
  });
  // Sin su precio especial el moroso debe el precio del plan: la suscripción sigue ese monto. Un
  // pago normal no toca la suscripción (el cobro automático avisa su cargo por su lado).
  if (especialPerdido !== null) await alinearMembresia(tx, membresia.id, 'precio', new Date());
  // El aviso nace `pendiente` junto con el pago; se envía después de confirmar. Si no
  // alcanza a salir, lo toma la tarea programada.
  const aviso = await tx.recordatorio.create({
    data: {
      gimnasioId: p.gimnasioId,
      membresiaId: membresia.id,
      tipo: 'pago_recibido',
      numero: 1,
      fechaObjetivo: fechaADate(hoyEnChile()),
      cicloVencimiento: fechaADate(nuevo),
      claveIdempotencia: clavePagoRecibido(pago.id),
    },
    select: { id: true },
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR,
    entidad: 'pago',
    entidadId: pago.id,
    datos: {
      socioId: membresia.socioId,
      membresiaId: membresia.id,
      monto,
      medio,
      fechaPago,
      vencimiento: { antes: anterior, despues: nuevo },
      periodos,
      ...(especialPerdido === null
        ? {}
        : { precioEspecial: { antes: especialPerdido, despues: null } }),
      // Solo cuando de verdad había otro pago con esa fecha.
      ...(repetido === null ? {} : { confirmadoComoRepetido: true }),
    },
  });
  return { pago: aPago(pago), avisoId: aviso.id };
}

/** Anula el último pago válido de la membresía y le devuelve el vencimiento que tenía. */
export async function anularPago(
  tx: ClienteTx,
  p: {
    pagoId: string;
    usuarioId: string;
    gimnasioId: string;
    motivo: string;
    /** Si la anulación sale de una solicitud aprobada, quién la pidió. */
    solicitadoPorId?: string;
  },
): Promise<{ pago: Pago; socioId: string }> {
  // La membresía de un pago nunca cambia, así que se puede bloquear a partir de él.
  const [membresia] = await tx.$queryRaw<MembresiaBloqueada[]>`
    SELECT id::text AS "id", socio_id::text AS "socioId", plan_id::text AS "planId", vencimiento,
           dia_pago AS "diaPago", estado::text AS "estado"
    FROM membresias
    WHERE id = (SELECT membresia_id FROM pagos WHERE id = ${p.pagoId}::uuid)
    FOR UPDATE`;
  // El pago se lee después del bloqueo: si otra anulación ganó, aquí ya se ve anulado.
  const pago = membresia === undefined ? null : await buscarPago(tx, p.pagoId);
  if (membresia === undefined || pago === null) throw noEncontrado('No encontramos ese pago.');
  // La base no impide volver a escribir un pago anulado: lo impide este control.
  if (pago.anulado) throw conflicto('Este pago ya está anulado');
  if (membresia.estado === 'congelada') throw conflicto(MENSAJE_CONGELADA);

  const ultimo = await ultimoPagoValido(tx, membresia.id);
  if (ultimo !== null && ultimo.id !== pago.id) {
    const fecha = formatearFecha(dateAFecha(ultimo.fechaPago));
    throw conflicto(`Primero anula el pago del ${fecha}, que es posterior`);
  }
  const actual = dateAFecha(membresia.vencimiento);
  if (actual !== dateAFecha(pago.vencimientoNuevo)) {
    throw conflicto('El vencimiento cambió después de este pago; no se puede anular');
  }

  // Solo las cuatro columnas de anulación: el rol de la aplicación no puede tocar otras.
  const anulado = await tx.pago.update({
    where: { id: pago.id },
    data: {
      anulado: true,
      motivoAnulacion: p.motivo,
      anuladoPorId: p.usuarioId,
      anuladoEn: new Date(),
    },
    include: incluirRegistrador,
  });
  // En un plan por meses el día de pago no cambia; en uno por días vuelve con el vencimiento.
  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: membresia.planId },
    select: { duracionDias: true, duracionMeses: true },
  });
  const vuelve = dateAFecha(pago.vencimientoAnterior);
  // El día guardado solo vale si al vencimiento que vuelve le corresponde; si no (el plan
  // pasó de días a meses entre medio), manda el día de ese vencimiento.
  const guardado = membresia.diaPago ?? diaDe(vuelve);
  const dia = sumarMesesConDia(vuelve, 0, guardado) === vuelve ? guardado : diaDe(vuelve);
  const diaPago = diaPagoPara(plan, dia, vuelve);
  await tx.membresia.update({
    where: { id: membresia.id },
    data: { vencimiento: pago.vencimientoAnterior, diaPago },
  });
  // El vencimiento volvió atrás y Mercado Pago no mueve su fecha: hay que volver a inscribirse,
  // salvo que el vencimiento que vuelve sea justo el próximo cargo que Mercado Pago ya tiene.
  await alinearMembresia(tx, membresia.id, 'anulacion', new Date());
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.PAGO_ANULAR,
    entidad: 'pago',
    entidadId: pago.id,
    datos: {
      socioId: membresia.socioId,
      membresiaId: membresia.id,
      monto: pago.monto,
      motivo: p.motivo,
      anulado: { antes: false, despues: true },
      vencimiento: { antes: actual, despues: dateAFecha(pago.vencimientoAnterior) },
      ...(p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId }),
    },
  });
  return { pago: aPago(anulado), socioId: membresia.socioId };
}

/** Pagos de un socio, del más nuevo al más antiguo. */
export async function historialDeSocio(tx: ClienteTx, socioId: string): Promise<HistorialPagos> {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  const filas = await tx.pago.findMany({
    where: { membresia: { socioId } },
    include: incluirRegistrador,
    orderBy: { id: 'desc' },
  });
  return {
    pagos: filas.map(aPago),
    // El válido más nuevo es, por definición, el último de su membresía.
    idAnulable: filas.find((fila) => !fila.anulado)?.id ?? null,
  };
}
