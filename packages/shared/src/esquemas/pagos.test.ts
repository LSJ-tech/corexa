import { describe, expect, it } from 'vitest';
import { esquemaRegistrarPago } from './pagos.js';

const base = { monto: 25_000, medio: 'efectivo', fechaPago: '2026-11-27' };

describe('esquemaRegistrarPago: referencia', () => {
  it.each(['', '   '])('una referencia en blanco (%j) se guarda como null', (referencia) => {
    expect(esquemaRegistrarPago.parse({ ...base, referencia }).referencia).toBeNull();
  });

  it('recorta los espacios de una referencia con texto', () => {
    expect(esquemaRegistrarPago.parse({ ...base, referencia: ' 123 ' }).referencia).toBe('123');
  });

  it.each([{}, { referencia: null }])('sin referencia queda en null (%j)', (cambios) => {
    expect(esquemaRegistrarPago.parse({ ...base, ...cambios }).referencia).toBeNull();
  });
});

describe('esquemaRegistrarPago: confirmarPagoRepetido', () => {
  it('es false si no viene', () => {
    expect(esquemaRegistrarPago.parse(base).confirmarPagoRepetido).toBe(false);
  });

  it('acepta true y rechaza lo que no sea un booleano', () => {
    const confirmado = { ...base, confirmarPagoRepetido: true };
    expect(esquemaRegistrarPago.parse(confirmado).confirmarPagoRepetido).toBe(true);
    const texto = { ...base, confirmarPagoRepetido: 'true' };
    expect(esquemaRegistrarPago.safeParse(texto).success).toBe(false);
  });
});
