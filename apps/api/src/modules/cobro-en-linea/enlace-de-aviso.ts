import type { Config } from '../../config/env.js';
import type { ClienteTx } from '../../lib/db/index.js';
import { gimnasioPuedeCobrar } from './cuenta.js';
import { enlaceDeSocioSinEsperar, urlDePago } from './enlaces.js';

/** Con qué se arma el enlace de un aviso. Solo se entrega si `PAGOS_MODO` no está apagado. */
export interface CobroEnAvisos {
  config: Pick<Config, 'APP_URL' | 'MP_CLAVE_CIFRADO'>;
  /** Para anotar el tipo de falla; el aviso sale igual. */
  alFallar?: (error: unknown) => void;
}

/**
 * El enlace de pago para el correo de un aviso de cobranza (y para el botón de Mi carnet), o
 * `undefined` si no corresponde (la misma condición de la página de pago). Corre dentro de la
 * transacción de quien lo pide y no la puede hacer fallar: ante cualquier error deshace solo lo
 * suyo (SAVEPOINT) y el aviso o el carnet salen sin botón. El botón de WhatsApp usa solo el
 * código; el correo y Mi carnet, la URL.
 */
export async function enlacePagoParaAviso(
  tx: ClienteTx,
  { config, alFallar }: CobroEnAvisos,
  p: { gimnasioId: string; socioId: string },
): Promise<{ codigo: string; url: string } | undefined> {
  if (config.MP_CLAVE_CIFRADO === undefined) return undefined;
  await tx.$executeRaw`SAVEPOINT enlace_de_aviso`;
  try {
    if (!(await gimnasioPuedeCobrar(tx, p.gimnasioId))) return undefined;
    const enlace = await enlaceDeSocioSinEsperar(tx, { ...p, usuarioId: null });
    return enlace === null
      ? undefined
      : { codigo: enlace.codigo, url: urlDePago(config, enlace.codigo) };
  } catch (error) {
    // Un error de base deja la transacción abortada hasta el ROLLBACK TO.
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT enlace_de_aviso`;
    alFallar?.(error);
    return undefined;
  } finally {
    await tx.$executeRaw`RELEASE SAVEPOINT enlace_de_aviso`;
  }
}

export async function urlPagoParaAviso(
  tx: ClienteTx,
  cobro: CobroEnAvisos,
  p: { gimnasioId: string; socioId: string },
): Promise<string | undefined> {
  return (await enlacePagoParaAviso(tx, cobro, p))?.url;
}
