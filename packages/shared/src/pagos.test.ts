import { describe, expect, it } from 'vitest';
import { parsearFechaISO, type FechaISO } from './fechas.js';
import {
  calcularNuevoVencimiento,
  diaPagoPara,
  DIAS_MAXIMOS_PAGO_ATRASADO,
  textoDuracion,
  validarFechaPago,
  vencimientoInicial,
} from './pagos.js';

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
      plan: { duracionDias: 30 },
      diaPago: 10,
    });
    expect(nuevo).toBe('2027-01-09');
  });

  it('pagando el mismo día del vencimiento, aún cuenta como vigente', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-10'),
      fechaPago: fecha('2026-12-10'),
      plan: { duracionDias: 30 },
      diaPago: 10,
    });
    expect(nuevo).toBe('2027-01-09');
  });

  it('con el plan vencido, cuenta desde la fecha de pago', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-01'),
      fechaPago: fecha('2026-12-05'),
      plan: { duracionDias: 30 },
      diaPago: 10,
    });
    expect(nuevo).toBe('2027-01-04');
  });

  it('cruza el fin de año', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-12-31'),
      fechaPago: fecha('2026-12-20'),
      plan: { duracionDias: 1 },
      diaPago: 10,
    });
    expect(nuevo).toBe('2027-01-01');
  });

  it('cruza un mes de 31 días', () => {
    const nuevo = calcularNuevoVencimiento({
      vencimiento: fecha('2026-07-15'),
      fechaPago: fecha('2026-07-15'),
      plan: { duracionDias: 17 },
      diaPago: 10,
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

describe('planes por meses', () => {
  const mensual = { duracionDias: 30, duracionMeses: 1 };
  const trimestral = { duracionDias: 90, duracionMeses: 3 };
  const anual = { duracionDias: 360, duracionMeses: 12 };

  const pagar = (vencimiento: string, fechaPago: string, diaPago: number, plan = mensual) =>
    calcularNuevoVencimiento({
      vencimiento: fecha(vencimiento),
      fechaPago: fecha(fechaPago),
      plan,
      diaPago,
    });

  it.each([
    ['2027-01-31', mensual, '2027-02-28'],
    ['2027-12-31', mensual, '2028-01-31'],
    ['2028-02-29', mensual, '2028-03-29'],
    ['2028-02-29', anual, '2029-02-28'],
    ['2026-11-30', trimestral, '2027-02-28'],
  ])('al inscribir el %s vence el mismo día', (inicio, plan, vence) => {
    expect(vencimientoInicial(fecha(inicio), plan)).toBe(vence);
  });

  it('un plan por días sigue sumando días al inscribir', () => {
    expect(vencimientoInicial(fecha('2026-12-10'), { duracionDias: 30 })).toBe('2027-01-09');
  });

  it('pagando a tiempo vuelve a su día después de un mes corto', () => {
    expect(pagar('2027-02-28', '2027-02-28', 31)).toBe('2027-03-31');
    expect(pagar('2027-03-31', '2027-03-20', 31)).toBe('2027-04-30');
    expect(pagar('2027-04-30', '2027-04-30', 31)).toBe('2027-05-31');
  });

  it.each([
    ['2027-01-13', '2027-02-10'],
    ['2027-02-09', '2027-02-10'],
    ['2027-02-10', '2027-03-10'],
    ['2027-02-20', '2027-03-10'],
  ])('atrasado y pagando el %s, vence el %s: conserva su día 10', (fechaPago, vence) => {
    expect(pagar('2027-01-10', fechaPago, 10)).toBe(vence);
  });

  it('atrasado con plan trimestral parte de la próxima fecha con su día', () => {
    expect(pagar('2027-01-10', '2027-02-20', 10, trimestral)).toBe('2027-05-10');
  });

  it('atrasado a fin de febrero, con día 31, toma marzo', () => {
    expect(pagar('2027-01-31', '2027-02-28', 31)).toBe('2027-03-31');
  });

  it('con plan vigente y pago registrado días atrás, igual suma al vencimiento', () => {
    expect(pagar('2027-03-15', '2027-03-08', 15)).toBe('2027-04-15');
  });

  it('el día que se guarda es el elegido en planes por meses y el del vencimiento en días', () => {
    expect(diaPagoPara(mensual, 31, fecha('2027-02-28'))).toBe(31);
    expect(diaPagoPara({ duracionDias: 30 }, 31, fecha('2027-02-28'))).toBe(28);
  });

  it.each([
    [{ duracionDias: 1 }, '1 día'],
    [{ duracionDias: 30 }, '30 días'],
    [mensual, '1 mes'],
    [trimestral, '3 meses'],
  ])('describe la duración %j', (plan, texto) => {
    expect(textoDuracion(plan)).toBe(texto);
  });
});
