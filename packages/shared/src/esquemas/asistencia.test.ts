import { describe, expect, it } from 'vitest';
import { esquemaCambiarCodigo } from './asistencia.js';

describe('esquemaCambiarCodigo', () => {
  it('sin alcance cambia el QR y el enlace, como antes', () => {
    expect(esquemaCambiarCodigo.parse({})).toEqual({ alcance: 'qr_y_enlace' });
  });

  it('admite los dos alcances y rechaza otro', () => {
    for (const alcance of ['qr', 'qr_y_enlace']) {
      expect(esquemaCambiarCodigo.parse({ alcance })).toEqual({ alcance });
    }
    expect(esquemaCambiarCodigo.safeParse({ alcance: 'enlace' }).success).toBe(false);
  });
});
