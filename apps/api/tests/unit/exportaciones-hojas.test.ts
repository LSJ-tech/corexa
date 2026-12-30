import readXlsxFile from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';
import {
  escribirLibro,
  hojaDeDatos,
  type Columna,
  type Valor,
} from '../../src/modules/exportaciones/hojas.js';
import { partesDelZip } from '../apoyo/zip.js';

const COLUMNAS: Columna[] = [
  { titulo: 'Fecha', tipo: 'fecha' },
  { titulo: 'Nombre' },
  { titulo: 'Monto', tipo: 'pesos' },
];
const FILAS: Valor[][] = [
  [new Date('2026-12-03T00:00:00Z'), '=1+1', 25_000],
  [new Date('2026-12-28T00:00:00Z'), 'Persona de Prueba', 30_000],
];

const libro = (p: Partial<Parameters<typeof hojaDeDatos>[0]> = {}) =>
  escribirLibro([hojaDeDatos({ nombre: 'Datos', columnas: COLUMNAS, filas: FILAS, ...p })]);

const hojaXml = (buffer: Buffer, numero = 1) =>
  partesDelZip(buffer).get(`xl/worksheets/sheet${numero}.xml`) ?? '';

describe('hoja de datos', () => {
  it('las fechas vuelven como fecha, los montos como número y el texto como texto', async () => {
    const buffer = await libro();

    const [hoja] = await readXlsxFile(buffer);

    expect(hoja?.sheet).toBe('Datos');
    expect(hoja?.data).toEqual([['Fecha', 'Nombre', 'Monto'], ...FILAS]);
    expect(hojaXml(buffer)).not.toContain('<f>');
    const estilos = partesDelZip(buffer).get('xl/styles.xml');
    expect(estilos).toContain('dd-mm-yyyy');
    expect(estilos).toContain('#,##0');
  });

  it('pone el filtro justo después de los datos y fija el encabezado', async () => {
    const xml = hojaXml(await libro());

    expect(xml).toContain('</sheetData><autoFilter ref="A1:C3"/>');
    expect(xml).toContain('ySplit="1"');
  });

  it('con cabecera, el filtro y el encabezado fijo parten en la fila de títulos', async () => {
    const cabecera = [[{ value: 'Pagos', type: String }], [], []];

    const xml = hojaXml(await libro({ cabecera }));

    expect(xml).toContain('<autoFilter ref="A4:C6"/>');
    expect(xml).toContain('ySplit="4"');
  });

  it('sin filas, el filtro es solo la fila de títulos', async () => {
    expect(hojaXml(await libro({ filas: [] }))).toContain('<autoFilter ref="A1:C1"/>');
  });

  it('se imprime ajustada al ancho, sin perder la orientación', async () => {
    const vertical = hojaDeDatos({ nombre: 'Vertical', columnas: COLUMNAS, filas: FILAS });
    const horizontal = hojaDeDatos({ nombre: 'Horizontal', columnas: COLUMNAS, filas: FILAS });
    horizontal.hoja.orientation = 'landscape';

    const buffer = await escribirLibro([vertical, horizontal]);

    for (const numero of [1, 2]) {
      const xml = hojaXml(buffer, numero);
      expect(xml).toContain('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews>');
      expect(xml.match(/<pageSetup /g)).toHaveLength(1);
      expect(xml).toContain('fitToWidth="1" fitToHeight="0"');
    }
    expect(hojaXml(buffer, 1)).not.toContain('orientation=');
    expect(hojaXml(buffer, 2)).toContain('orientation="landscape"');
  });

  it('una hoja sin filtro no lo agrega', async () => {
    const buffer = await escribirLibro([
      { hoja: { sheet: 'Libre', data: [[{ value: 'Título', type: String }]] }, filtro: null },
    ]);

    expect(hojaXml(buffer)).not.toContain('autoFilter');
  });

  it('las filas tachadas van en gris y tachadas, y las demás no', async () => {
    const buffer = await libro({ tachadas: new Set([1]) });
    const { hoja } = hojaDeDatos({
      nombre: 'Datos',
      columnas: COLUMNAS,
      filas: FILAS,
      tachadas: new Set([1]),
    });

    expect(partesDelZip(buffer).get('xl/styles.xml')).toContain('<strike');
    expect(hoja.data[1]?.[1]).not.toHaveProperty('textDecoration');
    expect(hoja.data[2]?.[1]).toMatchObject({
      textColor: '#6B7280',
      textDecoration: { strikethrough: true },
    });
  });

  it('ajusta el ancho al contenido y respeta el que se pide', () => {
    const { hoja } = hojaDeDatos({
      nombre: 'Anchos',
      columnas: [{ titulo: 'ID' }, { titulo: 'Motivo' }, { titulo: 'Fijo', ancho: 7 }],
      filas: [['1', 'Un motivo bastante más largo que su título', 'x'.repeat(40)]],
    });

    const [corto, largo, fijo] = hoja.columns?.map((c) => c.width ?? 0) ?? [];
    expect(corto).toBeLessThan(12);
    expect(largo).toBeGreaterThan(40);
    expect(fijo).toBe(7);
  });
});
