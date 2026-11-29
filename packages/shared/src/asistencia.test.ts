import { describe, expect, it } from 'vitest';
import {
  alertaDeIngreso,
  codigoDeQr,
  contenidoQr,
  esCodigoCartel,
  mensajeCartel,
  ORIGENES_ASISTENCIA,
} from './asistencia.js';
import { esquemaMarcarCartel } from './esquemas/asistencia.js';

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

describe('cartel de ingreso', () => {
  it.each([CODIGO, 'abcdefghijklmnopqrstuv'])('acepta el código %s', (codigo) => {
    expect(esCodigoCartel(codigo)).toBe(true);
  });

  it.each(['', CODIGO.slice(1), `${CODIGO}x`, `${CODIGO.slice(1)}/`])('rechaza %j', (codigo) => {
    expect(esCodigoCartel(codigo)).toBe(false);
  });

  it('la respuesta es única y no dice si el RUT es de un socio', () => {
    expect(mensajeCartel('Gimnasio Cosmos')).toBe(
      'Listo. Si estás inscrito en Gimnasio Cosmos, tu ingreso quedó registrado.',
    );
  });

  it('acepta el RUT con puntos y lo normaliza', () => {
    expect(esquemaMarcarCartel.parse({ rut: '12.345.678-5' }).rut).toBe('12345678-5');
    expect(esquemaMarcarCartel.safeParse({ rut: '12.345.678-9' }).success).toBe(false);
  });

  it('el cartel es un origen de asistencia', () => {
    expect(ORIGENES_ASISTENCIA).toContain('cartel');
  });
});
