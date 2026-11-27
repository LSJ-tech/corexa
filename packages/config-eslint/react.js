import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Versión de React instalada en la app indicada.
 *
 * eslint-plugin-react 7.37 no es compatible con la autodetección (`version: 'detect'`)
 * en ESLint 10: llama a `context.getFilename()`, que ESLint 10 eliminó. Leer la versión
 * desde la propia app evita esa ruta sin escribirla a mano.
 * @param {string} directorioApp
 */
export function versionReact(directorioApp) {
  const require = createRequire(join(directorioApp, 'package.json'));
  /** @type {{ version: string }} */
  const paquete = require('react/package.json');
  return paquete.version;
}
