import { esquemaReporteMes, fechaADate, type FechaISO } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import type { DatosInforme } from '../../src/modules/exportaciones/informe-datos.js';
import { totalesDelMes } from '../../src/modules/reportes/totales.js';

const fecha = (texto: string) => texto as FechaISO;
const porHora = (ingresos: Record<number, number>) =>
  Array.from({ length: 24 }, (_, hora) => ({ hora, promedio: ingresos[hora] ?? 0 }));
const porDia = (ingresos: Record<string, number>) =>
  Object.entries(ingresos).map(([dia, cantidad]) => ({ fecha: fecha(dia), ingresos: cantidad }));

type Asistencia = NonNullable<DatosInforme['asistencia']>;

const filaDePlan = (plan: string, ingresos: number) => ({
  planId: plan === 'Sin plan' ? null : plan,
  plan,
  ingresos,
  personas: 1,
  visitasPorPersona: ingresos,
  noVinieron: plan === 'Sin plan' ? null : 1,
});

/** Diciembre de 2026 empieza en martes: el 7, 14, 21 y 28 son lunes. */
function asistencia(cambios: Partial<Asistencia> = {}): Asistencia {
  return {
    porDia: porDia({
      '2026-12-01': 7,
      '2026-12-06': 0,
      '2026-12-07': 10,
      '2026-12-08': 8,
      '2026-12-14': 20,
      '2026-12-21': 0,
      '2026-12-28': 30,
    }),
    porHora: porHora({ 7: 2.5, 19: 6 }),
    sinVenir: [
      { socioId: 'socio-1', nombre: 'Ximena', apellido: 'Ausente', ultima: null },
      { socioId: 'socio-2', nombre: 'Waldo', apellido: 'Perdido', ultima: null },
    ],
    porPlan: [
      filaDePlan('Plan Completo', 70),
      filaDePlan('Plan Sin Uso', 0),
      filaDePlan('Sin plan', 5),
    ],
    ...cambios,
  };
}

/** Datos ficticios. */
function datos(cambios: Partial<DatosInforme> = {}): DatosInforme {
  return {
    gimnasio: 'Gimnasio de Prueba',
    mes: fecha('2026-12-01'),
    desde: fecha('2026-12-01'),
    hasta: fecha('2026-12-29'),
    hoy: fecha('2026-12-29'),
    enCurso: true,
    cobrado: { monto: 55_000, pagos: 2, anulados: 1, anterior: 49_420, variacion: 11.3 },
    porMes: ['07', '08', '09', '10', '11', '12'].map((mes, i) => ({
      mes: fecha(`2026-${mes}-01`),
      monto: i * 11_000,
    })),
    porMedio: [{ medio: 'Efectivo', monto: 55_000 }],
    porPlan: [{ plan: 'Mensual', pagos: 2, monto: 55_000 }],
    socios: { activos: 134, alDia: 120, porVencer: 14, vencidos: 5, morosos: 3, nuevos: 7 },
    pagos: [
      {
        fecha: fechaADate(fecha('2026-12-02')),
        nombre: 'Yolanda',
        apellido: 'Pagadora',
        plan: 'Mensual',
        medio: 'Efectivo',
        referencia: 'OP-123456',
        registradoPor: 'Zoila Recepción',
        monto: 55_000,
        anulado: false,
        motivoAnulacion: null,
      },
    ],
    vencimientos: [
      {
        fecha: new Date('2026-12-30T00:00:00Z'),
        nombre: 'Zacarías',
        apellido: 'Movido',
        tipo: 'correccion',
        anterior: new Date('2026-11-30T00:00:00Z'),
        nuevo: new Date('2026-12-30T00:00:00Z'),
        dias: 30,
        desde: null,
        hasta: null,
        ingresos: 0,
        motivo: 'Motivo reservado',
        solicitadoPor: null,
        registradoPor: 'Persona Que Corrigió',
      },
    ],
    porCobrar: [40_000, 15_000].map((total) => ({
      nombre: 'Ubaldo',
      apellido: 'Deudor',
      telefono: '+56912345678',
      plan: 'Mensual',
      estado: 'vencido' as const,
      vencimiento: fechaADate(fecha('2026-12-20')),
      diasAtraso: 9,
      meses: 1,
      total,
    })),
    asistencia: asistencia(),
    ...cambios,
  };
}

const asistenciaDe = (cambios: Partial<Asistencia> = {}) =>
  totalesDelMes(datos({ asistencia: asistencia(cambios) })).asistencia;

describe('totales del mes', () => {
  it('entrega los números del informe y cumple el esquema, sin campos de más', () => {
    const origen = datos();
    const totales = totalesDelMes(origen);

    expect(esquemaReporteMes.strict().parse(totales)).toEqual(totales);
    expect(totales).toMatchObject({
      mes: '2026-12-01',
      desde: '2026-12-01',
      hasta: '2026-12-29',
      hoy: '2026-12-29',
      enCurso: true,
      cobrado: origen.cobrado,
      porMes: origen.porMes,
      porMedio: origen.porMedio,
      porPlan: origen.porPlan,
      socios: origen.socios,
    });
  });

  it('de las personas solo salen cantidades y sumas', () => {
    const totales = totalesDelMes(datos());

    expect(totales.porCobrar).toEqual({ socios: 2, total: 55_000 });
    expect(totales.asistencia?.sinVenir).toBe(2);
    const texto = JSON.stringify(totales);
    for (const dato of [
      'Zacarías',
      'Motivo reservado',
      'Corrigió',
      'Yolanda',
      'Pagadora',
      'OP-123456',
      'Zoila',
      'Ubaldo',
      'Deudor',
      '+56912345678',
      'Ximena',
      'Ausente',
      'Waldo',
      'Perdido',
      'socio-1',
    ]) {
      expect(texto).not.toContain(dato);
    }
  });

  it('suma los ingresos y promedia entre los días que tuvieron alguno', () => {
    expect(asistenciaDe()).toMatchObject({ ingresos: 75, promedioPorDia: 15 });
    expect(
      asistenciaDe({ porDia: porDia({ '2026-12-01': 2, '2026-12-02': 3 }) })?.promedioPorDia,
    ).toBe(3);
  });

  it('por plan solo van los que tienen ingresos, con el nombre y la cantidad', () => {
    expect(asistenciaDe()?.porPlan).toEqual([
      { plan: 'Plan Completo', ingresos: 70 },
      { plan: 'Sin plan', ingresos: 5 },
    ]);
  });

  it('las horas van de la primera a la última con ingresos', () => {
    const horas = asistenciaDe()?.porHora;

    expect(horas).toHaveLength(13);
    expect(horas?.at(0)).toEqual({ hora: 7, promedio: 2.5 });
    expect(horas?.[1]).toEqual({ hora: 8, promedio: 0 });
    expect(horas?.at(-1)).toEqual({ hora: 19, promedio: 6 });
  });

  it('trae los siete días de la semana, de lunes a domingo, sin contar los días vacíos', () => {
    // Lunes: (10 + 20 + 30) / 3, el 21 sin ingresos no cuenta. Martes: (7 + 8) / 2.
    expect(asistenciaDe()?.porDiaSemana).toEqual(
      [20, 7.5, 0, 0, 0, 0, 0].map((promedio, i) => ({ dia: i + 1, promedio })),
    );
    const domingo = asistenciaDe({
      porDia: porDia({ '2026-12-06': 4, '2026-12-13': 4, '2026-12-20': 5 }),
    })?.porDiaSemana[6];
    expect(domingo).toEqual({ dia: 7, promedio: 4.3 });
  });

  it('sin ingresos en el mes, promedios en cero y sin horas', () => {
    const vacia = asistenciaDe({
      porDia: porDia({ '2026-12-01': 0, '2026-12-02': 0 }),
      porHora: porHora({}),
    });

    expect(vacia).toMatchObject({ ingresos: 0, promedioPorDia: 0, porHora: [] });
    expect(vacia?.porDiaSemana.map((d) => d.promedio)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('sin registro de asistencia sigue en null', () => {
    expect(totalesDelMes(datos({ asistencia: null })).asistencia).toBeNull();
  });
});
