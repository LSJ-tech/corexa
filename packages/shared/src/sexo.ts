/**
 * Sexo del socio. Es opcional: nadie queda sin inscribirse por no responder (minimización,
 * Ley 21.719).
 */
export const SEXOS = ['femenino', 'masculino', 'otro', 'no_indica'] as const;
export type Sexo = (typeof SEXOS)[number];

export const TEXTO_SEXO: Record<Sexo, string> = {
  femenino: 'Femenino',
  masculino: 'Masculino',
  otro: 'Otro',
  no_indica: 'Prefiere no decir',
};

const sinTildes = (texto: string) =>
  texto
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();

const EQUIVALENCIAS = new Map<string, Sexo>([
  ['f', 'femenino'],
  ['m', 'masculino'],
  ...SEXOS.map((sexo): [string, Sexo] => [sinTildes(TEXTO_SEXO[sexo]), sexo]),
]);

/** Lo que alguien escribe en una planilla ("F", "Masculino"), o null si no se reconoce. */
export function sexoDeTexto(texto: string): Sexo | null {
  return EQUIVALENCIAS.get(sinTildes(texto)) ?? null;
}
