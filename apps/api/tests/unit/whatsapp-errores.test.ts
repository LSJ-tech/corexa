import { describe, expect, it } from 'vitest';
import {
  clasificarErrorMeta,
  ErrorProveedorWhatsapp,
  type TipoErrorMeta,
} from '../../src/modules/whatsapp/errores.js';

const TABLA: [TipoErrorMeta, number[]][] = [
  ['socio', [131026, 131049]],
  ['ritmo', [4, 130429, 131056, 80007]],
  ['cuenta', [131042, 190, 131031, 368, 131048]],
  ['mensaje', [132001, 132015, 132016]],
];

describe('clasificarErrorMeta', () => {
  it.each(TABLA.flatMap(([tipo, codigos]) => codigos.map((codigo) => [codigo, tipo] as const)))(
    'el código %i es de %s, con cualquier estado HTTP',
    (codigo, tipo) => {
      for (const estado of [200, 400, 401, 429, 500, null]) {
        expect(clasificarErrorMeta(estado, codigo)).toBe(tipo);
      }
    },
  );

  it('un 429 es de ritmo aunque el código no se conozca', () => {
    expect(clasificarErrorMeta(429, null)).toBe('ritmo');
    expect(clasificarErrorMeta(429, 999_999)).toBe('ritmo');
  });

  it.each([[null], [500], [503], [200]])('estado %s sin código conocido es dudoso', (estado) => {
    expect(clasificarErrorMeta(estado, null)).toBe('dudoso');
    expect(clasificarErrorMeta(estado, 999_999)).toBe('dudoso');
  });

  it.each([[400], [401], [403], [404]])('un %i con código desconocido es rechazado', (estado) => {
    expect(clasificarErrorMeta(estado, 999_999)).toBe('rechazado');
    expect(clasificarErrorMeta(estado, null)).toBe('rechazado');
  });
});

describe('ErrorProveedorWhatsapp', () => {
  it('lleva un motivo fijo y solo el código numérico', () => {
    const error = new ErrorProveedorWhatsapp('cuenta', 131042);
    expect(error).toMatchObject({
      tipo: 'cuenta',
      codigo: 131042,
      message: 'La cuenta de WhatsApp tiene un problema (131042)',
    });
    expect(new ErrorProveedorWhatsapp('dudoso', null).message).toBe(
      'WhatsApp no dio una respuesta clara',
    );
  });
});
