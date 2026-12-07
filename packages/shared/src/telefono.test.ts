import { describe, expect, it } from 'vitest';
import { esCelular, formatearTelefono, normalizarTelefono, textoTelefono } from './telefono.js';

describe('normalizarTelefono', () => {
  it.each([
    ['+56 9 1234 5678', '+56912345678'],
    ['+56912345678', '+56912345678'],
    ['56912345678', '+56912345678'],
    ['0056912345678', '+56912345678'],
    ['912345678', '+56912345678'],
    ['9 1234 5678', '+56912345678'],
    ['(+56) 9-1234-5678', '+56912345678'],
    ['+56 9.1234.5678', '+56912345678'],
    ['+56 2 2123 4567', '+56221234567'],
    ['221234567', '+56221234567'],
    ['+56 32 212 3456', '+56322123456'],
  ])('normaliza %j como %j', (entrada, esperado) => {
    expect(normalizarTelefono(entrada)).toBe(esperado);
  });

  it.each([
    ['vacío', ''],
    ['muy corto', '12345678'],
    ['muy largo', '+569123456789'],
    ['número de 8 dígitos antiguo', '09 1234 567'],
    ['código de otro país', '+54 9 11 1234 5678'],
    ['empieza con 1', '+56 1 2345 6789'],
    ['número especial 800', '800 123 456'],
    ['letras', '+56 9 1234 ABCD'],
    ['signo + en medio', '56+912345678'],
  ])('rechaza un teléfono %s (%j)', (_motivo, entrada) => {
    expect(normalizarTelefono(entrada)).toBeNull();
  });
});

describe('esCelular', () => {
  it('distingue celulares de teléfonos fijos', () => {
    expect(esCelular(normalizarTelefono('9 1234 5678') ?? '')).toBe(true);
    expect(esCelular(normalizarTelefono('2 2123 4567') ?? '')).toBe(false);
    expect(esCelular('no es un teléfono')).toBe(false);
  });
});

describe('formatearTelefono', () => {
  it('agrupa los dígitos para leerlos fácil', () => {
    expect(formatearTelefono('+56912345678')).toBe('+56 9 1234 5678');
    expect(formatearTelefono('+56221234567')).toBe('+56 2 2123 4567');
    expect(formatearTelefono('+56322123456')).toBe('+56 32 212 3456');
  });
});

describe('textoTelefono', () => {
  it('dice cuando no hay teléfono', () => {
    expect(textoTelefono(null)).toBe('Sin teléfono');
    expect(textoTelefono('+56912345678')).toBe('+56 9 1234 5678');
  });
});
