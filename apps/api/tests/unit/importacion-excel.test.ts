import { describe, expect, it } from 'vitest';
import {
  ErrorLecturaExcel,
  leerExcel,
  plantillaExcel,
} from '../../src/modules/importaciones/excel.js';
import { armarExcel, armarZip, ENCABEZADOS, excelConHoja } from '../apoyo/excel.js';

const celdaTexto = (referencia: string, texto: string) =>
  `<c r="${referencia}" t="inlineStr"><is><t>${texto}</t></is></c>`;

describe('leer un Excel', () => {
  it('entrega las filas de la primera hoja, con textos, números y fechas', async () => {
    const fecha = new Date(Date.UTC(2026, 11, 31));
    const filas = await leerExcel(
      await armarExcel([
        ['a', 'b', 'c'],
        ['x', 912345678, fecha],
      ]),
    );
    expect(filas).toEqual([
      ['a', 'b', 'c'],
      ['x', 912345678, fecha],
    ]);
  });

  it('lee un libro armado a mano', async () => {
    const buffer = excelConHoja(`<row r="1">${celdaTexto('A1', 'hola')}</row>`);
    expect(await leerExcel(buffer)).toEqual([['hola']]);
  });

  it('no evalúa fórmulas: usa el valor guardado o deja la celda vacía', async () => {
    const buffer = excelConHoja(
      '<row r="1"><c r="A1" t="str"><f>1+1</f></c><c r="B1"><f>1+1</f><v>7</v></c></row>',
    );
    expect(await leerExcel(buffer)).toEqual([[null, 7]]);
  });

  it.each([
    ['un texto cualquiera', Buffer.from('rut,nombre\n1-9,Ana\n')],
    ['un ZIP que no es una planilla', armarZip([{ nombre: 'a.txt', contenido: 'hola' }])],
    ['un ZIP cortado', excelConHoja('').subarray(0, 60)],
  ])('rechaza %s', async (_caso, buffer) => {
    await expect(leerExcel(buffer)).rejects.toThrow(ErrorLecturaExcel);
  });

  it('rechaza un archivo que descomprimido es enorme (bomba ZIP)', async () => {
    const buffer = armarZip([
      { nombre: 'xl/workbook.xml', contenido: Buffer.alloc(25 * 1024 * 1024, 'a') },
    ]);
    expect(buffer.length).toBeLessThan(100 * 1024);
    await expect(leerExcel(buffer)).rejects.toThrow(/demasiado contenido/);
  });

  it('rechaza un ZIP que miente sobre su tamaño descomprimido', async () => {
    const buffer = armarZip([
      {
        nombre: 'xl/workbook.xml',
        contenido: Buffer.alloc(1024 * 1024, 'a'),
        tamanoDeclarado: 600_000,
      },
    ]);
    await expect(leerExcel(buffer)).rejects.toThrow(ErrorLecturaExcel);
  });

  const lejos = celdaTexto('A100000000', 'x');
  it.each([
    ['una fila en una posición absurda', `<row r="100000000">${lejos}</row>`],
    ['la fila escrita en notación científica', '<row r="1e8"></row>'],
    ['la posición en un atributo con prefijo', '<row x:r="100000000" xmlns:x="urn:x"></row>'],
    ['una fila sin posición y una celda lejana', `<row>${lejos}</row>`],
    ['la posición escrita con entidades', '<row r="&#49;00000000"></row>'],
    ['una columna en una posición absurda', `<row r="1">${celdaTexto('ZZZZZZ1', 'x')}</row>`],
    ['demasiadas filas sin posición', '<row/>'.repeat(20_001)],
  ])('rechaza, sin quedarse sin memoria, %s', async (_caso, hoja) => {
    await expect(leerExcel(excelConHoja(hoja))).rejects.toThrow(/demasiado contenido/);
  });

  it('lee una hoja con más filas que el máximo importable (el aviso lo da la validación)', async () => {
    const filas = Array.from({ length: 2500 }, (_, i) => ['socio', i]);
    expect(await leerExcel(await armarExcel(filas))).toHaveLength(2500);
  });
});

describe('plantilla', () => {
  it('trae solo los 9 encabezados, en el orden del sprint', async () => {
    expect(await leerExcel(await plantillaExcel())).toEqual([ENCABEZADOS]);
  });
});
