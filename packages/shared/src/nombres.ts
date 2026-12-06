/**
 * Forma comparable de un nombre: sin mayúsculas, tildes ni espacios repetidos. La usan la
 * importación (para no repetir socios sin RUT) y la confirmación al eliminar sus datos.
 */
export function normalizarNombre(texto: string): string {
  return texto
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll(/\s+/g, ' ')
    .trim();
}
