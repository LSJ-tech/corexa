import { describe, expect, it } from 'vitest';
import { esquemaCodigoSocio } from './asistencia.js';
import { esquemaCarnet } from './carnet.js';

const persona = { gimnasio: 'Gimnasio Ejemplo', nombre: 'Ana' };

describe('esquemaCarnet', () => {
  it('admite las tres respuestas', () => {
    const casos = [
      { tipo: 'no_disponible' },
      { tipo: 'recepcion', ...persona, conLogo: false },
      { tipo: 'carnet', ...persona, contenido: 'CXA1:abc', plan: null, pagar: null, conLogo: true },
      {
        tipo: 'carnet',
        ...persona,
        contenido: 'CXA1:abc',
        plan: { estado: 'vencido', vencimiento: '2027-01-15' },
        pagar: 'https://app.example.com/pagar/abc',
        conLogo: false,
      },
    ];
    for (const caso of casos) expect(esquemaCarnet.parse(caso)).toEqual(caso);
  });

  it('descarta lo que no es parte de la respuesta', () => {
    expect(
      esquemaCarnet.parse({ tipo: 'recepcion', ...persona, contenido: 'CXA1:abc', rut: '1-9' }),
    ).toEqual({ tipo: 'recepcion', ...persona, conLogo: false });
  });

  it('sin decir si hay logo (una API anterior) queda en false', () => {
    const carnet = { tipo: 'carnet', ...persona, contenido: 'CXA1:abc', plan: null, pagar: null };

    expect(esquemaCarnet.parse(carnet)).toEqual({ ...carnet, conLogo: false });
  });

  it('rechaza un estado de plan que no existe', () => {
    expect(
      esquemaCarnet.safeParse({
        tipo: 'carnet',
        ...persona,
        contenido: 'CXA1:abc',
        plan: { estado: 'moroso', vencimiento: '2027-01-15' },
        pagar: null,
      }).success,
    ).toBe(false);
  });
});

describe('esquemaCodigoSocio', () => {
  it('sin enlace del carnet (una API anterior) queda en null', () => {
    const codigo = {
      contenido: 'CXA1:abc',
      nombre: 'Ana',
      apellido: 'Prueba',
      gimnasio: 'Gimnasio Ejemplo',
      enviadoEn: null,
    };
    expect(esquemaCodigoSocio.parse(codigo)).toEqual({ ...codigo, enlaceCarnet: null });
  });
});
