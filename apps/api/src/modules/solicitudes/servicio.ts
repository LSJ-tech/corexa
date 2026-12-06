import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  type AccionAuditoria,
  PERMISO_DE_SOLICITUD,
  tienePermiso,
  VENCIMIENTO_SOLICITUD_MINUTOS,
  type CrearSolicitud,
  type EstadoSolicitud,
  type ResolverSolicitud,
  type Rol,
  type Solicitud,
} from '@corexa/shared';
import { esViolacionDeUnicidad, type ClienteTx } from '../../lib/db/index.js';
import { conflicto, ErrorApp, noEncontrado, prohibido } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { registrarIngresoDePanel } from '../asistencia/ingreso-panel.js';
import { bloqueaIngreso } from '../asistencia/servicio.js';
import { anularPago } from '../pagos/servicio.js';

/**
 * Solicitudes de aprobación (diseño 2026-12-05). El entrenador pide; quien tiene el permiso de la
 * acción aprueba o rechaza. El vencimiento no es un evento: una pendiente cuya hora ya pasó se
 * muestra como vencida y no cuenta. Las filas vencidas se marcan al pedir otra igual, porque el
 * índice que impide dos pendientes del mismo tipo y entidad solo mira el estado guardado.
 */

const MAXIMO_RESUELTAS = 50;

const incluirPersonas = {
  solicitante: { select: { id: true, nombre: true } },
  resueltaPor: { select: { id: true, nombre: true } },
} as const;

type FilaSolicitud = Awaited<ReturnType<typeof buscarFilas>>[number];

function buscarFilas(tx: ClienteTx, where: object, take?: number) {
  return tx.solicitudAprobacion.findMany({
    where,
    include: incluirPersonas,
    orderBy: { creadoEn: 'desc' },
    ...(take === undefined ? {} : { take }),
  });
}

export function estadoEfectivo(
  fila: { estado: string; expiraEn: Date },
  ahora: Date,
): EstadoSolicitud {
  if (fila.estado === 'pendiente' && fila.expiraEn.getTime() <= ahora.getTime()) return 'vencida';
  return fila.estado as EstadoSolicitud;
}

/** Une cada solicitud con el nombre del socio y, al anular un pago, con el pago de hoy. */
export async function armarSolicitudes(
  tx: ClienteTx,
  filas: FilaSolicitud[],
  ahora: Date,
): Promise<Solicitud[]> {
  const socioIds = [...new Set(filas.flatMap((f) => (f.socioId === null ? [] : [f.socioId])))];
  const pagoIds = filas.filter((f) => f.tipo === 'anular_pago').map((f) => f.entidadId);
  const [socios, pagos] = await Promise.all([
    socioIds.length === 0
      ? []
      : tx.socio.findMany({
          where: { id: { in: socioIds }, eliminadoEn: null },
          select: { id: true, nombre: true, apellido: true },
        }),
    pagoIds.length === 0
      ? []
      : tx.pago.findMany({
          where: { id: { in: pagoIds } },
          select: { id: true, monto: true, fechaPago: true, vencimientoAnterior: true },
        }),
  ]);
  const sociosPorId = new Map(socios.map((s) => [s.id, s]));
  const pagosPorId = new Map(pagos.map((p) => [p.id, p]));
  return filas.map((f) => {
    const estado = estadoEfectivo(f, ahora);
    const pago = f.tipo === 'anular_pago' ? pagosPorId.get(f.entidadId) : undefined;
    return {
      id: f.id,
      tipo: f.tipo as Solicitud['tipo'],
      estado,
      motivo: f.motivo,
      creadaEn: f.creadoEn.toISOString(),
      venceEn: f.expiraEn.toISOString(),
      solicitante: f.solicitante,
      resolvio: f.resueltaPor,
      resueltaEn:
        (f.resueltaEn ?? (estado === 'vencida' ? f.expiraEn : null))?.toISOString() ?? null,
      motivoRechazo: f.motivoRechazo,
      resultado: f.resultado,
      socio: (f.socioId === null ? undefined : sociosPorId.get(f.socioId)) ?? null,
      pago:
        pago === undefined
          ? null
          : {
              monto: pago.monto,
              fechaPago: dateAFecha(pago.fechaPago),
              vencimientoAnterior: dateAFecha(pago.vencimientoAnterior),
            },
    };
  });
}

interface Objetivo {
  entidadId: string;
  socioId: string;
}

/**
 * Toma el bloqueo del socio, el mismo de `eliminar_datos_socio` y del registro de ingresos: una
 * solicitud no puede confirmarse a medias de una eliminación (su motivo quedaría sin redactar).
 * Devuelve false si el socio ya no existe o sus datos ya se eliminaron.
 */
async function socioDisponible(tx: ClienteTx, socioId: string): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${socioId}, 0))`;
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  return socio !== null;
}

/** Comprueba que lo pedido existe en el gimnasio y tiene sentido pedirlo. */
async function validarObjetivo(tx: ClienteTx, datos: CrearSolicitud, gimnasioId: string) {
  // Transitorio (tarea 1 de la etapa 3): los tipos nuevos se habilitan en la tarea 5.
  if (datos.tipo !== 'anular_pago' && datos.tipo !== 'autorizar_ingreso') {
    throw conflicto('Este tipo de solicitud aún no está disponible.');
  }
  if (datos.tipo === 'anular_pago') {
    const pago = await tx.pago.findUnique({
      where: { id: datos.pagoId },
      select: { id: true, anulado: true, membresia: { select: { socioId: true } } },
    });
    if (pago === null || !(await socioDisponible(tx, pago.membresia.socioId))) {
      throw noEncontrado('No encontramos ese pago.');
    }
    if (pago.anulado) throw conflicto('Este pago ya está anulado');
    return { entidadId: pago.id, socioId: pago.membresia.socioId } satisfies Objetivo;
  }
  if (!(await socioDisponible(tx, datos.socioId))) throw noEncontrado('No encontramos ese socio.');
  if (!(await bloqueaIngreso(tx, gimnasioId))) {
    throw conflicto('No hace falta autorización: este gimnasio no bloquea ingresos.');
  }
  return { entidadId: datos.socioId, socioId: datos.socioId } satisfies Objetivo;
}

export async function crearSolicitud(
  tx: ClienteTx,
  p: { gimnasioId: string; usuarioId: string; datos: CrearSolicitud; ahora: Date },
): Promise<Solicitud> {
  const { gimnasioId, usuarioId, datos, ahora } = p;
  const objetivo = await validarObjetivo(tx, datos, gimnasioId);
  // Una pendiente vencida sigue "pendiente" en la tabla: se cierra antes para poder pedir otra.
  await tx.solicitudAprobacion.updateMany({
    where: {
      tipo: datos.tipo,
      entidadId: objetivo.entidadId,
      estado: 'pendiente',
      expiraEn: { lte: ahora },
    },
    data: { estado: 'vencida', resueltaEn: ahora },
  });
  const vence = new Date(ahora.getTime() + VENCIMIENTO_SOLICITUD_MINUTOS[datos.tipo] * 60_000);
  const creada = await tx.solicitudAprobacion
    .create({
      data: {
        gimnasioId,
        tipo: datos.tipo,
        entidadId: objetivo.entidadId,
        socioId: objetivo.socioId,
        motivo: datos.motivo,
        solicitanteId: usuarioId,
        creadoEn: ahora,
        expiraEn: vence,
      },
      include: incluirPersonas,
    })
    .catch((error: unknown) => {
      if (esViolacionDeUnicidad(error))
        throw conflicto('Ya hay una solicitud pendiente para esto.');
      throw error;
    });
  // El motivo es texto libre: no va a la auditoría (si el socio pide borrar sus datos, no queda ahí).
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: ACCIONES_AUDITORIA.SOLICITUD_CREAR,
    entidad: 'solicitud',
    entidadId: creada.id,
    datos: { tipo: datos.tipo, entidadId: objetivo.entidadId },
  });
  const [solicitud] = await armarSolicitudes(tx, [creada], ahora);
  if (solicitud === undefined) throw new Error('La solicitud recién creada no se pudo leer.');
  return solicitud;
}

export async function listarSolicitudes(
  tx: ClienteTx,
  p: {
    usuarioId: string;
    /** Quien resuelve ve las de todo el gimnasio; el resto, solo las suyas. */
    veTodas: boolean;
    estado: 'pendientes' | 'resueltas';
    ahora: Date;
  },
): Promise<Solicitud[]> {
  const suyas = p.veTodas ? {} : { solicitanteId: p.usuarioId };
  if (p.estado === 'pendientes') {
    const filas = await buscarFilas(tx, {
      ...suyas,
      estado: 'pendiente',
      expiraEn: { gt: p.ahora },
    });
    // Las que esperan más tiempo, primero.
    return armarSolicitudes(tx, filas.reverse(), p.ahora);
  }
  const filas = await buscarFilas(
    tx,
    {
      ...suyas,
      OR: [{ estado: { not: 'pendiente' } }, { expiraEn: { lte: p.ahora } }],
    },
    MAXIMO_RESUELTAS,
  );
  const hora = (f: FilaSolicitud) => (f.resueltaEn ?? f.expiraEn).getTime();
  return armarSolicitudes(
    tx,
    filas.sort((x, y) => hora(y) - hora(x)),
    p.ahora,
  );
}

export function contarPendientes(tx: ClienteTx, ahora: Date): Promise<number> {
  return tx.solicitudAprobacion.count({
    where: { estado: 'pendiente', expiraEn: { gt: ahora } },
  });
}

/** Lo que la acción pedida deja de poder hacerse: no es un fallo, la solicitud se cierra. */
function esMotivoParaCerrar(error: unknown): error is ErrorApp {
  return error instanceof ErrorApp && (error.estadoHttp === 404 || error.estadoHttp === 409);
}

type FilaConPersonas = NonNullable<Awaited<ReturnType<typeof leerFila>>>;

function leerFila(tx: ClienteTx, id: string) {
  return tx.solicitudAprobacion.findUnique({ where: { id }, include: incluirPersonas });
}

/** Ejecuta lo pedido con las mismas funciones que usan las rutas directas. */
async function ejecutar(
  tx: ClienteTx,
  fila: FilaConPersonas,
  p: { gimnasioId: string; usuarioId: string; ahora: Date },
): Promise<void> {
  if (fila.tipo === 'anular_pago') {
    await anularPago(tx, {
      pagoId: fila.entidadId,
      usuarioId: p.usuarioId,
      gimnasioId: p.gimnasioId,
      motivo: fila.motivo,
      solicitadoPorId: fila.solicitanteId,
    });
    return;
  }
  await registrarIngresoDePanel(tx, {
    gimnasioId: p.gimnasioId,
    socioId: fila.entidadId,
    usuarioId: p.usuarioId,
    confirmarInactivo: true,
    autorizacion: { motivo: fila.motivo },
    solicitadoPorId: fila.solicitanteId,
    ahora: p.ahora,
  });
}

/**
 * Aprueba o rechaza. La fila se bloquea primero: de dos aprobadores simultáneos, el segundo ve la
 * solicitud ya resuelta. Al aprobar, la acción corre dentro de un SAVEPOINT; si ya no corresponde
 * (otro pago posterior, el socio ya no existe) se deshace solo ella y la solicitud queda "no
 * aplicable", con la razón, para que el cambio de estado sí se confirme.
 */
export async function resolverSolicitud(
  tx: ClienteTx,
  p: {
    id: string;
    gimnasioId: string;
    usuarioId: string;
    rol: Rol;
    decision: ResolverSolicitud;
    ahora: Date;
  },
): Promise<Solicitud> {
  const bloqueada = await tx.$queryRaw<{ id: string }[]>`
    SELECT id::text AS "id" FROM solicitudes_aprobacion WHERE id = ${p.id}::uuid FOR UPDATE`;
  if (bloqueada.length === 0) throw noEncontrado('No encontramos esa solicitud.');
  const fila = await leerFila(tx, p.id);
  if (fila === null) throw noEncontrado('No encontramos esa solicitud.');

  if (fila.estado !== 'pendiente') {
    if (fila.estado === 'vencida') throw conflicto('Esta solicitud venció.');
    const quien = fila.resueltaPor === null ? '' : ` ${fila.resueltaPor.nombre}`;
    throw conflicto(`Ya la resolvió${quien}.`);
  }
  if (fila.expiraEn.getTime() <= p.ahora.getTime()) throw conflicto('Esta solicitud venció.');
  if (fila.solicitanteId === p.usuarioId) {
    throw prohibido('No puedes resolver tu propia solicitud.');
  }
  const tipo = fila.tipo as Solicitud['tipo'];
  if (!tienePermiso(p.rol, PERMISO_DE_SOLICITUD[tipo])) throw prohibido();

  const marca = { resueltaPorId: p.usuarioId, resueltaEn: p.ahora };
  const datosAuditoria = {
    tipo,
    entidadId: fila.entidadId,
    solicitadoPorId: fila.solicitanteId,
  };
  const auditar = (accion: AccionAuditoria, extra: object = {}) =>
    registrarAuditoria(tx, {
      gimnasioId: p.gimnasioId,
      usuarioId: p.usuarioId,
      accion,
      entidad: 'solicitud',
      entidadId: fila.id,
      datos: { ...datosAuditoria, ...extra },
    });

  if (p.decision.decision === 'rechazar') {
    await tx.solicitudAprobacion.update({
      where: { id: fila.id },
      data: { ...marca, estado: 'rechazada', motivoRechazo: p.decision.motivo },
    });
    // El motivo del rechazo es texto libre: se guarda en la solicitud, no en la auditoría.
    await auditar(ACCIONES_AUDITORIA.SOLICITUD_RECHAZAR);
  } else {
    await tx.$executeRaw`SAVEPOINT aprobar_solicitud`;
    try {
      await ejecutar(tx, fila, p);
      await tx.$executeRaw`RELEASE SAVEPOINT aprobar_solicitud`;
      await tx.solicitudAprobacion.update({
        where: { id: fila.id },
        data: { ...marca, estado: 'aprobada' },
      });
      await auditar(ACCIONES_AUDITORIA.SOLICITUD_APROBAR);
    } catch (error) {
      if (!esMotivoParaCerrar(error)) throw error;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT aprobar_solicitud`;
      await tx.solicitudAprobacion.update({
        where: { id: fila.id },
        data: { ...marca, estado: 'no_aplicable', resultado: error.message.slice(0, 300) },
      });
      await auditar(ACCIONES_AUDITORIA.SOLICITUD_NO_APLICABLE, { resultado: error.message });
    }
  }

  const resuelta = await leerFila(tx, fila.id);
  const [solicitud] = await armarSolicitudes(tx, resuelta === null ? [] : [resuelta], p.ahora);
  if (solicitud === undefined) throw new Error('No se pudo leer la solicitud resuelta.');
  return solicitud;
}
