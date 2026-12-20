import { describe, expect, it } from 'vitest';
import {
  DIAS_AVISO_SUBIDA,
  cadaPeriodo,
  DIAS_HOLGURA_CARGO,
  ESTADOS_SUSCRIPCION_COBRO,
  MONTO_MINIMO_SUSCRIPCION,
  rigeDesdeSubida,
} from './cobro-automatico.js';
import type { FechaISO } from './fechas.js';

const f = (texto: string) => texto as FechaISO;

describe('rigeDesdeSubida', () => {
  it('con aviso a menos de 7 días del cargo, rige en el cargo siguiente', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-03-08'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 1,
      diaPago: 10,
    });
    expect(rige).toBe('2027-04-10');
  });

  it('con aviso a más de 7 días del cargo, rige en ese cargo', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-03-01'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 1,
      diaPago: 10,
    });
    expect(rige).toBe('2027-03-10');
  });

  it('con aviso justo 7 días antes, rige en ese cargo', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-03-03'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 1,
      diaPago: 10,
    });
    expect(rige).toBe('2027-03-10');
  });

  it('con día de pago 31 cae el último día del mes más corto', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-01-28'),
      proximoCargo: f('2027-01-31'),
      periodoMeses: 1,
      diaPago: 31,
    });
    expect(rige).toBe('2027-02-28');
  });

  it('salta de a periodoMeses meses', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-03-08'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 3,
      diaPago: 10,
    });
    expect(rige).toBe('2027-06-10');
    const mas = rigeDesdeSubida({
      aviso: f('2027-06-05'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 3,
      diaPago: 10,
    });
    expect(mas).toBe('2027-09-10');
  });

  it('con aviso anterior al próximo cargo por más de 7 días, no se adelanta', () => {
    const rige = rigeDesdeSubida({
      aviso: f('2027-01-01'),
      proximoCargo: f('2027-03-10'),
      periodoMeses: 1,
      diaPago: 10,
    });
    expect(rige).toBe('2027-03-10');
  });

  it.each([0, -1, 1.5, Number.NaN])('rechaza un periodo de %s meses', (periodoMeses) => {
    expect(() =>
      rigeDesdeSubida({
        aviso: f('2027-03-08'),
        proximoCargo: f('2027-03-10'),
        periodoMeses,
        diaPago: 10,
      }),
    ).toThrow(RangeError);
  });
});

describe('constantes del cobro automático', () => {
  it('fija el aviso de subida, la holgura del cargo y el monto mínimo', () => {
    expect(DIAS_AVISO_SUBIDA).toBe(7);
    expect(DIAS_HOLGURA_CARGO).toBe(3);
    expect(MONTO_MINIMO_SUSCRIPCION).toBe(950);
    expect(ESTADOS_SUSCRIPCION_COBRO).toEqual(['pendiente', 'activa', 'pausada', 'cancelada']);
  });
});

describe('cadaPeriodo', () => {
  it('dice "cada mes" para uno y "cada N meses" para más', () => {
    expect(cadaPeriodo(1)).toBe('cada mes');
    expect(cadaPeriodo(3)).toBe('cada 3 meses');
  });
});
