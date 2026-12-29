import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { limpiarPng } from '../../src/modules/configuracion/png.js';
import { armarPng, FIRMA_PNG, ihdr, parte, pngLiso } from '../apoyo/png.js';

const LADO = 192;
/** Filas en cero del tamaño justo: `bytesPorFila` sin contar el byte de filtro. */
const filas = (bytesPorFila: number, alto = LADO) => Buffer.alloc((bytesPorFila + 1) * alto);
const idat = (datos: Buffer) => parte('IDAT', deflateSync(datos));
const IEND = parte('IEND');
const IHDR = ihdr(LADO, LADO);
const IDAT = idat(filas(LADO * 3));
const valido = armarPng(IHDR, IDAT, IEND);
const paleta = ihdr(LADO, LADO, { bits: 1, color: 3 });

describe('limpiarPng', () => {
  it.each([192, 512] as const)('un PNG válido de %i vuelve igual', (lado) => {
    const png = pngLiso(lado);
    expect(limpiarPng(png, lado)).toEqual(png);
  });

  it('acepta los píxeles repartidos en varias partes', () => {
    const pixeles = deflateSync(filas(LADO * 3));
    const mitades = [pixeles.subarray(0, 50), pixeles.subarray(50)];
    const png = armarPng(IHDR, ...mitades.map((datos) => parte('IDAT', datos)), IEND);
    expect(limpiarPng(png, LADO)).toEqual(png);
  });

  it('quita textos, datos ocultos y lo que venga después de IEND', () => {
    const sucio = Buffer.concat([
      armarPng(
        IHDR,
        parte('tEXt', Buffer.from('autor\0dato oculto')),
        parte('eXIf', Buffer.from('ubicación')),
        IDAT,
        IEND,
      ),
      Buffer.from('basura al final'),
    ]);
    const limpio = limpiarPng(sucio, LADO);
    expect(limpio).toEqual(valido);
    expect(limpiarPng(limpio as Buffer, LADO)).toEqual(valido);
  });

  it('conserva las partes que dibujan la imagen', () => {
    const png = armarPng(
      paleta,
      parte('sRGB', Buffer.from([0])),
      parte('gAMA', Buffer.from([0, 0, 177, 143])),
      parte('PLTE', Buffer.from([0, 0, 0, 255, 255, 255])),
      parte('tRNS', Buffer.from([0])),
      idat(filas(LADO / 8)),
      IEND,
    );
    expect(limpiarPng(png, LADO)).toEqual(png);
  });

  it.each([
    ['gris de 1 bit', 1, 0, LADO / 8],
    ['RGB de 16 bits', 16, 2, LADO * 6],
    ['gris con transparencia', 8, 4, LADO * 2],
    ['RGBA de 8 bits', 8, 6, LADO * 4],
  ])('acepta %s', (_caso, bits, color, bytes) => {
    const png = armarPng(ihdr(LADO, LADO, { bits, color }), idat(filas(bytes)), IEND);
    expect(limpiarPng(png, LADO)).toEqual(png);
  });

  const conCrcMalo = Buffer.from(valido);
  conCrcMalo.writeUInt8(conCrcMalo.readUInt8(conCrcMalo.length - 1) ^ 1, conCrcMalo.length - 1);

  it.each([
    ['un JPG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])],
    ['un archivo vacío', Buffer.alloc(0)],
    ['solo la firma', FIRMA_PNG],
    ['uno cortado', valido.subarray(0, valido.length - 20)],
    ['sin IEND', armarPng(IHDR, IDAT)],
    ['un CRC malo', conCrcMalo],
    ['191 × 192', armarPng(ihdr(191, LADO), idat(filas(191 * 3)), IEND)],
    ['192 × 191', armarPng(ihdr(LADO, 191), idat(filas(LADO * 3, 191)), IEND)],
    ['uno de 512', pngLiso(512)],
    ['entrelazado', armarPng(ihdr(LADO, LADO, { entrelazado: 1 }), IDAT, IEND)],
    ['profundidad que la norma no admite', armarPng(ihdr(LADO, LADO, { bits: 4 }), IDAT, IEND)],
    ['tipo de color inexistente', armarPng(ihdr(LADO, LADO, { color: 5 }), IDAT, IEND)],
    ['sin IHDR al comienzo', armarPng(IDAT, IHDR, IEND)],
    ['dos IHDR', armarPng(IHDR, IHDR, IDAT, IEND)],
    ['sin IDAT', armarPng(IHDR, IEND)],
    ['de paleta sin PLTE', armarPng(paleta, idat(filas(LADO / 8)), IEND)],
    [
      'un texto oculto dentro de sRGB',
      armarPng(IHDR, parte('sRGB', Buffer.from('dato oculto')), IDAT, IEND),
    ],
    ['datos dentro de IEND', armarPng(IHDR, IDAT, parte('IEND', Buffer.from('oculto')))],
    ['un IDAT que no es zlib', armarPng(IHDR, parte('IDAT', Buffer.from('nada')), IEND)],
    [
      'datos ocultos después de los píxeles',
      armarPng(IHDR, IDAT, parte('IDAT', Buffer.from('oculto')), IEND),
    ],
    ['un IDAT más corto', armarPng(IHDR, idat(filas(LADO * 3, LADO - 1)), IEND)],
    ['un IDAT que se infla de más', armarPng(IHDR, idat(filas(LADO * 3, LADO + 1)), IEND)],
    ['un IDAT que se infla a 200 MB', armarPng(IHDR, idat(Buffer.alloc(200_000_000)), IEND)],
  ])('rechaza %s', (_caso, datos) => {
    expect(limpiarPng(datos, LADO)).toBeNull();
  });
});
