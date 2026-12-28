import { describe, expect, it } from 'vitest';
import { mismoTexto, normalizarNombre, tituloDePersona, tituloDePlan } from './nombres.js';

describe('mismoTexto', () => {
  it('no mira mayúsculas, espacios en los bordes ni espacios seguidos', () => {
    expect(mismoTexto('  maría  pérez ', 'María   Pérez')).toBe(true);
    expect(mismoTexto('PEÑA', 'peña')).toBe(true);
  });

  it('sí mira las tildes y las palabras', () => {
    expect(mismoTexto('Maria Perez', 'María Pérez')).toBe(false);
    expect(mismoTexto('MaríaPérez', 'María Pérez')).toBe(false);
  });
});

describe('normalizarNombre', () => {
  it('ignora mayúsculas, tildes y espacios repetidos o en los bordes', () => {
    expect(normalizarNombre('  JOSÉ   Andrés ')).toBe('jose andres');
    expect(normalizarNombre('jose andres')).toBe('jose andres');
  });

  it('distingue nombres distintos', () => {
    expect(normalizarNombre('Ana María')).not.toBe(normalizarNombre('Anamaría'));
  });
});

describe('tituloDePersona', () => {
  it.each([
    ['JUAN PÉREZ', 'Juan Pérez'],
    ['maría', 'María'],
    ['MUÑOZ', 'Muñoz'],
    ['ñandú', 'Ñandú'],
    ['MARÍA DE LOS ÁNGELES', 'María de los Ángeles'],
    ['DE LA FUENTE', 'De la Fuente'],
    ['ORTEGA Y GASSET', 'Ortega y Gasset'],
    ['JEAN-PIERRE', 'Jean-Pierre'],
    ["o'higgins", "O'Higgins"],
    ['J.P.', 'J.P.'],
    ['  ana    maría  ', 'Ana María'],
    ['Juan PABLO', 'Juan Pablo'],
  ])('%s queda %s', (escrito, esperado) => {
    expect(tituloDePersona(escrito)).toBe(esperado);
  });

  it('no toca las palabras que ya mezclan mayúsculas y minúsculas', () => {
    expect(tituloDePersona('McDonald DeLuca')).toBe('McDonald DeLuca');
  });

  it('deja el texto vacío como está', () => {
    expect(tituloDePersona('')).toBe('');
  });

  it('aplicarlo dos veces da lo mismo', () => {
    const una = tituloDePersona('MARÍA DE LOS ÁNGELES');
    expect(tituloDePersona(una)).toBe(una);
  });
});

describe('tituloDePlan', () => {
  it.each([
    ['PLAN ESPECIAL', 'Plan Especial'],
    ['Full estudiante media', 'Full Estudiante Media'],
    ['2x semana', '2x Semana'],
    ['3X SEMANA', '3x Semana'],
    ['plan de 3 meses', 'Plan de 3 Meses'],
    ['Pase VIP', 'Pase VIP'],
    ['pase VIP (mañana)', 'Pase VIP (Mañana)'],
    // Todo en mayúsculas no deja distinguir una sigla: límite conocido y aceptado.
    ['PLAN VIP', 'Plan Vip'],
  ])('%s queda %s', (escrito, esperado) => {
    expect(tituloDePlan(escrito)).toBe(esperado);
    expect(tituloDePlan(esperado)).toBe(esperado);
  });
});
