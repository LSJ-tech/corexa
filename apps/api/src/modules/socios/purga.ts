import type { ClienteBD } from '../../lib/db/index.js';
import { purgarEnviosDatos, purgarPapeleraSocios } from '../../lib/db/sin-contexto.js';

/** Dónde dejar constancia: la tarea y el servidor tienen su propio registro. */
export type RegistrarPurga = (evento: { evento: string } & Record<string, unknown>) => void;

/**
 * Vacía la papelera de socios eliminados (7 días) y los envíos de datos que nadie revisó (30
 * días), y deja constancia de cuántos, nunca de quiénes. No registra lo que no tenía nada que
 * purgar. Devuelve cuántos socios salieron de la papelera.
 *
 * Las dos purgas corren aunque una falle; después se lanza el error, que registra quien llama.
 */
export async function purgarYRegistrar(
  prisma: ClienteBD,
  registrar: RegistrarPurga,
): Promise<number> {
  const [papelera, envios] = await Promise.allSettled([
    purgarPapeleraSocios(prisma),
    purgarEnviosDatos(prisma),
  ]);
  if (papelera.status === 'fulfilled' && papelera.value > 0) {
    registrar({ evento: 'papelera_purgada', cantidad: papelera.value });
  }
  if (envios.status === 'fulfilled' && envios.value > 0) {
    registrar({ evento: 'envios_datos_purgados', cantidad: envios.value });
  }
  if (papelera.status === 'rejected') throw papelera.reason;
  if (envios.status === 'rejected') throw envios.reason;
  return papelera.value;
}
