import type { ClienteBD } from '../../lib/db/index.js';
import { purgarPapeleraSocios } from '../../lib/db/sin-contexto.js';

/** Dónde dejar constancia: la tarea y el servidor tienen su propio registro. */
export type RegistrarPurga = (evento: { evento: string } & Record<string, unknown>) => void;

/**
 * Vacía la papelera de socios eliminados (7 días) y deja constancia de cuántos, nunca de
 * quiénes. No registra nada si no había nada que purgar.
 */
export async function purgarYRegistrar(
  prisma: ClienteBD,
  registrar: RegistrarPurga,
): Promise<number> {
  const cantidad = await purgarPapeleraSocios(prisma);
  if (cantidad > 0) registrar({ evento: 'papelera_purgada', cantidad });
  return cantidad;
}
