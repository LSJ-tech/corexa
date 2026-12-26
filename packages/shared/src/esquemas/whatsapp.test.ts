import { describe, expect, it } from 'vitest';
import {
  esquemaEncenderWhatsapp,
  esquemaPruebaWhatsapp,
  esquemaVueltaWhatsapp,
} from './whatsapp.js';

const VUELTA = { state: 'abc', code: 'codigo', wabaId: '1234', phoneNumberId: '5678' };

describe('esquemaVueltaWhatsapp', () => {
  it('acepta lo que entrega la ventana de Meta', () => {
    expect(esquemaVueltaWhatsapp.parse(VUELTA)).toEqual(VUELTA);
  });

  it.each([
    { wabaId: '../x' },
    { phoneNumberId: '' },
    { phoneNumberId: '1'.repeat(31) },
    { code: '' },
    { state: '' },
    { otro: 1 },
  ])('rechaza %o', (cambio) => {
    expect(esquemaVueltaWhatsapp.safeParse({ ...VUELTA, ...cambio }).success).toBe(false);
  });
});

describe('esquemaPruebaWhatsapp', () => {
  it('normaliza el celular', () => {
    expect(esquemaPruebaWhatsapp.parse({ celular: '9 8765 4321' })).toEqual({
      celular: '+56987654321',
    });
  });

  it.each(['+56 2 2123 4567', '123', ''])('rechaza "%s"', (celular) => {
    expect(esquemaPruebaWhatsapp.safeParse({ celular }).success).toBe(false);
  });
});

describe('esquemaEncenderWhatsapp', () => {
  it('solo admite el interruptor', () => {
    expect(esquemaEncenderWhatsapp.parse({ encendida: true })).toEqual({ encendida: true });
    expect(esquemaEncenderWhatsapp.safeParse({ encendido: true }).success).toBe(false);
  });
});
