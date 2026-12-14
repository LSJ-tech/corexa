import { esFuncionPlan, type FuncionPlan } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { funcionNoIncluida } from '../../lib/errores.js';

/**
 * Funciones extra del plan comercial del gimnasio fijado en el contexto (plan Pro). La
 * respuesta sale de la base (`funciones_del_gimnasio()`), no de lo que mande el navegador.
 * Sin suscripción no hay funciones.
 */
export async function funcionesDelGimnasio(tx: ClienteTx): Promise<FuncionPlan[]> {
  const [fila] = await tx.$queryRaw<{ funciones: string[] }[]>`
    SELECT funciones_del_gimnasio() AS "funciones"`;
  return (fila?.funciones ?? []).filter(esFuncionPlan);
}

/** Lanza 403 `FUNCION_NO_INCLUIDA` si el plan del gimnasio no incluye la función. */
export async function exigirFuncion(tx: ClienteTx, funcion: FuncionPlan): Promise<void> {
  if (!(await funcionesDelGimnasio(tx)).includes(funcion)) throw funcionNoIncluida();
}
