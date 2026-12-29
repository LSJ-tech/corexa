import type { LADOS_ICONO } from '@corexa/shared';
import { readFileSync } from 'node:fs';

export type LadoIcono = (typeof LADOS_ICONO)[number];

/** Copia del ícono del panel. La ruta sirve igual desde `src` y desde `dist`. */
const leer = (lado: LadoIcono) =>
  readFileSync(new URL(`../../../recursos/icono-corexa-${lado}.png`, import.meta.url));

// Se leen al cargar el módulo: si faltara un archivo, la API no arranca.
const ICONOS: Readonly<Record<LadoIcono, Buffer>> = { 192: leer(192), 512: leer(512) };

/** El ícono de Mi carnet de un gimnasio sin logo, y de un código que no sirve. */
export const iconoDeCorexa = (lado: LadoIcono): Buffer => ICONOS[lado];
