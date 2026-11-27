import { describe, expect, it } from 'vitest';
import { formatearPesos, parsearPesos } from './moneda.js';

describe('formatearPesos', () => {
  it.each([
    [25000, '$25.000'],
    [0, '$0'],
    [5, '$5'],
    [999, '$999'],
    [1000, '$1.000'],
    [1234567, '$1.234.567'],
    [-25000, '-$25.000'],
  ])('formatea %d como %j', (monto, esperado) => {
    expect(formatearPesos(monto)).toBe(esperado);
  });

  it.each([[25000.5], [Number.NaN], [Number.POSITIVE_INFINITY], [2 ** 60]])(
    'rechaza montos que no son pesos enteros (%d)',
    (monto) => {
      expect(() => formatearPesos(monto)).toThrow(RangeError);
    },
  );
});

describe('parsearPesos', () => {
  it.each([
    ['$25.000', 25000],
    ['25.000', 25000],
    ['25000', 25000],
    [' $ 25.000 ', 25000],
    ['$1.234.567', 1234567],
    ['0', 0],
  ])('lee %j como %d', (texto, esperado) => {
    expect(parsearPesos(texto)).toBe(esperado);
  });

  it.each([
    ['con decimales', '25.000,50'],
    ['punto mal ubicado', '25.00'],
    ['negativo', '-25.000'],
    ['vacío', ''],
    ['texto', 'veinte mil'],
    ['demasiado grande', '99999999999999999999'],
  ])('rechaza un monto %s (%j)', (_motivo, texto) => {
    expect(parsearPesos(texto)).toBeNull();
  });
});
