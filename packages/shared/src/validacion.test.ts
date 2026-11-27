import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configurarValidacion } from './validacion.js';

describe('configurarValidacion', () => {
  it('entrega los mensajes de validación en español', () => {
    configurarValidacion();

    const resultado = z.object({ nombre: z.string() }).safeParse({ nombre: 25 });

    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues[0]?.message).toMatch(/se esperaba/i);
  });

  it('se puede llamar más de una vez sin efectos', () => {
    expect(() => {
      configurarValidacion();
      configurarValidacion();
    }).not.toThrow();
  });
});
