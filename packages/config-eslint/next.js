import nextVitals from 'eslint-config-next/core-web-vitals';
import { defineConfig } from 'eslint/config';
import { configBase } from './base.js';
import { versionReact } from './react.js';

/**
 * Panel admin (Next.js): reglas de Next y Core Web Vitals sobre la base común.
 * @param {{ tsconfigRootDir: string }} opciones
 */
export function configNext(opciones) {
  return defineConfig(
    nextVitals,
    { settings: { react: { version: versionReact(opciones.tsconfigRootDir) } } },
    configBase(opciones),
  );
}
