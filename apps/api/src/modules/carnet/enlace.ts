import type { Config } from '../../config/env.js';
import type { ClienteTx } from '../../lib/db/index.js';

/** La dirección del carnet de un socio: la que se copia y va en sus correos. */
export function urlDeCarnet(config: Pick<Config, 'APP_URL'>, codigoCarnet: string): string {
  return `${config.APP_URL}/carnet/${codigoCarnet}`;
}

/**
 * Anota que el correo con el QR salió y, si llevaba el enlace, también el carnet. Solo si los
 * códigos siguen siendo los enviados: si los cambiaron mientras salía, el socio tiene que
 * volver a recibirlos.
 */
export async function marcarCodigoEnviado(
  tx: ClienteTx,
  socio: { id: string; codigoAcceso: string; codigoCarnet: string },
  conCarnet: boolean,
): Promise<void> {
  const ahora = new Date();
  const { id, codigoAcceso, codigoCarnet } = socio;
  await tx.socio.updateMany({
    where: { id, codigoAcceso, codigoCarnet },
    data: { codigoAccesoEnviadoEn: ahora, ...(conCarnet ? { carnetEnviadoEn: ahora } : {}) },
  });
}
