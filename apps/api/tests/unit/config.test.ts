import { describe, expect, it } from 'vitest';
import { cargarConfig, ErrorConfiguracion } from '../../src/config/env.js';

describe('cargarConfig', () => {
  it('usa valores por defecto seguros cuando no hay variables', () => {
    expect(cargarConfig({})).toEqual({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      LOG_LEVEL: 'info',
    });
  });

  it('convierte PORT a número', () => {
    expect(cargarConfig({ PORT: '8080' }).PORT).toBe(8080);
  });

  it.each([['0'], ['70000'], ['abc'], ['']])(
    'rechaza PORT=%j con un mensaje que nombra la variable',
    (valor) => {
      expect(() => cargarConfig({ PORT: valor })).toThrow(ErrorConfiguracion);
      expect(() => cargarConfig({ PORT: valor })).toThrow(/PORT/);
    },
  );

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => cargarConfig({ NODE_ENV: 'produccion' })).toThrow(/NODE_ENV/);
  });
});
