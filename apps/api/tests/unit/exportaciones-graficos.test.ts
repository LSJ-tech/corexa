import { describe, expect, it } from 'vitest';
import { graficosEnHoja, type Grafico } from '../../src/modules/exportaciones/graficos.js';
import { escribirLibro, hojaDeDatos } from '../../src/modules/exportaciones/hojas.js';
import { partesDelZip } from '../apoyo/zip.js';

const GRAFICO: Grafico = {
  titulo: 'Cobrado por plan',
  serie: 'Cobrado',
  direccion: 'columnas',
  color: '#7C3AED',
  etiquetas: ['Mensual', 'Trimestral'],
  valores: [50_000, 20_000],
  rangoEtiquetas: "'Resumen'!$A$2:$A$3",
  rangoValores: "'Resumen'!$B$2:$B$3",
  formato: '"$"#,##0',
  columna: 3,
  fila: 1,
  ancho: 400,
  alto: 250,
};

async function partes(graficos: Grafico[]) {
  const hoja = hojaDeDatos({ nombre: 'Resumen', columnas: [{ titulo: 'Plan' }], filas: [] });
  return partesDelZip(await escribirLibro([hoja], [graficosEnHoja(0, graficos)]));
}

const ENTIDAD_SUELTA = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/;
// eslint-disable-next-line no-control-regex -- justamente se buscan los que XML 1.0 no admite
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

/** Comprobación mínima de XML bien formado: etiquetas en orden y sin caracteres sueltos. */
function bienFormado(xml: string): boolean {
  if (CONTROL.test(xml) || ENTIDAD_SUELTA.test(xml)) return false;
  const abiertas: string[] = [];
  const [antes, ...trozos] = xml.split('<');
  if (antes !== '') return false;
  for (const trozo of trozos) {
    const [etiqueta = '', texto, sobra] = trozo.split('>');
    if (texto === undefined || sobra !== undefined) return false;
    const nombre = etiqueta.split(' ')[0] ?? '';
    if (nombre.startsWith('/')) {
      if (abiertas.pop() !== nombre.slice(1)) return false;
    } else if (!nombre.startsWith('?') && !etiqueta.endsWith('/')) {
      abiertas.push(nombre);
    }
  }
  return abiertas.length === 0;
}

describe('gráficos nativos', () => {
  it('escapa el texto y quita los caracteres que XML no admite, sin romper los emojis', async () => {
    const nombre = 'Plan "A" & <B> 💪\u0001';

    const xml =
      (
        await partes([{ ...GRAFICO, titulo: nombre, serie: nombre, etiquetas: [nombre, 'Otro'] }])
      ).get('xl/charts/chart1.xml') ?? '';

    expect(bienFormado(xml)).toBe(true);
    expect(xml).toContain('<c:v>Plan "A" &amp; &lt;B&gt; 💪</c:v>');
    expect(xml).toContain('<a:t>Plan "A" &amp; &lt;B&gt; 💪</a:t>');
  });

  it('guarda los valores en la caché, con la etiqueta fuera de la barra y aire arriba', async () => {
    const xml = (await partes([GRAFICO])).get('xl/charts/chart1.xml') ?? '';

    expect(bienFormado(xml)).toBe(true);
    expect(xml).toContain('<c:barDir val="col"/>');
    expect(xml).toContain('<c:pt idx="0"><c:v>Mensual</c:v></c:pt>');
    expect(xml).toContain('<c:pt idx="0"><c:v>50000</c:v></c:pt>');
    expect(xml).toContain('</c:txPr><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/>');
    expect(xml).toContain('<c:orientation val="minMax"/><c:max val="60000"/><c:min val="0"/>');
    expect(xml).toContain('<a:srgbClr val="7C3AED"/>');
  });

  it('en barras horizontales, la primera etiqueta va arriba', async () => {
    const xml =
      (await partes([{ ...GRAFICO, direccion: 'barras' }])).get('xl/charts/chart1.xml') ?? '';

    expect(xml).toContain('<c:barDir val="bar"/>');
    expect(xml).toContain('<c:orientation val="maxMin"/>');
  });

  it('dos gráficos escriben dos partes con sus relaciones y tipos de contenido', async () => {
    const libro = await partes([GRAFICO, { ...GRAFICO, titulo: 'Otro', columna: 9 }]);

    const tipos = libro.get('[Content_Types].xml') ?? '';
    const relaciones = libro.get('xl/drawings/_rels/drawing1.xml.rels') ?? '';
    const dibujo = libro.get('xl/drawings/drawing1.xml') ?? '';
    for (const n of [1, 2]) {
      expect(libro.has(`xl/charts/chart${n}.xml`)).toBe(true);
      expect(tipos).toContain(`PartName="/xl/charts/chart${n}.xml"`);
      expect(relaciones).toContain(`Id="rId-corexa-${n}"`);
      expect(relaciones).toContain(`Target="../charts/chart${n}.xml"`);
      expect(dibujo).toContain(`r:id="rId-corexa-${n}"`);
    }
    expect(bienFormado(dibujo)).toBe(true);
    expect(bienFormado(relaciones)).toBe(true);
    expect(bienFormado(tipos)).toBe(true);
  });

  it('gráficos en dos hojas no se pisan', async () => {
    const hojas = ['Uno', 'Dos'].map((nombre) =>
      hojaDeDatos({ nombre, columnas: [{ titulo: 'Plan' }], filas: [] }),
    );

    const libro = partesDelZip(
      await escribirLibro(hojas, [graficosEnHoja(0, [GRAFICO]), graficosEnHoja(1, [GRAFICO])]),
    );

    expect([...libro.keys()].filter((n) => n.startsWith('xl/charts/'))).toHaveLength(2);
    expect(libro.get('xl/drawings/_rels/drawing2.xml.rels')).toContain('../charts/chart');
  });

  it('una lista vacía no agrega ninguna parte', async () => {
    const nombres = [...(await partes([])).keys()];

    expect(nombres.filter((n) => n.includes('chart') || n.includes('drawing'))).toEqual([]);
  });
});
