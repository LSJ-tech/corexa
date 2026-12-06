import { parsearFechaISO, type FechaISO } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import { calcularReactivacion } from '../../src/modules/socios/acciones-membresia.js';

const f = (texto: string): FechaISO => {
  const fecha = parsearFechaISO(texto);
  if (fecha === null) throw new Error(`Fecha inválida: ${texto}`);
  return fecha;
};

describe('calcularReactivacion', () => {
  it('cuenta los días congelados hasta hoy y corre el vencimiento', () => {
    expect(
      calcularReactivacion(
        { vencimiento: f('2026-12-20'), congeladaDesde: f('2026-12-01') },
        f('2026-12-11'),
      ),
    ).toEqual({ dias: 10, vencimientoAntes: f('2026-12-20'), vencimientoDespues: f('2026-12-30') });
  });

  it('sin fecha de congelamiento no suma días', () => {
    expect(
      calcularReactivacion({ vencimiento: f('2026-12-20'), congeladaDesde: null }, f('2026-12-11')),
    ).toEqual({ dias: 0, vencimientoAntes: f('2026-12-20'), vencimientoDespues: f('2026-12-20') });
  });

  it('una fecha de congelamiento futura no resta días', () => {
    expect(
      calcularReactivacion(
        { vencimiento: f('2026-12-20'), congeladaDesde: f('2026-12-15') },
        f('2026-12-11'),
      ),
    ).toEqual({ dias: 0, vencimientoAntes: f('2026-12-20'), vencimientoDespues: f('2026-12-20') });
  });
});
