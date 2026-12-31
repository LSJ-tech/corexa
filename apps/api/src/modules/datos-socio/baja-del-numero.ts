import type { ClienteTx } from '../../lib/db/index.js';

/**
 * La última BAJA de WhatsApp de cada celular en el gimnasio del contexto, en cualquier ficha: la
 * respuesta BAJA vale para el número, aunque lo compartan. La usan la revisión y el alta.
 */
export async function bajasPorNumero(
  tx: ClienteTx,
  telefonos: string[],
): Promise<Map<string, Date>> {
  if (telefonos.length === 0) return new Map();
  const grupos = await tx.socio.groupBy({
    by: ['telefono'],
    where: { telefono: { in: telefonos }, eliminadoEn: null, whatsappBajaEn: { not: null } },
    _max: { whatsappBajaEn: true },
  });
  return new Map(
    grupos.flatMap(({ telefono, _max }): [string, Date][] =>
      telefono === null || _max.whatsappBajaEn === null ? [] : [[telefono, _max.whatsappBajaEn]],
    ),
  );
}
