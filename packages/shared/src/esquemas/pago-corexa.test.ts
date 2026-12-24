import { describe, expect, it } from 'vitest';
import { esquemaRevisionPagoCorexa } from './pago-corexa.js';

describe('esquemaRevisionPagoCorexa', () => {
  it('sin `consultado` (la API anterior) lo da por consultado', () => {
    expect(esquemaRevisionPagoCorexa.parse({ estado: 'confirmando' })).toEqual({
      estado: 'confirmando',
      consultado: true,
    });
  });

  it('respeta que no se pudo consultar', () => {
    expect(
      esquemaRevisionPagoCorexa.parse({ estado: 'confirmando', consultado: false }).consultado,
    ).toBe(false);
  });
});
