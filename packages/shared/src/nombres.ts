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

/** Van en minúscula cuando no abren el texto: "María de los Ángeles". */
const PARTICULAS: ReadonlySet<string> = new Set(['de', 'del', 'la', 'las', 'los', 'y']);

const enMayusculas = (texto: string) => texto === texto.toLocaleUpperCase('es');
const enMinusculas = (texto: string) => texto === texto.toLocaleLowerCase('es');

/** La inicial va en mayúscula, también tras guion, apóstrofo, punto, barra o paréntesis. */
const conInicial = (palabra: string) =>
  palabra.replaceAll(
    /(^|[-'’./(])(\p{L})/gu,
    (_, antes: string, letra: string) => antes + letra.toLocaleUpperCase('es'),
  );

function enTitulo(texto: string, respetarSiglas: boolean): string {
  return texto
    .trim()
    .split(/\s+/)
    .map((palabra, posicion) => {
      const escritaAdrede = !enMayusculas(palabra) && !enMinusculas(palabra);
      const sigla = respetarSiglas && !enMinusculas(palabra) && enMayusculas(palabra);
      if (escritaAdrede || sigla) return palabra;
      const minuscula = palabra.toLocaleLowerCase('es');
      return posicion > 0 && PARTICULAS.has(minuscula) ? minuscula : conInicial(minuscula);
    })
    .join(' ');
}

/**
 * Cómo se guarda un nombre o apellido. Lo que ya mezcla mayúsculas y minúsculas se respeta.
 * La migración `nombres_con_mayuscula_inicial` repite esta regla en SQL.
 */
export function tituloDePersona(texto: string): string {
  return enTitulo(texto, false);
}

/** Como el de persona, pero en un nombre con alguna minúscula las siglas se quedan ("Pase VIP"). */
export function tituloDePlan(texto: string): string {
  return enTitulo(texto, !enMayusculas(texto));
}
