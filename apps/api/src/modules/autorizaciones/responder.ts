import {
  ACCIONES_AUDITORIA,
  textoAutorizacionDatos,
  VERSION_AUTORIZACION_DATOS,
  type DatosAutorizacionPresencial,
  type Relacion,
  type ViaAutorizacion,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { errorDeValidacion } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { tomarEnvio } from '../datos-socio/tomar-envio.js';
import { exigirCorreoDelAdulto, peticionSinResponder } from './pedir.js';

const MENSAJE_MISMO_RUT = 'El RUT del adulto no puede ser el de la persona menor de edad.';

export interface Aceptacion {
  gimnasioId: string;
  autorizacionId: string;
  envio: { id: string; rut: string; nombre: string; apellido: string };
  adulto: { nombre: string; rut: string; relacion: Relacion };
  correo: string;
  aceptaCorreo: boolean;
  aceptaWhatsapp: boolean;
  via: ViaAutorizacion;
  /** Quien la anotó en recepción; `null` con el enlace. */
  usuarioId: string | null;
  /** Cómo se llama en el cuerpo lo que mandó el RUT del adulto, para señalar el error. */
  campoRut: 'rut' | 'rutAdulto';
  ahora: Date;
}

/**
 * Guarda la autorización con el texto que se aceptó y deja en el envío el correo del adulto y sus
 * permisos. Se llama con el gimnasio bloqueado y la petición todavía pendiente. Devuelve el texto.
 */
export async function aceptar(tx: ClienteTx, p: Aceptacion): Promise<string[]> {
  const { gimnasioId, autorizacionId, envio, adulto, correo, via, usuarioId, ahora } = p;
  if (adulto.rut === envio.rut) {
    throw errorDeValidacion([{ campo: p.campoRut, mensaje: MENSAJE_MISMO_RUT }]);
  }
  const { nombre: gimnasio } = await tx.gimnasio.findUniqueOrThrow({
    where: { id: gimnasioId },
    select: { nombre: true },
  });
  const texto = textoAutorizacionDatos({ menor: `${envio.nombre} ${envio.apellido}`, gimnasio });
  await tx.autorizacion.update({
    where: { id: autorizacionId },
    data: {
      estado: 'aceptada',
      via,
      registradaPorId: usuarioId,
      adultoNombre: adulto.nombre,
      adultoRut: adulto.rut,
      adultoCorreo: correo,
      relacion: adulto.relacion,
      versionTexto: VERSION_AUTORIZACION_DATOS,
      texto: texto.join('\n\n'),
      respondidaEn: ahora,
    },
  });
  await tx.envioDatos.update({
    where: { id: envio.id },
    data: { email: correo, aceptaCorreo: p.aceptaCorreo, aceptaWhatsapp: p.aceptaWhatsapp },
    select: { id: true },
  });
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion:
      via === 'enlace'
        ? ACCIONES_AUDITORIA.AUTORIZACION_ACEPTAR
        : ACCIONES_AUDITORIA.AUTORIZACION_PRESENCIAL,
    entidad: 'autorizacion',
    entidadId: autorizacionId,
    datos: { envioId: envio.id, via },
  });
  return texto;
}

/** El adulto dijo que no: recepción solo puede descartar el envío. */
export async function rechazar(
  tx: ClienteTx,
  p: { gimnasioId: string; autorizacionId: string; envioId: string; ahora: Date },
): Promise<void> {
  await tx.autorizacion.update({
    where: { id: p.autorizacionId },
    data: { estado: 'rechazada', via: 'enlace', respondidaEn: p.ahora },
  });
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.AUTORIZACION_RECHAZAR,
    entidad: 'autorizacion',
    entidadId: p.autorizacionId,
    datos: { envioId: p.envioId, via: 'enlace' },
  });
}

/** "Autorizó en recepción": sirve mientras no haya respuesta, también con el enlace caído. */
export async function autorizarEnRecepcion(
  tx: ClienteTx,
  quien: { gimnasioId: string; usuarioId: string },
  envioId: string,
  datos: DatosAutorizacionPresencial,
  ahora: Date,
): Promise<void> {
  const envio = await tomarEnvio(tx, quien.gimnasioId, envioId, datos.veces);
  const { id, menorCorreo } = await peticionSinResponder(tx, envioId);
  exigirCorreoDelAdulto(datos.correo, menorCorreo);
  await aceptar(tx, {
    ...quien,
    autorizacionId: id,
    envio,
    adulto: { nombre: datos.nombre, rut: datos.rut, relacion: datos.relacion },
    correo: datos.correo,
    aceptaCorreo: datos.aceptaCorreo,
    aceptaWhatsapp: datos.aceptaWhatsapp,
    via: 'recepcion',
    campoRut: 'rut',
    ahora,
  });
}
