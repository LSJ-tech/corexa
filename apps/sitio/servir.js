// Servidor para revisar el sitio en el computador, con las mismas cabeceras de `_headers`:
// así un recurso que la CSP bloquearía en producción también falla aquí.
// Se corre con: pnpm --filter @corexa/sitio vista
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const raiz = join(import.meta.dirname, 'publico');
const puerto = Number(process.env.PORT ?? 4321);
const tipos = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

const generales = Object.fromEntries(
  (await readFile(join(raiz, '_headers'), 'utf8'))
    .split(/\r?\n\r?\n/)[0]
    .split(/\r?\n/)
    .slice(1)
    .map((linea) => linea.trim())
    .map((linea) => [linea.slice(0, linea.indexOf(':')), linea.slice(linea.indexOf(':') + 2)]),
);

/** Como Cloudflare (`auto-trailing-slash`): `/privacidad` entrega `privacidad.html`. */
function rutaDeArchivo(ruta) {
  if (ruta.endsWith('/')) return `${ruta}index.html`;
  return extname(ruta) ? ruta : `${ruta}.html`;
}

createServer(async (pedido, respuesta) => {
  const { pathname } = new URL(pedido.url, 'http://localhost');
  const archivo = normalize(join(raiz, rutaDeArchivo(pathname)));
  try {
    if (!archivo.startsWith(raiz + sep)) throw new Error('fuera del sitio');
    const cuerpo = await readFile(archivo);
    respuesta.writeHead(200, {
      ...generales,
      'Content-Type': tipos[extname(archivo)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    respuesta.end(cuerpo);
  } catch {
    respuesta.writeHead(404, { ...generales, 'Content-Type': tipos['.html'] });
    respuesta.end(await readFile(join(raiz, '404.html')));
  }
}).listen(puerto, '127.0.0.1', () => {
  console.log(`corexa.cl en http://localhost:${puerto}`);
});
