import { describe, expect, it } from 'vitest';
import { alertaDeIngreso, codigoDeQr, contenidoQr } from './asistencia.js';

const CODIGO = 'AbCdEfGhIjKlMnOpQr_-12';

describe('contenido del QR', () => {
  it('lleva el prefijo y se vuelve a leer igual', () => {
    expect(contenidoQr(CODIGO)).toBe(`CXA1:${CODIGO}`);
    expect(codigoDeQr(`CXA1:${CODIGO}`)).toBe(CODIGO);
  });

  it.each([
    '',
    CODIGO,
    `CXA2:${CODIGO}`,
    `CXA1:${CODIGO.slice(1)}`,
    `CXA1:${CODIGO}x`,
    `CXA1:${CODIGO.slice(1)}=`,
    'https://example.com/otro-qr',
  ])('rechaza %j', (texto) => {
    expect(codigoDeQr(texto)).toBeNull();
  });
});

describe('alerta de un ingreso', () => {
  it.each([
    ['al_dia', null],
    ['por_vencer', null],
    ['vencido', 'con_deuda'],
    ['moroso', 'con_deuda'],
    ['congelado', 'congelado'],
    [null, 'sin_plan'],
  ] as const)('socio activo %s → %s', (estadoCobranza, alerta) => {
    expect(alertaDeIngreso({ estadoCobranza, activo: true })).toBe(alerta);
  });

  it('inactivo prevalece sobre cualquier estado', () => {
    expect(alertaDeIngreso({ estadoCobranza: 'al_dia', activo: false })).toBe('inactivo');
  });
});
