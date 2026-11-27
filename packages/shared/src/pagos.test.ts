import { describe, expect, it } from 'vitest';
import { parsearFechaISO, type FechaISO } from './fechas.js';
import { calcularNuevoVencimiento, DIAS_MAXIMOS_PAGO_ATRASADO, validarFechaPago } from './pagos.js';

function fecha(valor: string): FechaISO {
  const resultado = parsearFechaISO(valor);
  if (resultado === null) throw new Error(`Fecha de prueba inválida: ${valor}`);
  return resultado;
}

describe('calcularNuevoVencimiento', () => {
  it('con el plan vigente, suma la duración al vencimiento actual', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-10'),
      fechaPago: fecha('2026-12-05'),
      duracionDias: 30,
    });
    expect(nuevo).toBe('2027-01-09');
  });

  it('pagando el mismo día del vencimiento, aún cuenta como vigente', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-10'),
      fechaPago: fecha('2026-12-10'),
      duracionDias: 30,
    });
    expect(nuevo).toBe('2027-01-09');
  });

  it('con el plan vencido, cuenta desde la fecha de pago', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-01'),
      fechaPago: fecha('2026-12-05'),
      duracionDias: 30,
    });
    expect(nuevo).toBe('2027-01-04');
  });

  it('cruza el fin de año', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-31'),
      fechaPago: fecha('2026-12-20'),
      duracionDias: 1,
    });
    expect(nuevo).toBe('2027-01-01');
  });

  it('cruza un mes de 31 días', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-07-15'),
      fechaPago: fecha('2026-07-15'),
      duracionDias: 17,
    });
    expect(nuevo).toBe('2026-08-01');
  });
});

describe('validarFechaPago', () => {
  const hoy = fecha('2026-12-10');

  it('el máximo de días atrasados es 7', () => {
    expect(DIAS_MAXIMOS_PAGO_ATRASADO).toBe(7);
  });

  it('acepta el pago de hoy', () => {
    expect(validarFechaPago({ fechaPago: hoy, hoy, ultimoPago: null })).toBeNull();
  });

  it('rechaza una fecha futura', () => {
    const mensaje = validarFechaPago({ fechaPago: fecha('2026-12-11'), hoy, ultimoPago: null });
    expect(mensaje).toBe('La fecha de pago no puede ser futura.');
  });

  it('rechaza un pago de hace 8 días', () => {
    const mensaje = validarFechaPago({ fechaPago: fecha('2026-12-02'), hoy, ultimoPago: null });
    expect(mensaje).toBe('La fecha de pago no puede ser de hace más de 7 días.');
  });

  it('acepta un pago de exactamente 7 días atrás', () => {
    expect(validarFechaPago({ fechaPago: fecha('2026-12-03'), hoy, ultimoPago: null })).toBeNull();
  });

  it('rechaza una fecha anterior al último pago', () => {
    const mensaje = validarFechaPago({
      fechaPago: fecha('2026-12-05'),
      hoy,
      ultimoPago: fecha('2026-12-08'),
    });
    expect(mensaje).toBe('La fecha de pago no puede ser anterior al último pago registrado.');
  });

  it('acepta una fecha igual a la del último pago', () => {
    expect(
      validarFechaPago({
        fechaPago: fecha('2026-12-08'),
        hoy,
        ultimoPago: fecha('2026-12-08'),
      }),
    ).toBeNull();
  });
});
