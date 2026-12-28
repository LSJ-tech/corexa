import { describe, expect, it } from 'vitest';
import { parsearFechaISO, sumarDias, type FechaISO } from './fechas.js';
import {
  avisoQueCorresponde,
  DIAS_ENTRE_AVISOS_DE_DEUDA,
  DIAS_ENTRE_AVISOS_MOROSO,
  enVentanaDeEnvio,
  MAX_AVISOS_MOROSO,
  TIPOS_AVISO,
  type AvisoEnviado,
} from './recordatorios.js';

const vencimiento = parsearFechaISO('2026-03-15') as FechaISO;

/** El aviso que toca cuando faltan `d` días para vencer (negativo: ya venció). */
function aviso(
  d: number,
  enviados: AvisoEnviado[] = [],
  dias: { diasAviso?: number; diasGracia?: number } = {},
) {
  return avisoQueCorresponde({
    vencimiento,
    hoy: sumarDias(vencimiento, -d),
    diasAviso: dias.diasAviso ?? 3,
    diasGracia: dias.diasGracia ?? 5,
    enviados,
  });
}

/** Un aviso enviado cuando faltaban `d` días para vencer. */
function enviado(tipo: AvisoEnviado['tipo'], d: number): AvisoEnviado {
  return { tipo, fecha: sumarDias(vencimiento, -d) };
}

describe('constantes', () => {
  it('define los tipos de aviso y los límites del moroso', () => {
    expect(TIPOS_AVISO).toEqual(['preventivo', 'vencido', 'moroso', 'pago_recibido']);
    expect(MAX_AVISOS_MOROSO).toBe(3);
    expect(DIAS_ENTRE_AVISOS_MOROSO).toBe(7);
    expect(DIAS_ENTRE_AVISOS_DE_DEUDA).toBe(3);
  });
});

describe('aviso preventivo', () => {
  it('no sale antes de la ventana de aviso', () => {
    expect(aviso(4)).toBeNull();
  });

  it.each([3, 2, 1, 0])('sale cuando faltan %i días (recupera días sin ejecución)', (d) => {
    expect(aviso(d)).toEqual({ tipo: 'preventivo', numero: 1 });
  });

  it('es uno por ciclo', () => {
    expect(aviso(2, [enviado('preventivo', 3)])).toBeNull();
  });

  it('un pago_recibido del ciclo no lo bloquea', () => {
    expect(aviso(3, [enviado('pago_recibido', 20)])).toEqual({ tipo: 'preventivo', numero: 1 });
  });
});

describe('aviso de plan vencido', () => {
  it('sale el día siguiente al vencimiento', () => {
    expect(aviso(-1, [enviado('preventivo', 3)])).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('se recupera mientras el socio siga vencido (hasta el último día de gracia)', () => {
    expect(aviso(-5)).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('es uno por ciclo', () => {
    expect(aviso(-2, [enviado('vencido', -1)])).toBeNull();
    expect(aviso(-5, [enviado('vencido', -1)])).toBeNull();
  });

  it('con diasGracia = 0 sale en d = −1', () => {
    expect(aviso(-1, [], { diasGracia: 0 })).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('con diasGracia = 0 no manda además el de moroso el mismo día', () => {
    expect(aviso(-1, [enviado('vencido', -1)], { diasGracia: 0 })).toBeNull();
  });

  it('con diasGracia = 0 desde d = −2 ya es moroso', () => {
    expect(aviso(-2, [], { diasGracia: 0 })).toEqual({ tipo: 'moroso', numero: 1 });
  });
});

describe('separación entre avisos de deuda (Ley 21.320: al menos dos días)', () => {
  const vencido = [enviado('vencido', -1)];

  it.each([0, 1, 2])('con %i días de gracia el moroso espera dos días completos', (diasGracia) => {
    expect(aviso(-2, vencido, { diasGracia })).toBeNull();
    expect(aviso(-3, vencido, { diasGracia })).toBeNull();
    expect(aviso(-4, vencido, { diasGracia })).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('con 3 días de gracia o más no cambia nada: sale el primer día moroso', () => {
    expect(aviso(-4, vencido, { diasGracia: 3 })).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('también espera si el de vencido salió atrasado, al final de la gracia', () => {
    const atrasado = [enviado('vencido', -5)];
    expect(aviso(-6, atrasado)).toBeNull();
    expect(aviso(-7, atrasado)).toBeNull();
    expect(aviso(-8, atrasado)).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('si suben los días de gracia, el de vencido espera al moroso que ya salió', () => {
    const moroso = [enviado('moroso', -2)];
    expect(aviso(-3, moroso)).toBeNull();
    expect(aviso(-5, moroso)).toEqual({ tipo: 'vencido', numero: 1 });
  });

  it('el preventivo no cuenta: todavía no hay deuda', () => {
    expect(aviso(-1, [enviado('preventivo', 0)])).toEqual({ tipo: 'vencido', numero: 1 });
  });
});

describe('aviso de moroso', () => {
  it('sale el primer día después de la gracia', () => {
    expect(aviso(-6, [enviado('vencido', -1)])).toEqual({ tipo: 'moroso', numero: 1 });
  });

  it('el segundo sale al día 7 desde el anterior, no al 6', () => {
    const primero = [enviado('moroso', -6)];
    expect(aviso(-12, primero)).toBeNull();
    expect(aviso(-13, primero)).toEqual({ tipo: 'moroso', numero: 2 });
  });

  it('cuenta desde el último moroso, aunque venga desordenado', () => {
    const dos = [enviado('moroso', -13), enviado('moroso', -6)];
    expect(aviso(-19, dos)).toBeNull();
    expect(aviso(-20, dos)).toEqual({ tipo: 'moroso', numero: 3 });
  });

  it('tiene un máximo de 3 por ciclo', () => {
    const tres = [enviado('moroso', -6), enviado('moroso', -13), enviado('moroso', -20)];
    expect(aviso(-27, tres)).toBeNull();
    expect(aviso(-200, tres)).toBeNull();
  });

  it('rechaza días de aviso o de gracia inválidos', () => {
    expect(() => aviso(-1, [], { diasGracia: -1 })).toThrow(RangeError);
    expect(() => aviso(1, [], { diasAviso: 1.5 })).toThrow(RangeError);
  });
});

describe('enVentanaDeEnvio (09:00 a 20:59 en America/Santiago)', () => {
  // Enero: horario de verano (UTC−3). Julio: horario de invierno (UTC−4).
  it.each([
    ['2026-01-15T08:59:00-03:00', false],
    ['2026-01-15T09:00:00-03:00', true],
    ['2026-01-15T20:59:59-03:00', true],
    ['2026-01-15T21:00:00-03:00', false],
    ['2026-07-15T08:59:00-04:00', false],
    ['2026-07-15T09:00:00-04:00', true],
    ['2026-07-15T20:59:59-04:00', true],
    ['2026-07-15T21:00:00-04:00', false],
    ['2026-07-15T00:00:00-04:00', false],
  ])('%s → %s', (instante, esperado) => {
    expect(enVentanaDeEnvio(new Date(instante))).toBe(esperado);
  });

  it('la misma hora UTC cambia de resultado entre verano e invierno', () => {
    expect(enVentanaDeEnvio(new Date('2026-01-15T12:00:00Z'))).toBe(true);
    expect(enVentanaDeEnvio(new Date('2026-07-15T12:00:00Z'))).toBe(false);
  });
});
