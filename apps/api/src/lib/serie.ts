/**
 * Recorre los elementos de a uno, esperando cada paso antes del siguiente. Se usa cuando el
 * orden importa o cuando hacerlo en paralelo no corresponde: misma transacción o conexión,
 * límites del proveedor de mensajes, o un corte a mitad. `paso` devuelve `false` para detenerse.
 */
export async function enSerie<T>(
  elementos: Iterable<T>,
  paso: (elemento: T, indice: number) => Promise<boolean>,
): Promise<void> {
  await Array.from(elementos).reduce<Promise<boolean>>(
    async (anterior, elemento, indice) => (await anterior) && paso(elemento, indice),
    Promise.resolve(true),
  );
}
