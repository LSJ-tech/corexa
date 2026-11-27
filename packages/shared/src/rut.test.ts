import { describe, expect, it } from 'vitest';
import {
  calcularDigitoVerificador,
  esRutValido,
  formatearRut,
  mismoRut,
  normalizarRut,
} from './rut.js';

describe('calcularDigitoVerificador', () => {
  it.each([
    ['12345678', '5'],
    ['11111111', '1'],
    ['22222222', '2'],
    ['10000000', '8'],
    ['40000000', 'K'],
    ['6', 'K'],
    ['31', '0'],
  ])('el cuerpo %s tiene dígito %s', (cuerpo, digito) => {
    expect(calcularDigitoVerificador(cuerpo)).toBe(digito);
  });
});

describe('normalizarRut', () => {
  it.each([
    ['12.345.678-5', '12345678-5'],
    ['12345678-5', '12345678-5'],
    ['123456785', '12345678-5'],
    ['  12.345.678-5  ', '12345678-5'],
    ['12 345 678 5', '12345678-5'],
    ['40.000.000-k', '40000000-K'],
    ['40000000K', '40000000-K'],
    ['6-k', '6-K'],
    ['31-0', '31-0'],
    ['0012.345.678-5', '12345678-5'],
  ])('normaliza %j como %j', (entrada, esperado) => {
    expect(normalizarRut(entrada)).toBe(esperado);
  });

  it.each([
    ['dígito incorrecto', '12.345.678-9'],
    ['K donde corresponde número', '12.345.678-K'],
    ['vacío', ''],
    ['solo dígito', '5'],
    ['cuerpo cero', '0-0'],
    ['letras en el cuerpo', '12.34A.678-5'],
    ['demasiado largo', '123.456.789-0'],
    ['caracteres extraños', '12,345,678-5'],
    ['dos guiones', '12-345-678-5'],
  ])('rechaza un RUT con %s (%j)', (_motivo, entrada) => {
    expect(normalizarRut(entrada)).toBeNull();
    expect(esRutValido(entrada)).toBe(false);
  });
});

describe('formatearRut', () => {
  it('muestra el RUT con puntos y guion', () => {
    expect(formatearRut(normalizarRut('123456785') ?? '')).toBe('12.345.678-5');
    expect(formatearRut(normalizarRut('6k') ?? '')).toBe('6-K');
    expect(formatearRut(normalizarRut('1.234.567-4') ?? '')).toBe('1.234.567-4');
  });
});

describe('mismoRut', () => {
  it('compara sin depender del formato', () => {
    expect(mismoRut('12.345.678-5', '123456785')).toBe(true);
    expect(mismoRut('40.000.000-K', '40000000k')).toBe(true);
    expect(mismoRut('12.345.678-5', '11.111.111-1')).toBe(false);
  });

  it('nunca considera iguales dos RUT inválidos', () => {
    expect(mismoRut('abc', 'abc')).toBe(false);
  });
});
