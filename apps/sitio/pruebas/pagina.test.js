// Lo que se rompe sin que nadie lo note: anclas, archivos, titulares y datos para buscadores.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WHATSAPP_NUMBER } from '../publico/js/demo.js';

const publico = new URL('../publico/', import.meta.url);
const leer = (archivo) => readFileSync(new URL(archivo, publico), 'utf8');
const paginas = ['index.html', '404.html'];
const todos = (html, patron) => [...html.matchAll(patron)].map((hallazgo) => hallazgo[1]);
const texto = (html) =>
  html
    .replaceAll(/<[^<>]*>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(' .', '.')
    .trim();

for (const pagina of paginas) {
  test(`${pagina}: cada ancla apunta a algo que existe`, () => {
    const html = leer(pagina);
    const ids = new Set(todos(html, /\sid="([^"]+)"/g));
    for (const destino of todos(html, /href="\/?#([^"]+)"/g)) {
      const origen =
        pagina === 'index.html' ? ids : new Set(todos(leer('index.html'), /\sid="([^"]+)"/g));
      assert.ok(origen.has(destino), `#${destino} no existe`);
    }
  });

  test(`${pagina}: todos los archivos que pide están en el sitio`, () => {
    const html = leer(pagina);
    const rutas = [
      ...todos(html, /(?:src|href)="\/([^"#?]+\.[a-z0-9]+)"/g),
      ...todos(html, /srcset="([^"]+)"/g).flatMap((lista) =>
        lista.split(',').map((parte) => parte.trim().split(' ')[0].slice(1)),
      ),
    ];
    assert.ok(rutas.length > 0);
    // La escena la escribe `build` y no se versiona.
    for (const ruta of rutas.filter((r) => !r.startsWith('js/escena/'))) {
      assert.ok(existsSync(new URL(ruta, publico)), `falta ${ruta}`);
    }
  });

  test(`${pagina}: un solo título principal y WhatsApp siempre al mismo número`, () => {
    const html = leer(pagina);
    assert.equal(todos(html, /<h1[\s>]()/g).length, 1);
    for (const numero of todos(html, /wa\.me\/(\d+)/g)) assert.equal(numero, WHATSAPP_NUMBER);
  });
}

test('las imágenes tienen texto alternativo y medidas', () => {
  for (const imagen of todos(leer('index.html'), /(<img\s[^>]*>)/g)) {
    assert.match(imagen, /\salt="/, imagen);
    assert.match(imagen, /\swidth="\d+"/, imagen);
    assert.match(imagen, /\sheight="\d+"/, imagen);
  }
});

test('los datos para buscadores repiten las preguntas que se ven, con la misma respuesta', () => {
  const html = leer('index.html');
  const bloque = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(bloque, 'falta el bloque de datos estructurados');
  const grafo = JSON.parse(bloque[1])['@graph'];
  assert.ok(grafo.some((nodo) => nodo['@type'] === 'SoftwareApplication'));
  const preguntas = grafo.find((nodo) => nodo['@type'] === 'FAQPage').mainEntity;
  const visibles = [...html.matchAll(/<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)].map(
    ([, pregunta, respuesta]) => [texto(pregunta), texto(respuesta)],
  );
  assert.deepEqual(
    preguntas.map((p) => [p.name, p.acceptedAnswer.text]),
    visibles,
  );
});
