import expoConfig from 'eslint-config-expo/flat.js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig } from 'eslint/config';
import { versionReact } from './react.js';

/**
 * App de socios (Expo). En el MVP es solo un esqueleto.
 * @param {{ directorioApp: string }} opciones
 */
export function configExpo({ directorioApp }) {
  return defineConfig(
    { ignores: ['.expo/**', 'dist/**'] },
    expoConfig,
    { settings: { react: { version: versionReact(directorioApp) } } },
    prettier,
  );
}
