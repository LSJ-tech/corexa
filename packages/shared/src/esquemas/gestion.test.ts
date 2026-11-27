import { describe, expect, it } from 'vitest';
import { esquemaFiltrosMorosos, esquemaFiltrosSocios, MAXIMO_PAGINA } from './gestion.js';

describe.each([
  ['morosos', esquemaFiltrosMorosos],
  ['socios', esquemaFiltrosSocios],
])('paginación de %s', (_nombre, esquema) => {
  it('acepta hasta la página máxima', () => {
    expect(esquema.parse({ pagina: String(MAXIMO_PAGINA) }).pagina).toBe(MAXIMO_PAGINA);
  });

  it.each([String(MAXIMO_PAGINA + 1), '999999999999999999', '1e300'])(
    'rechaza la página %s, que podría desbordar el OFFSET',
    (pagina) => {
      expect(esquema.safeParse({ pagina }).success).toBe(false);
    },
  );
});
