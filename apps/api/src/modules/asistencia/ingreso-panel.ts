import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  MENSAJES_INGRESO,
  type MotivoNoHabilitado,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { ErrorApp, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { bloqueaIngreso, IngresoNoHabilitado, registrarIngreso } from './servicio.js';

const socioInactivo = () =>
  new ErrorApp(
    409,
    CODIGOS_ERROR.SOCIO_INACTIVO,
    'Este socio está inactivo. Confirma si quieres registrar su ingreso igual.',
  );

/** Quien registra a mano sabe quién es el socio, así que el motivo va explícito. */
const ingresoNoHabilitado = (motivo: MotivoNoHabilitado) =>
  new ErrorApp(
    409,
    CODIGOS_ERROR.INGRESO_NO_HABILITADO,
    motivo === 'con_deuda'
      ? MENSAJES_INGRESO.recepcionPorDeuda
      : MENSAJES_INGRESO.recepcionSinVigencia,
  );

export interface DatosIngresoDePanel {
  gimnasioId: string;
  socioId: string;
  usuarioId: string;
  /** Registrar aunque el socio esté inactivo. */
  confirmarInactivo: boolean;
  /** Quien lo pide ya comprobó que puede autorizar: aquí solo se registra el motivo. */
  autorizacion?: { motivo: string };
  /** Si el ingreso sale de una solicitud aprobada, quién la pidió. */
  solicitadoPorId?: string;
  ahora: Date;
}

/**
 * Registro de un ingreso desde el panel (recepción o una solicitud aprobada): lo que la ruta
 * `POST /socios/:id/asistencias` hace una vez comprobados los permisos.
 */
export async function registrarIngresoDePanel(tx: ClienteTx, p: DatosIngresoDePanel) {
  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { activo: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  const bloquear = await bloqueaIngreso(tx, p.gimnasioId);
  // Con el bloqueo encendido, un socio inactivo no está habilitado: lo decide el bloqueo.
  if (!bloquear && !socio.activo && !p.confirmarInactivo) throw socioInactivo();
  const registrado = await registrarIngreso(tx, {
    gimnasioId: p.gimnasioId,
    socioId: p.socioId,
    origen: 'recepcion',
    usuarioId: p.usuarioId,
    bloquear,
    autorizado: p.autorizacion !== undefined,
    ahora: p.ahora,
  }).catch((error: unknown) => {
    if (error instanceof IngresoNoHabilitado) throw ingresoNoHabilitado(error.motivo);
    throw error;
  });
  if (!registrado.repetido) {
    await registrarAuditoria(tx, {
      gimnasioId: p.gimnasioId,
      usuarioId: p.usuarioId,
      accion: registrado.autorizado
        ? ACCIONES_AUDITORIA.ASISTENCIA_AUTORIZAR
        : ACCIONES_AUDITORIA.ASISTENCIA_MANUAL,
      entidad: 'asistencia',
      entidadId: registrado.asistencia.id,
      datos: {
        socioId: p.socioId,
        alerta: registrado.asistencia.alerta,
        ...(registrado.autorizado ? { motivo: p.autorizacion?.motivo } : {}),
        ...(p.solicitadoPorId === undefined ? {} : { solicitadoPorId: p.solicitadoPorId }),
      },
    });
  }
  return registrado;
}
