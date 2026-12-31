import { describe, expect, it } from 'vitest';
import { crearLimiteDeCorreos } from '../../src/modules/autorizaciones/limites.js';

const DIA = 24 * 60 * 60_000;

describe('cupo diario de correos al adulto', () => {
  it('admite 5 por correo de destino, aunque sean de gimnasios distintos', () => {
    const permitir = crearLimiteDeCorreos();
    for (let i = 0; i < 5; i += 1) {
      expect(permitir(`gimnasio-${String(i)}`, 'a@example.com', 0)).toBe(true);
    }
    expect(permitir('otro', 'a@example.com', DIA - 1)).toBe(false);
    expect(permitir('otro', 'b@example.com', 0)).toBe(true);
    expect(permitir('otro', 'a@example.com', DIA)).toBe(true);
  });

  it('admite 100 por gimnasio, y lo rechazado no gasta cupo', () => {
    const permitir = crearLimiteDeCorreos();
    for (let i = 0; i < 100; i += 1) {
      expect(permitir('uno', `p${String(i)}@example.com`, 0)).toBe(true);
    }
    for (let i = 0; i < 10; i += 1) expect(permitir('uno', 'nuevo@example.com', 0)).toBe(false);
    for (let i = 0; i < 5; i += 1) expect(permitir('dos', 'nuevo@example.com', 0)).toBe(true);
    expect(permitir('dos', 'nuevo@example.com', 0)).toBe(false);
  });
});
