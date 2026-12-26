import { CODIGOS_ERROR, mensajeWhatsapp } from '@corexa/shared';
import { enContexto } from '../../lib/db/index.js';
import { conflicto, ErrorApp } from '../../lib/errores.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { enviarAviso, type DependenciasAviso } from './aviso.js';
import { claveDe, exigirConectada } from './cuenta.js';

/** El mensaje de prueba: el aviso de plan por vencer, con datos de ejemplo. */
const MENSAJE_DE_PRUEBA = 'corexa_por_vencer_v1';

/** Todo lo que se necesita para enviar, y la fecha de envío ya anotada. */
async function preparar(deps: DependenciasAviso, gimnasioId: string, ahora: Date) {
  return enContexto(deps.prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const cuenta = await exigirConectada(tx, gimnasioId);
    const aprobado = await tx.mensajeWhatsapp.findFirst({
      where: {
        gimnasioId,
        nombre: MENSAJE_DE_PRUEBA,
        estado: 'aprobado',
        categoria: 'UTILITY',
      },
      select: { id: true },
    });
    if (aprobado === null) {
      throw conflicto('Meta todavía no aprueba el mensaje de prueba. Revisa los mensajes.');
    }
    const token = claveDe(cuenta, deps.whatsapp.clave);
    // Antes de enviar: el aviso de entrega puede llegar antes de que Meta conteste.
    await tx.cuentaWhatsapp.update({
      where: { id: cuenta.id },
      data: { pruebaEnviadaEn: ahora, actualizadoEn: ahora },
    });
    return { cuenta, token };
  });
}

/**
 * Envía la prueba al celular del administrador, que no se guarda. Se permite con un problema en
 * la cuenta: que llegue es la forma de limpiarlo. Si Meta la rechaza, no queda como enviada.
 */
export async function enviarPrueba(
  deps: DependenciasAviso,
  gimnasioId: string,
  celular: string,
): Promise<void> {
  const ahora = new Date();
  const { cuenta, token } = await preparar(deps, gimnasioId, ahora);
  const resultado = await enviarAviso(deps, {
    gimnasioId,
    cuenta: {
      phoneNumberId: cuenta.phoneNumberId,
      token,
      aprobados: new Set([MENSAJE_DE_PRUEBA]),
    },
    datos: {
      destino: celular,
      mensaje: MENSAJE_DE_PRUEBA,
      variables: [...(mensajeWhatsapp(MENSAJE_DE_PRUEBA)?.ejemplo ?? [])],
      referencia: `prueba:${cuenta.id}`,
    },
    reloj: () => new Date(),
  });
  if (resultado.ok) return;
  if (resultado.incierto) {
    throw new ErrorApp(
      502,
      CODIGOS_ERROR.ERROR_INTERNO,
      'Meta no respondió. Si la prueba no llega en unos minutos, envíala de nuevo.',
    );
  }
  await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.cuentaWhatsapp.updateMany({
      where: { id: cuenta.id, gimnasioId, pruebaEnviadaEn: ahora },
      data: { pruebaEnviadaEn: cuenta.pruebaEnviadaEn },
    }),
  );
  throw conflicto(`No se pudo enviar la prueba. ${resultado.error}.`);
}
