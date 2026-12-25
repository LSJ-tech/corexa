import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  normalizarNombre,
  normalizarRut,
  type DatosEliminarSocio,
  type ResultadoEliminarDatos,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { ErrorApp, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { revocarEnlaces } from '../cobro-en-linea/enlaces.js';
import { bloquearDatosSocio } from '../datos-socio/codigos.js';

const MENSAJE_RUT = 'El RUT no coincide con el del socio.';
const MENSAJE_NOMBRE = 'El nombre no coincide con el del socio.';

const noCoincide = (campo: keyof DatosEliminarSocio, mensaje: string) =>
  new ErrorApp(400, CODIGOS_ERROR.VALIDACION, mensaje, [{ campo, mensaje }]);

/** Quien elimina escribe el RUT del socio o, si lo tiene pendiente, su nombre y apellido. */
function exigirConfirmacion(
  socio: { rut: string; rutPendiente: boolean; nombre: string; apellido: string },
  { rut, nombreCompleto }: DatosEliminarSocio,
): void {
  if (socio.rutPendiente) {
    const esperado = normalizarNombre(`${socio.nombre} ${socio.apellido}`);
    if (normalizarNombre(nombreCompleto ?? '') !== esperado) {
      throw noCoincide('nombreCompleto', MENSAJE_NOMBRE);
    }
  } else if (rut === undefined || normalizarRut(socio.rut) !== normalizarRut(rut)) {
    throw noCoincide('rut', MENSAJE_RUT);
  }
}

/**
 * Elimina los datos personales de un socio (Ley 21.719). Con historial de pagos o ingresos el
 * socio queda anonimizado; sin historial se borra. En los dos casos los datos reales pasan a la
 * papelera por 7 días (ver la migración `eliminar_datos_socio`). La confirmación la escribe quien
 * lo elimina (ver `exigirConfirmacion`).
 */
export async function eliminarDatosDeSocio(
  tx: ClienteTx,
  p: { socioId: string; confirmacion: DatosEliminarSocio; gimnasioId: string; usuarioId: string },
): Promise<ResultadoEliminarDatos['resultado']> {
  // La función SQL bloquea al socio y después borra sus envíos, al revés que quien aprueba un
  // envío: este turno, que aprobar también toma, evita que se traben.
  await bloquearDatosSocio(tx, p.gimnasioId);
  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { rut: true, rutPendiente: true, nombre: true, apellido: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  exigirConfirmacion(socio, p.confirmacion);

  const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
    SELECT eliminar_datos_socio(${p.socioId}::uuid) AS "resultado"`;
  const resultado = fila?.resultado;
  if (resultado !== 'borrado' && resultado !== 'anonimizado') {
    // Otro administrador lo eliminó entre la lectura y la función.
    throw noEncontrado('No encontramos ese socio.');
  }

  // Su enlace de pago deja de servir en la misma transacción.
  await revocarEnlaces(tx, p.socioId);

  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.SOCIO_DATOS_ELIMINAR,
    entidad: 'socio',
    entidadId: p.socioId,
    datos: { tipo: resultado, socioId: p.socioId },
  });
  return resultado;
}
