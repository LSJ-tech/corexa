import { describe, expect, it } from 'vitest';
import { calcularEstadoCobranza } from './cobranza.js';
import { parsearFechaISO, sumarDias, type FechaISO } from './fechas.js';

const HOY = parsearFechaISO('2026-11-26') as FechaISO;
const config = { diasAviso: 3, diasGracia: 5 };

function estado(diasHastaVencimiento: number, estadoMembresia: 'activa' | 'congelada' = 'activa') {
  return calcularEstadoCobranza({
    vencimiento: sumarDias(HOY, diasHastaVencimiento),
    hoy: HOY,
    estadoMembresia,
    ...config,
  });
}

describe('calcularEstadoCobranza (CLAUDE.md, sección 9)', () => {
  it.each([
    [60, 'al_dia'],
    [4, 'al_dia'], // d = dias_aviso + 1
    [3, 'por_vencer'], // d = dias_aviso
    [1, 'por_vencer'],
    [0, 'por_vencer'], // el plan vale hasta el final del día de vencimiento
    [-1, 'vencido'], // desde el día siguiente al vencimiento
    [-5, 'vencido'], // d = -dias_gracia
    [-6, 'moroso'], // d = -(dias_gracia + 1)
    [-40, 'moroso'],
  ])('con d = %d el estado es %s', (d, esperado) => {
    expect(estado(d)).toBe(esperado);
  });

  it('una membresía congelada es "congelado" sin importar la fecha', () => {
    expect(estado(60, 'congelada')).toBe('congelado');
    expect(estado(0, 'congelada')).toBe('congelado');
    expect(estado(-40, 'congelada')).toBe('congelado');
  });

  it('una membresía terminada no tiene estado de cobranza', () => {
    expect(
      calcularEstadoCobranza({
        vencimiento: HOY,
        hoy: HOY,
        estadoMembresia: 'terminada',
        ...config,
      }),
    ).toBeNull();
  });

  it('con 0 días de gracia, el día siguiente al vencimiento ya es moroso', () => {
    expect(
      calcularEstadoCobranza({
        vencimiento: sumarDias(HOY, -1),
        hoy: HOY,
        estadoMembresia: 'activa',
        diasAviso: 3,
        diasGracia: 0,
      }),
    ).toBe('moroso');
  });

  it('usa la configuración de cada gimnasio', () => {
    const otroGimnasio = { diasAviso: 7, diasGracia: 10 };
    const conConfig = (d: number) =>
      calcularEstadoCobranza({
        vencimiento: sumarDias(HOY, d),
        hoy: HOY,
        estadoMembresia: 'activa',
        ...otroGimnasio,
      });
    expect(conConfig(7)).toBe('por_vencer');
    expect(conConfig(8)).toBe('al_dia');
    expect(conConfig(-10)).toBe('vencido');
    expect(conConfig(-11)).toBe('moroso');
  });

  it.each([
    [{ diasAviso: -1, diasGracia: 5 }],
    [{ diasAviso: 3, diasGracia: -1 }],
    [{ diasAviso: 1.5, diasGracia: 5 }],
  ])('rechaza una configuración inválida (%j)', (configuracion) => {
    expect(() =>
      calcularEstadoCobranza({
        vencimiento: HOY,
        hoy: HOY,
        estadoMembresia: 'activa',
        ...configuracion,
      }),
    ).toThrow(RangeError);
  });
});
