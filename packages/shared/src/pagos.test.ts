import { describe, expect, it } from 'vitest';
import { parsearFechaISO, type FechaISO } from './fechas.js';
import {
  previsionDeAsignacion,
  previsionDeCambio,
  mismaDuracion,
  type CambioDePlan,
  calcularNuevoVencimiento,
  deudaDeMembresia,
  diaPagoPara,
  etiquetaDeuda,
  DIAS_MAXIMOS_PAGO_ATRASADO,
  periodosAdeudados,
  type DuracionPlan,
  textoDuracion,
  validarFechaPago,
  inicioDesdeVencimiento,
  vencimientoInicial,
} from './pagos.js';
import { diaDe } from './periodos.js';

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
    ['2027-02-10', '2027-02-10'],
    ['2027-02-20', '2027-02-10'],
  ])(
    'atrasado y pagando el %s, un periodo vence el %s: cuenta desde el vencimiento, no desde el pago',
    (fechaPago, vence) => {
      expect(pagar('2027-01-10', fechaPago, 10)).toBe(vence);
    },
  );

  it('atrasado con plan trimestral, un periodo suma tres meses al vencimiento', () => {
    expect(pagar('2027-01-10', '2027-02-20', 10, trimestral)).toBe('2027-04-10');
  });

  it('atrasado a fin de febrero, con día 31, suma un mes al vencimiento', () => {
    expect(pagar('2027-01-31', '2027-02-28', 31)).toBe('2027-02-28');
  });

  it.each([
    [1, '2026-10-10'],
    [2, '2026-11-10'],
    [3, '2026-12-10'],
  ])(
    'un moroso de tres meses que paga %i periodo(s) queda vigente hasta el %s',
    (periodos, vence) => {
      expect(
        calcularNuevoVencimiento({
          vencimiento: fecha('2026-09-10'),
          fechaPago: fecha('2026-12-04'),
          plan: mensual,
          diaPago: 10,
          periodos,
        }),
      ).toBe(vence);
    },
  );

  it('pagar varios periodos de un plan trimestral suma de a tres meses', () => {
    expect(
      calcularNuevoVencimiento({
        vencimiento: fecha('2026-03-10'),
        fechaPago: fecha('2026-12-04'),
        plan: trimestral,
        diaPago: 10,
        periodos: 3,
      }),
    ).toBe('2026-12-10');
  });

  it('un plan por días ignora los periodos: sigue contando desde la fecha de pago', () => {
    expect(
      calcularNuevoVencimiento({
        vencimiento: fecha('2026-12-01'),
        fechaPago: fecha('2026-12-05'),
        plan: { duracionDias: 30 },
        diaPago: 1,
        periodos: 3,
      }),
    ).toBe('2027-01-04');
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

describe('periodosAdeudados', () => {
  const mensual = { duracionDias: 30, duracionMeses: 1 };
  const trimestral = { duracionDias: 90, duracionMeses: 3 };

  const deber = (vencimiento: string, hoy: string, diaPago: number, plan: DuracionPlan = mensual) =>
    periodosAdeudados({ vencimiento: fecha(vencimiento), hoy: fecha(hoy), plan, diaPago });

  it('el día del vencimiento y los siguientes aún no debe nada', () => {
    expect(deber('2026-12-10', '2026-12-10', 10)).toBe(0);
    expect(deber('2026-12-10', '2026-12-04', 10)).toBe(0);
  });

  it('desde el día siguiente al vencimiento debe un periodo', () => {
    expect(deber('2026-12-03', '2026-12-04', 3)).toBe(1);
  });

  it('un socio que vence el 10-09 y hoy es 04-12 debe tres meses', () => {
    expect(deber('2026-09-10', '2026-12-04', 10)).toBe(3);
  });

  it('el periodo nuevo cuenta desde el día siguiente a su inicio', () => {
    expect(deber('2026-09-10', '2026-12-10', 10)).toBe(3);
    expect(deber('2026-09-10', '2026-12-11', 10)).toBe(4);
  });

  it('respeta el día 31 en los meses cortos', () => {
    expect(deber('2027-01-31', '2027-03-01', 31)).toBe(2);
    expect(deber('2027-01-31', '2027-02-28', 31)).toBe(1);
  });

  it('un plan trimestral cuenta de a tres meses', () => {
    expect(deber('2026-06-10', '2026-12-04', 10, trimestral)).toBe(2);
  });

  it('un plan por días debe un periodo si está vencido, sin acumular', () => {
    const dias = { duracionDias: 1 };
    expect(deber('2026-11-01', '2026-12-04', 1, dias)).toBe(1);
    expect(deber('2026-12-04', '2026-12-04', 4, dias)).toBe(0);
  });
});

describe('deudaDeMembresia', () => {
  const mensual = { duracionDias: 30, duracionMeses: 1 };
  const base = {
    vencimiento: fecha('2026-09-10'),
    hoy: fecha('2026-12-04'),
    plan: mensual,
    diaPago: 10,
    precioPlan: 25_000,
    precioEspecial: 20_000,
  };

  it('un moroso debe todos los periodos a precio normal: pierde el especial', () => {
    expect(deudaDeMembresia({ ...base, estado: 'moroso' })).toEqual({
      periodos: 3,
      precioPorPeriodo: 25_000,
      total: 75_000,
    });
  });

  it('un vencido todavía conserva su precio especial', () => {
    expect(
      deudaDeMembresia({
        ...base,
        vencimiento: fecha('2026-12-01'),
        diaPago: 1,
        estado: 'vencido',
      }),
    ).toEqual({ periodos: 1, precioPorPeriodo: 20_000, total: 20_000 });
  });

  it('al día no debe nada y el total es lo que cuesta renovar', () => {
    expect(
      deudaDeMembresia({ ...base, vencimiento: fecha('2026-12-20'), estado: 'al_dia' }),
    ).toEqual({ periodos: 0, precioPorPeriodo: 20_000, total: 20_000 });
  });

  it('sin precio especial, el moroso paga el del plan', () => {
    expect(deudaDeMembresia({ ...base, precioEspecial: null, estado: 'moroso' }).total).toBe(
      75_000,
    );
  });

  it('una membresía congelada no debe periodos', () => {
    expect(deudaDeMembresia({ ...base, estado: 'congelado' }).periodos).toBe(0);
  });
});

describe('etiquetaDeuda', () => {
  it.each([
    [0, 'Renovación pendiente'],
    [1, 'Renovación pendiente'],
    [2, 'Debe 2 meses'],
    [3, 'Debe 3 meses'],
  ])('con %i periodos dice "%s"', (periodos, texto) => {
    expect(etiquetaDeuda(periodos)).toBe(texto);
  });
});

describe('previsionDeAsignacion', () => {
  const hoy = fecha('2026-12-06');
  const mensual = { duracionDias: 30, duracionMeses: 1 };

  it.each([
    ['empieza este mes', '2026-12-01', '2027-01-01', 0],
    ['empezó hace meses', '2026-08-15', '2026-09-15', 3],
    ['vence hoy: todavía no debe', '2026-11-06', '2026-12-06', 0],
  ] as const)('plan por meses: %s', (_caso, inicio, vencimiento, periodos) => {
    expect(previsionDeAsignacion({ inicio: fecha(inicio), hoy, plan: mensual })).toEqual({
      vencimiento,
      periodos,
    });
  });

  it('un plan por días vencido debe un solo periodo', () => {
    const plan = { duracionDias: 30 };
    expect(previsionDeAsignacion({ inicio: fecha('2026-01-01'), hoy, plan })).toEqual({
      vencimiento: '2026-01-31',
      periodos: 1,
    });
  });
});

describe('previsionDeCambio', () => {
  const mensual = { duracionDias: 30, duracionMeses: 1 };
  const trimestral = { duracionDias: 90, duracionMeses: 3 };

  /** Membresía mensual al día: partió el 10 de noviembre y vence el 10 de diciembre. */
  const cambio = (
    p: {
      tienePagos?: boolean;
      congelada?: boolean;
      vencimiento?: string;
      planId?: string;
      plan?: DuracionPlan;
      inicio?: string;
    } = {},
  ): CambioDePlan => ({
    hoy: fecha('2026-12-06'),
    congelada: p.congelada ?? false,
    tienePagos: p.tienePagos ?? false,
    actual: {
      planId: 'a',
      plan: mensual,
      inicio: fecha('2026-11-10'),
      vencimiento: fecha(p.vencimiento ?? '2026-12-10'),
      // En un plan por meses el día de pago es el del vencimiento.
      diaPago: diaDe(fecha(p.vencimiento ?? '2026-12-10')),
    },
    nuevo: {
      planId: p.planId ?? 'a',
      plan: p.plan ?? mensual,
      inicio: fecha(p.inicio ?? '2026-11-10'),
    },
  });

  it.each([
    ['cambia el inicio', { inicio: '2026-12-01' }, '2027-01-01', 1, 0],
    ['pasa a trimestral', { planId: 'b', plan: trimestral }, '2027-02-10', 10, 0],
    ['pasa a otro mensual: no se mueve', { planId: 'b' }, '2026-12-10', 10, 0],
    ['inicio a fin de mes', { inicio: '2026-01-31' }, '2026-02-28', 31, 10],
  ] as const)('sin pagos, %s', (_caso, p, vencimiento, diaPago, periodos) => {
    expect(previsionDeCambio(cambio(p))).toEqual({ ok: true, vencimiento, diaPago, periodos });
  });

  it('con pagos y al día, el plan nuevo no mueve el vencimiento', () => {
    const p = { tienePagos: true, planId: 'b', plan: trimestral };
    expect(previsionDeCambio(cambio(p))).toEqual({
      ok: true,
      vencimiento: '2026-12-10',
      diaPago: 10,
      periodos: 0,
    });
  });

  it('con pagos, el día del vencimiento todavía está al día', () => {
    const p = { tienePagos: true, planId: 'b', vencimiento: '2026-12-06' };
    expect(previsionDeCambio(cambio(p)).ok).toBe(true);
  });

  it('con pagos y vencida, no se cambia el plan', () => {
    const p = { tienePagos: true, planId: 'b', vencimiento: '2026-12-05' };
    expect(previsionDeCambio(cambio(p))).toEqual({
      ok: false,
      campo: 'planId',
      mensaje: 'Primero registra el pago de lo atrasado; después se puede cambiar el plan.',
    });
  });

  it('con pagos y vencida, el inicio sí se corrige', () => {
    const p = { tienePagos: true, vencimiento: '2026-12-05', inicio: '2026-11-01' };
    expect(previsionDeCambio(cambio(p))).toMatchObject({
      ok: true,
      vencimiento: '2026-12-05',
      periodos: 1,
    });
  });

  it('el inicio no puede quedar después del vencimiento', () => {
    expect(previsionDeCambio(cambio({ tienePagos: true, inicio: '2026-12-11' }))).toEqual({
      ok: false,
      campo: 'inicio',
      mensaje: 'La fecha de inicio no puede ser posterior al vencimiento.',
    });
  });

  it.each([
    [
      'congelada',
      { congelada: true, planId: 'b' },
      'La membresía está congelada. Reactívala antes de continuar.',
    ],
    ['sin cambios', {}, 'No hay cambios para guardar.'],
  ] as const)('%s: no se puede', (_caso, p, mensaje) => {
    expect(previsionDeCambio(cambio(p))).toEqual({ ok: false, campo: 'planId', mensaje });
  });
});

describe('mismaDuracion', () => {
  const dias = (duracionDias: number) => ({ duracionDias, duracionMeses: null });
  const meses = (duracionMeses: number) => ({ duracionDias: duracionMeses * 30, duracionMeses });

  it.each([
    ['dos de 30 días', dias(30), dias(30), true],
    ['30 y 90 días', dias(30), dias(90), false],
    ['dos mensuales', meses(1), meses(1), true],
    ['mensual y anual', meses(1), meses(12), false],
    ['30 días y 1 mes', dias(30), meses(1), false],
  ])('%s', (_caso, a, b, esperado) => {
    expect(mismaDuracion(a, b)).toBe(esperado);
  });
});

describe('inicioDesdeVencimiento', () => {
  const fecha = (texto: string): FechaISO => {
    const valida = parsearFechaISO(texto);
    if (valida === null) throw new Error(texto);
    return valida;
  };

  it.each([
    ['2027-01-15', { duracionDias: 30, duracionMeses: 1 }, '2026-12-15'],
    ['2027-01-15', { duracionDias: 90, duracionMeses: 3 }, '2026-10-15'],
    ['2027-03-31', { duracionDias: 30, duracionMeses: 1 }, '2027-02-28'],
    ['2027-01-15', { duracionDias: 30 }, '2026-12-16'],
    ['2027-01-15', { duracionDias: 7, duracionMeses: null }, '2027-01-08'],
  ])('el periodo que vence el %s parte según el plan', (vencimiento, plan, inicio) => {
    expect(inicioDesdeVencimiento(fecha(vencimiento), plan)).toBe(inicio);
  });
});
