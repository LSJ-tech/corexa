import { describe, expect, it } from 'vitest';
import type { FechaISO } from './fechas.js';
import {
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarMeses,
  variacionPorcentual,
} from './periodos.js';

const f = (texto: string) => texto as FechaISO;

describe('periodos', () => {
  it('primer día del mes', () => {
    expect(primerDiaDelMes(f('2026-11-27'))).toBe('2026-11-01');
  });

  it('suma meses al primer día, cruzando años', () => {
    expect(sumarMeses(f('2026-01-15'), -1)).toBe('2025-12-01');
    expect(sumarMeses(f('2026-11-27'), -5)).toBe('2026-06-01');
    expect(sumarMeses(f('2026-12-31'), 1)).toBe('2027-01-01');
  });

  it('el mismo día del mes anterior, recortado si ese mes es más corto', () => {
    expect(mismoDiaDelMesAnterior(f('2026-11-27'))).toBe('2026-10-27');
    expect(mismoDiaDelMesAnterior(f('2026-03-31'))).toBe('2026-02-28');
    expect(mismoDiaDelMesAnterior(f('2028-03-30'))).toBe('2028-02-29');
    expect(mismoDiaDelMesAnterior(f('2026-01-05'))).toBe('2025-12-05');
  });

  it('variación con un decimal; sin período anterior no hay porcentaje', () => {
    expect(variacionPorcentual(1084, 1000)).toBe(8.4);
    expect(variacionPorcentual(900, 1000)).toBe(-10);
    expect(variacionPorcentual(500, 0)).toBeNull();
  });
});
