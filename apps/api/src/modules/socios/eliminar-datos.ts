import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  normalizarRut,
  type ResultadoEliminarDatos,
} from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { ErrorApp, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

const MENSAJE_RUT = 'El RUT no coincide con el del socio.';

/**
 * Elimina los datos personales de un socio (Ley 21.719). Con historial de pagos o ingresos el
 * socio queda anonimizado; sin historial se borra. En los dos casos los datos reales pasan a la
 * papelera por 7 días (ver la migración `eliminar_datos_socio`). La confirmación es el RUT del
 * socio, escrito por quien lo elimina.
 */
export async function eliminarDatosDeSocio(
  tx: ClienteTx,
  p: { socioId: string; rutConfirmado: string; gimnasioId: string; usuarioId: string },
): Promise<ResultadoEliminarDatos['resultado']> {
  const socio = await tx.socio.findUnique({
    where: { id: p.socioId, eliminadoEn: null },
    select: { rut: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  if (normalizarRut(socio.rut) !== normalizarRut(p.rutConfirmado)) {
    throw new ErrorApp(400, CODIGOS_ERROR.VALIDACION, MENSAJE_RUT, [
      { campo: 'rut', mensaje: MENSAJE_RUT },
    ]);
  }

  const [fila] = await tx.$queryRaw<{ resultado: string }[]>`
    SELECT eliminar_datos_socio(${p.socioId}::uuid) AS "resultado"`;
  const resultado = fila?.resultado;
  if (resultado !== 'borrado' && resultado !== 'anonimizado') {
    // Otro administrador lo eliminó entre la lectura y la función.
    throw noEncontrado('No encontramos ese socio.');
  }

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
