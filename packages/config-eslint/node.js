import { defineConfig } from 'eslint/config';
import globals from 'globals';
import { configBase } from './base.js';

/**
 * Paquetes que corren en Node (API y librerías compartidas).
 * @param {{ tsconfigRootDir: string }} opciones
 */
export function configNode(opciones) {
  return defineConfig(configBase(opciones), {
    languageOptions: { globals: globals.node },
  });
}
