import { describe, expect, it } from 'vitest';
import type { FechaISO } from './fechas.js';
import {
  diaDe,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarMeses,
  sumarMesesConDia,
  variacionPorcentual,
  diasVisitadosEnLaSemana,
  lunesDe,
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

describe('meses conservando el día', () => {
  it('recorta al último día del mes y cruza años en ambos sentidos', () => {
    expect(sumarMesesConDia(f('2027-01-31'), 1, 31)).toBe('2027-02-28');
    expect(sumarMesesConDia(f('2027-02-28'), 1, 31)).toBe('2027-03-31');
    expect(sumarMesesConDia(f('2027-01-15'), -3, 15)).toBe('2026-10-15');
    expect(sumarMesesConDia(f('2026-12-01'), 14, 29)).toBe('2028-02-29');
  });

  it('lee el día de una fecha', () => {
    expect(diaDe(f('2027-03-05'))).toBe(5);
  });
});

describe('semana de lunes a domingo', () => {
  it('encuentra el lunes de cualquier día, aunque cambie el mes o el año', () => {
    expect(lunesDe(f('2026-11-30'))).toBe(f('2026-11-30'));
    expect(lunesDe(f('2026-12-06'))).toBe(f('2026-11-30'));
    expect(lunesDe(f('2027-01-01'))).toBe(f('2026-12-28'));
  });

  it('cuenta días distintos de la semana en curso y no los ingresos', () => {
    const fechas = [
      f('2026-12-01'),
      f('2026-12-01'),
      f('2026-11-30'),
      f('2026-11-29'),
      f('2026-12-07'),
    ];
    expect(diasVisitadosEnLaSemana(fechas, f('2026-12-03'))).toBe(2);
    expect(diasVisitadosEnLaSemana([], f('2026-12-03'))).toBe(0);
  });
});
