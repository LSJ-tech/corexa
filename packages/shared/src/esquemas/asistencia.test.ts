import { describe, expect, it } from 'vitest';
import { esquemaActivarTablet, esquemaCambiarCodigo } from './asistencia.js';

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

describe('esquemaActivarTablet', () => {
  it('admite hasta 40 caracteres y ningún campo de más', () => {
    expect(esquemaActivarTablet.safeParse({ codigo: 'k7qm-4xnp' }).success).toBe(true);
    expect(esquemaActivarTablet.safeParse({ codigo: 'x'.repeat(41) }).success).toBe(false);
    expect(esquemaActivarTablet.safeParse({ codigo: 'x', gimnasioId: 'y' }).success).toBe(false);
  });
});
