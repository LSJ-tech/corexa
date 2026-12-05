import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  VENCIMIENTO_SOLICITUD_MINUTOS,
  type CrearSolicitud,
  type EstadoSolicitud,
  type Solicitud,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { esViolacionDeUnicidad } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { bloqueaIngreso } from '../asistencia/servicio.js';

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

/** Comprueba que lo pedido existe en el gimnasio y tiene sentido pedirlo. */
async function validarObjetivo(tx: ClienteTx, datos: CrearSolicitud, gimnasioId: string) {
  if (datos.tipo === 'anular_pago') {
    const pago = await tx.pago.findUnique({
      where: { id: datos.pagoId },
      select: { id: true, anulado: true, membresia: { select: { socioId: true } } },
    });
    if (pago === null) throw noEncontrado('No encontramos ese pago.');
    if (pago.anulado) throw conflicto('Este pago ya está anulado');
    return { entidadId: pago.id, socioId: pago.membresia.socioId } satisfies Objetivo;
  }
  const socio = await tx.socio.findUnique({
    where: { id: datos.socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  if (!(await bloqueaIngreso(tx, gimnasioId))) {
    throw conflicto('No hace falta autorización: este gimnasio no bloquea ingresos.');
  }
  return { entidadId: socio.id, socioId: socio.id } satisfies Objetivo;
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
