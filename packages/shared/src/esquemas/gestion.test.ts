import { describe, expect, it } from 'vitest';
import {
  esquemaCrearSocio,
  esquemaEditarSocio,
  esquemaFiltrosMorosos,
  esquemaFiltrosSocios,
  esquemaPlanEntrada,
  MAXIMO_PAGINA,
} from './gestion.js';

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

describe('mayúscula inicial al guardar', () => {
  const socio = {
    rut: '12345678-5',
    nombre: 'MARÍA JOSÉ',
    apellido: 'de la fuente',
    telefono: '+56911112222',
    aceptaWhatsapp: false,
    aceptaCorreo: false,
  };

  it('en un socio nuevo', () => {
    const membresia = { planId: '019a0000-0000-7000-8000-000000000001', inicio: '2026-12-07' };
    expect(esquemaCrearSocio.parse({ ...socio, membresia })).toMatchObject({
      nombre: 'María José',
      apellido: 'De la Fuente',
    });
  });

  it('al editar un socio', () => {
    expect(esquemaEditarSocio.parse({ ...socio, activo: true })).toMatchObject({
      nombre: 'María José',
      apellido: 'De la Fuente',
    });
  });

  it('en un plan, respetando las siglas', () => {
    const plan = { nombre: 'pase VIP', precio: 5000, duracionDias: 1 };
    expect(esquemaPlanEntrada.parse(plan).nombre).toBe('Pase VIP');
  });
});
