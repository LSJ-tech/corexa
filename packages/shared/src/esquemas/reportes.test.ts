import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FechaISO } from '../fechas.js';
import { esquemaMesInforme, mesesDeInforme } from './reportes.js';

const vale = (mes: unknown) => esquemaMesInforme.safeParse({ mes }).success;

describe('mes del informe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('acepta desde 2020-01 hasta el mes en curso', () => {
    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
    expect(vale('2026-12')).toBe(true);
    expect(vale('2020-01')).toBe(true);
    expect(vale('2027-01')).toBe(false);
    expect(vale('2019-12')).toBe(false);
  });

  it('el mes en curso es el de Chile, no el de UTC', () => {
    // 31 de diciembre a las 22:00 en Chile: en UTC ya es enero.
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    expect(vale('2026-12')).toBe(true);
    expect(vale('2027-01')).toBe(false);
  });

  it.each([['2026-13'], ['2026-00'], ['2026-1'], ['2026-12-01'], [''], [undefined], [202612]])(
    'rechaza %s',
    (mes) => {
      vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
      expect(vale(mes)).toBe(false);
    },
  );

  it('rechaza un campo de más', () => {
    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
    expect(esquemaMesInforme.safeParse({ mes: '2026-12', gimnasioId: 'x' }).success).toBe(false);
  });

  it('ofrece 24 meses, del actual hacia atrás', () => {
    const meses = mesesDeInforme('2027-01-05' as FechaISO);
    expect(meses).toHaveLength(24);
    expect(meses.slice(0, 2)).toEqual(['2027-01', '2026-12']);
    expect(meses.at(-1)).toBe('2025-02');
  });
});
