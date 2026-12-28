// Las páginas legales salen de los textos del repositorio y de dos datos que no van en él.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { terminosDeUso } from '../../admin/src/legal/terminos-de-uso.ts';
import { eliminarDatos, politicaDePrivacidad, proveedorEnTerminos } from '../legal/textos.ts';

const raiz = join(import.meta.dirname, '..');
const leer = (archivo) => readFileSync(join(raiz, archivo), 'utf8');
const PAGINAS = ['privacidad', 'terminos', 'eliminar-datos'];
const DATOS = { proveedor: 'Persona de Ejemplo', correo: 'contacto@ejemplo.cl' };
const VARIABLES = { SITIO_PROVEEDOR: DATOS.proveedor, SITIO_CORREO: DATOS.correo };
const MARCADORES = {
  proveedor: '[nombre de quien presta el servicio]',
  correo: '[correo de contacto]',
};

/** Construye en una carpeta propia, sin los datos que pueda tener el computador. */
function construir(extra = {}, ...opciones) {
  const limpio = Object.fromEntries(
    Object.entries(process.env).filter(([nombre]) => !(nombre in VARIABLES)),
  );
  const salida = mkdtempSync(join(tmpdir(), 'sitio-'));
  const resultado = spawnSync(process.execPath, [join(raiz, 'construir.js'), ...opciones], {
    env: { ...limpio, SITIO_SALIDA: salida, ...extra },
    encoding: 'utf8',
  });
  const pagina = (nombre) => readFileSync(join(salida, `${nombre}.html`), 'utf8');
  return { ...resultado, salida, pagina };
}

/** Lo que se lee en la página: el texto entre etiquetas, sin entidades. */
const visible = (html) =>
  Array.from(html.matchAll(/>([^<]*)</g), ([, texto]) => texto)
    .join('')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');

const documentos = (datos) => ({
  privacidad: politicaDePrivacidad(datos),
  terminos: terminosDeUso(proveedorEnTerminos(datos)),
  'eliminar-datos': eliminarDatos(datos),
});

const completa = construir(VARIABLES, '--publicar');

void describe('las páginas legales', () => {
  void it('se publican las tres con todo el texto', () => {
    assert.equal(completa.status, 0, completa.stderr);
    for (const [nombre, documento] of Object.entries(documentos(DATOS))) {
      const leido = visible(completa.pagina(nombre));
      assert.ok(leido.includes(documento.titulo), documento.titulo);
      for (const seccion of documento.secciones) {
        for (const parte of [seccion.titulo, ...seccion.parrafos.flat()]) {
          assert.ok(leido.includes(parte), `${nombre}: falta «${parte}»`);
        }
      }
    }
  });

  void it('traen título, descripción, dirección propia, fecha y un solo h1', () => {
    for (const [nombre, documento] of Object.entries(documentos(DATOS))) {
      const html = completa.pagina(nombre);
      const fecha = documento.version.split('-').reverse().join('-');
      assert.match(html, /<html lang="es-CL">/);
      assert.ok(html.includes(`<title>${documento.titulo} | Corexa Gym</title>`));
      assert.match(html, /<meta\s+name="description"\s+content="[^"]+"/);
      assert.ok(html.includes(`<link rel="canonical" href="https://corexa.cl/${nombre}" />`));
      assert.ok(html.includes(`Última actualización: ${fecha}`));
      assert.equal(html.match(/<h1[\s>]/g).length, 1);
      assert.match(html, /href="#contenido">Saltar al contenido</);
      assert.match(html, /<main id="contenido"/);
      assert.match(html, /<ul>|<p>/);
      for (const destino of PAGINAS) assert.ok(html.includes(`href="/${destino}"`), destino);
    }
  });

  void it('dicen cuánto dura el correo del cobro automático', () => {
    assert.ok(
      visible(completa.pagina('privacidad')).includes(
        'El correo que un socio escribe para el cobro automático: hasta 90 días después de que se cancele.',
      ),
    );
  });

  void it('sin programas, estilos en línea, marcadores ni noindex cuando hay datos', () => {
    for (const nombre of PAGINAS) {
      assert.doesNotMatch(completa.pagina(nombre), /<script|<style|style=|\[|noindex/, nombre);
    }
  });

  void it('enlaza el correo y la dirección para eliminar datos', () => {
    const privacidad = completa.pagina('privacidad');
    assert.ok(privacidad.includes('<a href="mailto:contacto@ejemplo.cl">contacto@ejemplo.cl</a>'));
    assert.ok(privacidad.includes('<a href="/eliminar-datos">corexa.cl/eliminar-datos</a>'));
  });

  void it('sin datos compila con marcadores visibles y no se indexa', () => {
    const vacia = construir();
    assert.equal(vacia.status, 0, vacia.stderr);
    for (const nombre of PAGINAS) {
      const html = vacia.pagina(nombre);
      assert.match(html, /<meta name="robots" content="noindex" \/>/);
      assert.doesNotMatch(html, /mailto:/);
    }
    assert.ok(vacia.pagina('privacidad').includes(MARCADORES.proveedor));
    assert.ok(vacia.pagina('privacidad').includes(MARCADORES.correo));
  });

  void it('escapa lo que llega de fuera', () => {
    const rara = construir({ ...VARIABLES, SITIO_PROVEEDOR: '<script>alert("a&b")</script>' });
    assert.equal(rara.status, 0, rara.stderr);
    for (const nombre of ['privacidad', 'terminos']) {
      const html = rara.pagina(nombre);
      assert.doesNotMatch(html, /<script/);
      assert.ok(html.includes('&lt;script&gt;alert(&quot;a&amp;b&quot;)&lt;/script&gt;'));
    }
  });
});

void describe('publicar', () => {
  void it('sin los datos falla y no escribe nada', () => {
    const resultado = construir({}, '--publicar');
    assert.notEqual(resultado.status, 0);
    for (const nombre of Object.keys(VARIABLES)) assert.match(resultado.stderr, new RegExp(nombre));
    assert.deepEqual(readdirSync(resultado.salida), []);
  });

  void it('no acepta datos con otra forma', () => {
    const malos = [
      ['SITIO_CORREO', 'contacto'],
      ['SITIO_CORREO', 'contacto@ejemplo'],
      ['SITIO_CORREO', 'a b@ejemplo.cl'],
      ['SITIO_CORREO', 'contacto@ejemplo.cl"><b>'],
      ['SITIO_PROVEEDOR', 'ab'],
      ['SITIO_PROVEEDOR', 'a'.repeat(121)],
      ['SITIO_PROVEEDOR', 'Persona\nde Ejemplo'],
    ];
    for (const [nombre, valor] of malos) {
      const resultado = construir({ ...VARIABLES, [nombre]: valor }, '--publicar');
      assert.notEqual(resultado.status, 0, valor);
      assert.match(resultado.stderr, new RegExp(nombre));
      assert.deepEqual(readdirSync(resultado.salida), [], valor);
    }
  });
});

void describe('el resto del sitio', () => {
  void it('el mapa del sitio y el pie de la portada incluyen las tres direcciones', () => {
    const mapa = leer('publico/sitemap.xml');
    const pie = /<footer[\s\S]*<\/footer>/.exec(leer('publico/index.html'))[0];
    for (const nombre of PAGINAS) {
      assert.ok(mapa.includes(`<loc>https://corexa.cl/${nombre}</loc>`), nombre);
      assert.ok(pie.includes(`href="/${nombre}"`), nombre);
    }
  });
});
