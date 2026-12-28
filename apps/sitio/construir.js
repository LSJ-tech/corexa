// Compila la escena 3D a publico/js/escena/ y escribe las páginas legales (nada de eso se versiona).
// `node construir.js` una vez; `node construir.js --observar` mientras se trabaja.
//
// El nombre de quien presta el servicio y su correo llegan por SITIO_PROVEEDOR y SITIO_CORREO.
// Sin ellos compila igual (CI), con marcadores a la vista; con `--publicar` son obligatorios.
// SITIO_SALIDA cambia la carpeta de salida (pruebas).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { leerDatos, paginasLegales } from './legal/paginas.ts';

const publico = process.env.SITIO_SALIDA ?? join(import.meta.dirname, 'publico');
const salida = join(publico, 'js/escena');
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

async function escribirPaginas(lectura) {
  await mkdir(publico, { recursive: true });
  for (const [archivo, html] of Object.entries(paginasLegales(lectura))) {
    await writeFile(join(publico, archivo), html);
  }
}

const lectura = leerDatos(process.env, process.argv.includes('--publicar'));
if (lectura.errores.length > 0) {
  process.stderr.write(`${lectura.errores.join('\n')}\n`);
  process.exitCode = 1;
} else {
  await escribirPaginas(lectura);
  await rm(salida, { recursive: true, force: true });
  if (process.argv.includes('--observar')) {
    const contexto = await esbuild.context(opciones);
    await contexto.watch();
  } else {
    await esbuild.build(opciones);
  }
}
