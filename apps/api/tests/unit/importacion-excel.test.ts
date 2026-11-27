import { describe, expect, it } from 'vitest';
import {
  ErrorLecturaExcel,
  ErrorLecturaOcupada,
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

/** Una columna de celdas que apuntan todas al mismo texto compartido. */
const referencias = (cantidad: number) =>
  Array.from(
    { length: cantidad },
    (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c></row>`,
  ).join('');

describe('textos que se multiplican al salir del hilo', () => {
  it.each([
    ['un texto largo referenciado por muchas celdas', 100_000, 50],
    ['un texto de más de 1.000 caracteres', 1001, 1],
    ['demasiado texto en total, aunque cada celda sea corta', 1000, 2001],
  ])('rechaza %s', async (_caso, largo, veces) => {
    const buffer = excelConHoja(referencias(veces), ['a'.repeat(largo)]);
    await expect(leerExcel(buffer)).rejects.toThrow(/demasiado contenido/);
  });

  it('lee una planilla completa de 2.000 filas por 9 columnas', async () => {
    const filas = Array.from({ length: 2001 }, () =>
      ENCABEZADOS.map(() => 'socia.importada@example.com'),
    );
    expect(await leerExcel(await armarExcel(filas))).toHaveLength(2001);
  });
});

describe('una lectura a la vez', () => {
  it('rechaza la segunda mientras la primera no termina, y después vuelve a leer', async () => {
    const buffer = await plantillaExcel();
    const [primera, segunda] = await Promise.allSettled([leerExcel(buffer), leerExcel(buffer)]);
    expect(primera.status).toBe('fulfilled');
    if (segunda.status !== 'rejected') throw new Error('La segunda lectura debió rechazarse.');
    expect(segunda.reason).toBeInstanceOf(ErrorLecturaOcupada);
    await expect(leerExcel(buffer)).resolves.toEqual([ENCABEZADOS]);
  });

  it('queda libre después de un error', async () => {
    await expect(leerExcel(Buffer.from('no es un excel'))).rejects.toThrow(ErrorLecturaExcel);
    await expect(leerExcel(await plantillaExcel())).resolves.toEqual([ENCABEZADOS]);
  });
});

describe('fallas del hilo lector', () => {
  it('avisa que tardó demasiado, distinto de demasiado contenido', async () => {
    const lectura = leerExcel(await plantillaExcel(), { tiempoMaximoMs: 1 });
    await expect(lectura).rejects.toThrow(/tardó demasiado/);
  });

  it('guarda la causa para el log, sin el contenido de las celdas', async () => {
    const hoja = '<row r="1"><c r="A1" t="s"><v>99</v></c></row>';
    const error: unknown = await leerExcel(excelConHoja(hoja, ['Ana Secreta'])).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ErrorLecturaExcel);
    const causa = (error as ErrorLecturaExcel).cause;
    expect(causa).toMatchObject({ origen: 'lector' });
    expect(JSON.stringify(causa)).not.toContain('Secreta');
  });
});

describe('plantilla', () => {
  it('trae solo los 9 encabezados, en el orden del sprint', async () => {
    expect(await leerExcel(await plantillaExcel())).toEqual([ENCABEZADOS]);
  });
});
