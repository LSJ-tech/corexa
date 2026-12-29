import { describe, expect, it } from 'vitest';
import { codigoDeQr, contenidoQr } from './asistencia.js';
import {
  ALFABETO_ACTIVACION,
  codigoDeActivacion,
  contenidoActivacion,
  formatearCodigoActivacion,
  LARGO_ACTIVACION,
  normalizarCodigoActivacion,
  tocaRecargar,
} from './tablet.js';

const CODIGO = 'K7QM4XNP';

describe('código de activación de la tablet', () => {
  it('usa 31 caracteres sin los que se confunden', () => {
    expect(ALFABETO_ACTIVACION).toHaveLength(31);
    expect(ALFABETO_ACTIVACION).not.toMatch(/[01ILO]/);
    expect(LARGO_ACTIVACION).toBe(8);
  });

  it.each(['k7qm-4xnp', ' K7QM 4XNP ', 'K7QM4XNP'])('acepta «%s»', (texto) => {
    expect(normalizarCodigoActivacion(texto)).toBe(CODIGO);
  });

  it.each(['K7QM-4XN0', 'K7QM-4XNI', 'K7QM4XN', 'K7QM4XNPQ', ''])('rechaza «%s»', (texto) => {
    expect(normalizarCodigoActivacion(texto)).toBeNull();
  });

  it('se muestra partido en dos', () => {
    expect(formatearCodigoActivacion(CODIGO)).toBe('K7QM-4XNP');
  });

  it('el QR de activación y el del socio no se confunden', () => {
    expect(contenidoActivacion(CODIGO)).toBe('CXT1:K7QM4XNP');
    expect(codigoDeActivacion('CXT1:K7QM4XNP')).toBe(CODIGO);
    expect(codigoDeQr(contenidoActivacion(CODIGO))).toBeNull();
    expect(codigoDeActivacion(contenidoQr('a'.repeat(22)))).toBeNull();
    expect(codigoDeActivacion(CODIGO)).toBeNull();
    expect(codigoDeActivacion('CXT1:K7QM')).toBeNull();
  });
});

describe('cuándo se recarga la tablet', () => {
  const HORA_MS = 3_600_000;
  /** Si toca recargar en ese instante, habiendo cargado la página `horas` antes. */
  const toca = (iso: string, { horas = 12, volvio = false } = {}) => {
    const ahora = new Date(iso);
    return tocaRecargar({
      cargadaEn: new Date(ahora.getTime() - horas * HORA_MS),
      ahora,
      volvio,
    });
  };

  // Chile: UTC-3 en verano (enero) y UTC-4 en invierno (julio).
  it.each([
    ['verano, 03:00', '2027-01-15T06:00:00Z'],
    ['verano, 04:59', '2027-01-15T07:59:00Z'],
    ['invierno, 03:00', '2027-07-15T07:00:00Z'],
    ['invierno, 04:59', '2027-07-15T08:59:00Z'],
  ])('recarga de madrugada (%s)', (_caso, iso) => {
    expect(toca(iso)).toBe(true);
  });

  it.each([
    ['verano, 02:59', '2027-01-15T05:59:00Z'],
    ['verano, 05:00', '2027-01-15T08:00:00Z'],
    ['invierno, 02:59', '2027-07-15T06:59:00Z'],
    ['invierno, 05:00', '2027-07-15T09:00:00Z'],
  ])('fuera de la madrugada no recarga (%s)', (_caso, iso) => {
    expect(toca(iso)).toBe(false);
  });

  it('de día recarga solo al volver a la vista', () => {
    const quinceHoras = '2027-01-15T18:00:00Z';
    expect(toca(quinceHoras)).toBe(false);
    expect(toca(quinceHoras, { volvio: true })).toBe(true);
  });

  it('antes de las 12 horas nunca recarga', () => {
    const casi = 11 + 59 / 60;
    expect(toca('2027-01-15T06:00:00Z', { horas: casi })).toBe(false);
    expect(toca('2027-01-15T18:00:00Z', { horas: casi, volvio: true })).toBe(false);
  });
});
