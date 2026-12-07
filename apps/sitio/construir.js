// Compila la escena 3D a publico/js/escena/ (no se versiona).
// `node construir.js` una vez; `node construir.js --observar` mientras se trabaja.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as esbuild from 'esbuild';

const salida = join(import.meta.dirname, 'publico/js/escena');
const opciones = {
  absWorkingDir: import.meta.dirname,
  entryPoints: ['escena/inicio.ts', 'escena/obrero.ts'],
  outdir: salida,
  bundle: true,
  splitting: true,
  format: 'esm',
  target: ['es2022'],
  minify: true,
  chunkNames: '[name]-[hash]',
  logLevel: 'info',
};

await rm(salida, { recursive: true, force: true });
if (process.argv.includes('--observar')) {
  const contexto = await esbuild.context(opciones);
  await contexto.watch();
} else {
  await esbuild.build(opciones);
}
