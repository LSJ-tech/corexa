import type { SocioParecido } from './esquemas/gestion.js';
import { normalizarNombre } from './nombres.js';

/** En qué puede parecerse una persona a un socio, en el orden en que se nombra. */
export const COINCIDENCIAS = ['nombre', 'telefono', 'correo'] as const;
export type Coincidencia = (typeof COINCIDENCIAS)[number];

export interface DatosDePersona {
  nombre: string;
  apellido: string;
  telefono: string | null;
  email: string | null;
}

/** El nombre cuenta solo junto con el apellido; un teléfono o un correo que faltan no coinciden. */
export function coincidenciasEntre(a: DatosDePersona, b: DatosDePersona): Coincidencia[] {
  const coincide: Record<Coincidencia, boolean> = {
    nombre:
      normalizarNombre(a.nombre) === normalizarNombre(b.nombre) &&
      normalizarNombre(a.apellido) === normalizarNombre(b.apellido),
    telefono: a.telefono !== null && a.telefono === b.telefono,
    correo: a.email !== null && a.email === b.email,
  };
  return COINCIDENCIAS.filter((dato) => coincide[dato]);
}

const NOMBRES: Record<Coincidencia, string> = {
  nombre: 'nombre',
  telefono: 'teléfono',
  correo: 'correo',
};

/** "mismo nombre, teléfono y correo". */
export function textoCoincidencias(coincidencias: Coincidencia[]): string {
  const nombres = coincidencias.map((dato) => NOMBRES[dato]);
  const ultimo = nombres.pop() ?? '';
  const lista = nombres.length === 0 ? ultimo : `${nombres.join(', ')} y ${ultimo}`;
  return `mismo ${lista}`;
}

/** Lo que responde la API al inscribir a alguien que se parece a un socio. */
export function mensajeParecidos(
  parecidos: Pick<SocioParecido, 'nombre' | 'apellido' | 'coincide'>[],
): string {
  const nombrados = parecidos
    .map((p) => {
      const completo = `${p.nombre} ${p.apellido}`.trim();
      return `${completo} (${textoCoincidencias(p.coincide)})`;
    })
    .join(', ');
  const inicio = parecidos.length === 1 ? 'Ya hay un socio parecido' : 'Ya hay socios parecidos';
  return `${inicio}: ${nombrados}. Si es otra persona, confírmalo.`;
}
