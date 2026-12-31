import { describe, expect, it } from 'vitest';
import {
  MESES_MAXIMOS_ADELANTE,
  mesesSinPagar,
  previsionDeAjuste,
  type AjustePedido,
  type MembresiaAjustable,
} from './ajustes-vencimiento.js';
import { esquemaAjustarVencimiento, esquemaCongelar } from './esquemas/gestion.js';
import type { FechaISO } from './fechas.js';

const f = (valor: string) => valor as FechaISO;
const HOY = f('2026-12-30');
const MENSUAL = { duracionDias: 30, duracionMeses: 1 };
const TRIMESTRAL = { duracionDias: 90, duracionMeses: 3 };
const POR_DIAS = { duracionDias: 30, duracionMeses: null };
const CONGELADA = 'La membresía está congelada. Reactívala antes de continuar.';

const membresia = (extra: Partial<MembresiaAjustable> = {}): MembresiaAjustable => ({
  plan: MENSUAL,
  inicio: f('2025-01-15'),
  vencimiento: f('2026-11-30'),
  diaPago: 30,
  congelada: false,
  ...extra,
});

const prever = (ajuste: AjustePedido, extra: Partial<MembresiaAjustable> = {}) =>
  previsionDeAjuste({ hoy: HOY, membresia: membresia(extra), ajuste });
const meses = (cantidad: number, extra: Partial<MembresiaAjustable> = {}) =>
  prever({ tipo: 'meses', meses: cantidad }, extra);
const dias = (desde: string, hasta: string, extra: Partial<MembresiaAjustable> = {}) =>
  prever({ tipo: 'dias', desde: f(desde), hasta: f(hasta) }, { plan: POR_DIAS, ...extra });
const fecha = (vencimiento: string, extra: Partial<MembresiaAjustable> = {}) =>
  prever({ tipo: 'fecha', vencimiento: f(vencimiento) }, extra);

describe('mesesSinPagar', () => {
  it('da el mes que empezó sin pagarse', () => {
    expect(mesesSinPagar(membresia(), HOY)).toEqual([{ desde: '2026-11-30', hasta: '2026-12-30' }]);
  });

  it('da varios, del más antiguo al más nuevo', () => {
    expect(mesesSinPagar(membresia({ vencimiento: f('2026-09-30') }), HOY)).toEqual([
      { desde: '2026-09-30', hasta: '2026-10-30' },
      { desde: '2026-10-30', hasta: '2026-11-30' },
      { desde: '2026-11-30', hasta: '2026-12-30' },
    ]);
  });

  it('en un plan trimestral los meses se cuentan de a uno', () => {
    const m = membresia({ plan: TRIMESTRAL, vencimiento: f('2026-12-25'), diaPago: 25 });
    expect(mesesSinPagar(m, HOY)).toEqual([{ desde: '2026-12-25', hasta: '2027-01-25' }]);
  });

  it.each([
    ['al día', { vencimiento: f('2027-01-15') }],
    ['el mismo día del vencimiento', { vencimiento: HOY }],
    ['con un plan por días', { plan: POR_DIAS }],
    ['congelada', { congelada: true }],
  ])('no hay meses %s', (_caso, extra) => {
    expect(mesesSinPagar(membresia(extra), HOY)).toEqual([]);
  });
});

describe('previsionDeAjuste: no cobrar meses', () => {
  it('no cobrar el único mes deja el vencimiento hoy y sin deuda', () => {
    expect(meses(1)).toEqual({
      ok: true,
      vencimiento: '2026-12-30',
      diaPago: 30,
      dias: 30,
      tramo: { desde: '2026-11-30', hasta: '2026-12-30' },
      periodos: 0,
    });
  });

  it.each([
    [1, '2026-10-30', 2],
    [2, '2026-11-30', 1],
    [3, '2026-12-30', 0],
  ])('de tres meses, no cobrar %i', (cantidad, vencimiento, periodos) => {
    expect(meses(cantidad, { vencimiento: f('2026-09-30') })).toMatchObject({
      ok: true,
      vencimiento,
      periodos,
      tramo: { desde: '2026-09-30', hasta: vencimiento },
    });
  });

  it('conserva el día de pago 31 después de un mes corto', () => {
    expect(meses(1, { diaPago: 31 })).toMatchObject({ vencimiento: '2026-12-31', diaPago: 31 });
  });

  it.each([
    [1, '2026-02-28'],
    [2, '2026-03-31'],
  ])('desde el 31 de enero, no cobrar %i con día de pago 31', (cantidad, vencimiento) => {
    const extra = { vencimiento: f('2026-01-31'), diaPago: 31 };
    expect(meses(cantidad, extra)).toMatchObject({ ok: true, vencimiento, diaPago: 31 });
  });

  it('sin día de pago guardado usa el del vencimiento', () => {
    expect(meses(1, { diaPago: null })).toMatchObject({ diaPago: 30 });
  });

  it.each([
    ['cero meses', 0, {}],
    ['más de los que debe', 4, { vencimiento: f('2026-09-30') }],
    ['una fracción', 1.5, { vencimiento: f('2026-09-30') }],
    ['estando al día', 1, { vencimiento: f('2027-01-15') }],
    ['el mismo día del vencimiento', 1, { vencimiento: HOY }],
    ['en un plan por días', 1, { plan: POR_DIAS }],
  ])('rechaza %s', (_caso, cantidad, extra) => {
    expect(meses(cantidad, extra)).toMatchObject({ ok: false, campo: 'meses' });
  });
});

describe('previsionDeAjuste: no cobrar días', () => {
  it('suma al vencimiento los días del tramo', () => {
    expect(dias('2026-11-30', '2026-12-30')).toEqual({
      ok: true,
      vencimiento: '2026-12-30',
      diaPago: 30,
      dias: 30,
      tramo: { desde: '2026-11-30', hasta: '2026-12-30' },
      periodos: 0,
    });
  });

  it('si no alcanza, sigue debiendo su periodo', () => {
    expect(dias('2026-12-01', '2026-12-11')).toMatchObject({
      vencimiento: '2026-12-10',
      diaPago: 10,
      periodos: 1,
    });
  });

  it.each([
    ['hasta una fecha futura', '2026-12-01', '2026-12-31', {}, 'hasta'],
    ['desde antes del inicio', '2025-01-14', '2026-12-01', {}, 'desde'],
    ['días que ya estaban pagados', '2026-11-29', '2026-12-10', {}, 'desde'],
    ['un tramo de cero días', '2026-12-01', '2026-12-01', {}, 'hasta'],
    ['un tramo al revés', '2026-12-10', '2026-12-01', {}, 'hasta'],
    ['un plan al día', '2026-12-01', '2026-12-10', { vencimiento: f('2027-01-15') }, 'desde'],
    ['un plan por meses', '2026-12-01', '2026-12-10', { plan: MENSUAL }, 'desde'],
  ])('rechaza %s', (_caso, desde, hasta, extra, campo) => {
    expect(dias(desde, hasta, extra)).toMatchObject({ ok: false, campo });
  });
});

describe('previsionDeAjuste: cambiar el vencimiento', () => {
  it('hacia adelante dice los días y el tramo, y cambia el día de pago', () => {
    expect(fecha('2027-01-15')).toEqual({
      ok: true,
      vencimiento: '2027-01-15',
      diaPago: 15,
      dias: 46,
      tramo: { desde: '2026-11-30', hasta: '2027-01-15' },
      periodos: 0,
    });
  });

  it('hacia atrás no deja tramo y cuenta lo que pasará a deber', () => {
    expect(fecha('2026-10-15')).toMatchObject({
      vencimiento: '2026-10-15',
      diaPago: 15,
      dias: -46,
      tramo: null,
      periodos: 3,
    });
  });

  it('la deuda que queda se cuenta con la duración del plan', () => {
    expect(fecha('2026-10-15', { plan: TRIMESTRAL })).toMatchObject({ periodos: 1 });
  });

  it('acepta justo 12 meses después de hoy y rechaza un día más', () => {
    expect(MESES_MAXIMOS_ADELANTE).toBe(12);
    expect(fecha('2027-12-30')).toMatchObject({ ok: true });
    expect(fecha('2027-12-31')).toMatchObject({ ok: false, campo: 'vencimiento' });
  });

  it.each([
    ['la misma fecha', '2026-11-30'],
    ['una fecha anterior al inicio', '2025-01-14'],
  ])('rechaza %s', (_caso, valor) => {
    expect(fecha(valor)).toMatchObject({ ok: false, campo: 'vencimiento' });
  });
});

describe('previsionDeAjuste: membresía congelada', () => {
  it.each([
    ['meses', meses(1, { congelada: true })],
    ['desde', dias('2026-12-01', '2026-12-10', { congelada: true })],
    ['vencimiento', fecha('2027-01-15', { congelada: true })],
  ])('se rechaza en el campo %s', (campo, prevision) => {
    expect(prevision).toEqual({ ok: false, campo, mensaje: CONGELADA });
  });
});

describe('esquemas', () => {
  const pedido = {
    ajuste: { tipo: 'meses', meses: 1 },
    vencimientoEsperado: '2026-11-30',
    motivo: 'Avisó que no vendría',
  };

  it('acepta las tres formas del ajuste', () => {
    for (const ajuste of [
      pedido.ajuste,
      { tipo: 'dias', desde: '2026-12-01', hasta: '2026-12-10' },
      { tipo: 'fecha', vencimiento: '2027-01-15' },
    ]) {
      expect(esquemaAjustarVencimiento.safeParse({ ...pedido, ajuste }).success).toBe(true);
    }
  });

  it.each([
    ['sin motivo', { motivo: '  ' }],
    ['un motivo de 121 caracteres', { motivo: 'a'.repeat(121) }],
    ['sin vencimiento esperado', { vencimientoEsperado: undefined }],
    ['un campo de más', { gimnasioId: 'otro' }],
    ['un campo de más en el ajuste', { ajuste: { tipo: 'meses', meses: 1, desde: '2026-12-01' } }],
    ['meses con fracción', { ajuste: { tipo: 'meses', meses: 1.5 } }],
    ['cero meses', { ajuste: { tipo: 'meses', meses: 0 } }],
    ['un tipo desconocido', { ajuste: { tipo: 'perdonar' } }],
  ])('rechaza %s', (_caso, extra) => {
    expect(esquemaAjustarVencimiento.safeParse({ ...pedido, ...extra }).success).toBe(false);
  });

  it('congelar acepta el vencimiento esperado, y sigue valiendo sin él', () => {
    const congelar = { desde: '2026-12-01', motivo: 'Viaje' };
    expect(esquemaCongelar.safeParse(congelar).success).toBe(true);
    expect(
      esquemaCongelar.parse({ ...congelar, vencimientoEsperado: '2026-11-30' }),
    ).toHaveProperty('vencimientoEsperado', '2026-11-30');
  });
});
