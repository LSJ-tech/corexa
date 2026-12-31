import { describe, expect, it } from 'vitest';
import { parsearFechaISO, sumarDias, type FechaISO } from './fechas.js';
import { edadEn, esMenorDeEdad, textoEdad, ultimoNacimientoMayor } from './menores.js';

const f = (texto: string): FechaISO => {
  const fecha = parsearFechaISO(texto);
  if (fecha === null) throw new Error(texto);
  return fecha;
};

describe('edadEn', () => {
  it.each([
    ['2011-05-14', '2026-05-13', 14],
    ['2011-05-14', '2026-05-14', 15],
    ['2011-05-14', '2026-05-15', 15],
    ['2011-12-31', '2026-01-01', 14],
    // Un 29 de febrero cumple el 1 de marzo en un año no bisiesto.
    ['2008-02-29', '2026-02-28', 17],
    ['2008-02-29', '2026-03-01', 18],
    ['2008-02-29', '2028-02-29', 20],
    ['2026-05-14', '2026-05-14', 0],
  ])('nacido el %s, el %s tiene %i', (nacimiento, hoy, edad) => {
    expect(edadEn(f(nacimiento), f(hoy))).toBe(edad);
  });
});

describe('esMenorDeEdad', () => {
  it('es menor hasta el día en que cumple 18', () => {
    expect(esMenorDeEdad(f('2008-05-14'), f('2026-05-13'))).toBe(true);
    expect(esMenorDeEdad(f('2008-05-14'), f('2026-05-14'))).toBe(false);
  });

  it('sin fecha no se sabe: no se marca', () => {
    expect(esMenorDeEdad(null, f('2026-05-14'))).toBe(false);
  });
});

describe('ultimoNacimientoMayor', () => {
  it.each([
    ['2026-05-14', '2008-05-14'],
    ['2026-02-28', '2008-02-28'],
    ['2026-03-01', '2008-03-01'],
    ['2028-02-29', '2010-02-28'],
  ])('el %s es %s', (hoy, limite) => {
    expect(ultimoNacimientoMayor(f(hoy))).toBe(limite);
  });

  it('coincide con esMenorDeEdad en cada nacimiento alrededor del límite', () => {
    const dias = [
      '2026-01-01',
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-12-31',
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ].map(f);
    for (const hoy of dias) {
      const limite = ultimoNacimientoMayor(hoy);
      for (let salto = -800; salto <= 800; salto += 1) {
        const nacimiento = sumarDias(limite, salto);
        expect(esMenorDeEdad(nacimiento, hoy), `${nacimiento} el ${hoy}`).toBe(nacimiento > limite);
      }
    }
  });
});

describe('textoEdad', () => {
  it.each([
    ['2011-05-14', '15 años'],
    ['2025-05-14', '1 año'],
    ['2026-01-01', '0 años'],
  ])('nacido el %s: %s', (nacimiento, texto) => {
    expect(textoEdad(f(nacimiento), f('2026-05-14'))).toBe(texto);
  });
});
