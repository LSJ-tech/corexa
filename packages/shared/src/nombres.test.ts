import { describe, expect, it } from 'vitest';
import { normalizarNombre } from './nombres.js';

describe('normalizarNombre', () => {
  it('ignora mayúsculas, tildes y espacios repetidos o en los bordes', () => {
    expect(normalizarNombre('  JOSÉ   Andrés ')).toBe('jose andres');
    expect(normalizarNombre('jose andres')).toBe('jose andres');
  });

  it('distingue nombres distintos', () => {
    expect(normalizarNombre('Ana María')).not.toBe(normalizarNombre('Anamaría'));
  });
});
