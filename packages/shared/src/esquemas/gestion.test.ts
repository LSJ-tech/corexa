import { describe, expect, it } from 'vitest';
import {
  esquemaCrearSocio,
  esquemaEditarGimnasio,
  esquemaEditarSocio,
  esquemaFiltrosMorosos,
  esquemaFiltrosSocios,
  esquemaGimnasioEditado,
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

describe('esquemaCrearSocio: primer pago', () => {
  const base = {
    rut: '12345678-5',
    nombre: 'Claudio',
    apellido: 'Bahamondes',
    telefono: '+56911112222',
    aceptaWhatsapp: false,
    aceptaCorreo: false,
  };
  const membresia = { planId: '019a0000-0000-7000-8000-000000000001', inicio: '2026-12-08' };

  it('es opcional: sin él, el periodo se da por pagado', () => {
    expect(esquemaCrearSocio.safeParse({ ...base, membresia }).success).toBe(true);
  });

  it('acepta monto, medio y una referencia en blanco como ninguna', () => {
    const primerPago = { monto: 25000, medio: 'efectivo', referencia: '  ' };
    const resultado = esquemaCrearSocio.parse({ ...base, membresia: { ...membresia, primerPago } });
    expect(resultado.membresia.primerPago).toEqual({
      monto: 25000,
      medio: 'efectivo',
      referencia: null,
    });
  });

  it.each([
    ['monto cero', { monto: 0, medio: 'efectivo' }],
    ['medio desconocido', { monto: 25000, medio: 'cheque' }],
    ['campo de más', { monto: 25000, medio: 'efectivo', fechaPago: '2026-12-08' }],
  ])('rechaza %s', (_caso, primerPago) => {
    expect(
      esquemaCrearSocio.safeParse({ ...base, membresia: { ...membresia, primerPago } }).success,
    ).toBe(false);
  });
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

describe('editar un gimnasio', () => {
  const datos = { nombre: 'Gimnasio de ejemplo', telefono: '+56221234567', rut: null };

  it('el administrador es opcional', () => {
    expect(esquemaEditarGimnasio.parse(datos)).not.toHaveProperty('admin');
  });

  it('la respuesta admite un gimnasio sin administrador', () => {
    const gimnasio = {
      ...datos,
      id: '019a0000-0000-7000-8000-000000000001',
      activo: false,
      diasAviso: 3,
      diasGracia: 5,
      creadoEn: '2026-12-28T12:00:00.000Z',
    };
    const respuesta = { gimnasio, admin: null, passwordTemporal: null, correo: null };
    expect(esquemaGimnasioEditado.parse(respuesta).admin).toBeNull();
  });
});

describe('filtro Edad de socios', () => {
  it.each(['menor', 'mayor', 'sin_fecha'])('acepta %s', (edad) => {
    expect(esquemaFiltrosSocios.parse({ edad }).edad).toBe(edad);
  });

  it('es opcional y rechaza lo desconocido', () => {
    expect(esquemaFiltrosSocios.parse({}).edad).toBeUndefined();
    expect(esquemaFiltrosSocios.safeParse({ edad: 'adulto' }).success).toBe(false);
  });
});
