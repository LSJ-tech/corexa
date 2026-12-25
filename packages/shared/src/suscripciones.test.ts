import { describe, expect, it } from 'vitest';
import type { FechaISO } from './fechas.js';
import {
  alertasDeGimnasio,
  avisoDeSuscripcion,
  calcularEstadoSuscripcion,
  cobroDeSuscripcion,
  cobroParaPasarAPro,
  corresponderiaSuspender,
  describirVigencia,
  DIA_COBRO_POR_DEFECTO,
  DIAS_MINIMOS_PRIMER_TRAMO,
  diasDeAtraso,
  diasSinActividad,
  estaPagando,
  puestaEnMarcha,
  type DatosAlertas,
  type EstadoSuscripcion,
  type UsoGimnasio,
} from './suscripciones.js';

const f = (fecha: string) => fecha as FechaISO;
const HOY = f('2026-12-10');

const base = {
  pruebaHasta: null,
  vigenteHasta: null,
  suspendida: false,
  cancelada: false,
  hoy: HOY,
};

describe('calcularEstadoSuscripcion', () => {
  it('sin prueba ni pago es "sin_pago"', () => {
    expect(calcularEstadoSuscripcion(base)).toBe('sin_pago');
  });

  it('en prueba hasta el final del último día', () => {
    expect(calcularEstadoSuscripcion({ ...base, pruebaHasta: f('2026-12-10') })).toBe('en_prueba');
    expect(calcularEstadoSuscripcion({ ...base, pruebaHasta: f('2026-12-09') })).toBe('sin_pago');
  });

  it('con un período pagado cuenta el vencimiento, con los bordes de la cobranza', () => {
    const con = (vigenteHasta: string) =>
      calcularEstadoSuscripcion({ ...base, vigenteHasta: f(vigenteHasta) });
    expect(con('2026-12-18')).toBe('activa'); // faltan 8 días
    expect(con('2026-12-17')).toBe('por_vencer'); // faltan 7
    expect(con('2026-12-10')).toBe('por_vencer'); // vence hoy: aún vale
    expect(con('2026-12-09')).toBe('vencida'); // venció ayer
  });

  it('el período pagado manda sobre la prueba', () => {
    expect(
      calcularEstadoSuscripcion({
        ...base,
        pruebaHasta: f('2026-12-01'),
        vigenteHasta: f('2027-01-01'),
      }),
    ).toBe('activa');
  });

  it('suspendida y cancelada mandan sobre todo, y cancelada sobre suspendida', () => {
    const pagado = { ...base, vigenteHasta: f('2027-06-01') };
    expect(calcularEstadoSuscripcion({ ...pagado, suspendida: true })).toBe('suspendida');
    expect(calcularEstadoSuscripcion({ ...pagado, cancelada: true })).toBe('cancelada');
    expect(calcularEstadoSuscripcion({ ...pagado, suspendida: true, cancelada: true })).toBe(
      'cancelada',
    );
  });
});

describe('avisoDeSuscripcion', () => {
  // HOY es 2026-12-10.
  const pagado = (vigenteHasta: string) =>
    avisoDeSuscripcion({ ...base, vigenteHasta: f(vigenteHasta) });
  const enPrueba = (pruebaHasta: string) =>
    avisoDeSuscripcion({ ...base, pruebaHasta: f(pruebaHasta) });

  it('avisa que está por vencer de 5 días antes a 1', () => {
    expect(pagado('2026-12-16')).toBeNull(); // faltan 6
    expect(pagado('2026-12-15')).toEqual({ tipo: 'por_vencer', fecha: '2026-12-15' }); // faltan 5
    expect(pagado('2026-12-11')).toEqual({ tipo: 'por_vencer', fecha: '2026-12-11' }); // falta 1
  });

  it('avisa el vencimiento desde el día en que vence hasta 7 días después', () => {
    expect(pagado('2026-12-10')).toEqual({ tipo: 'vencimiento', fecha: '2026-12-10' }); // hoy
    expect(pagado('2026-12-09')).toEqual({ tipo: 'vencimiento', fecha: '2026-12-09' }); // ayer
    expect(pagado('2026-12-03')).toEqual({ tipo: 'vencimiento', fecha: '2026-12-03' }); // hace 7
    expect(pagado('2026-12-02')).toBeNull(); // hace 8
  });

  it('sin pago avisa el fin de la prueba de 3 días antes al último día', () => {
    expect(enPrueba('2026-12-14')).toBeNull(); // faltan 4
    expect(enPrueba('2026-12-13')).toEqual({ tipo: 'prueba', fecha: '2026-12-13' }); // faltan 3
    expect(enPrueba('2026-12-10')).toEqual({ tipo: 'prueba', fecha: '2026-12-10' }); // hoy
    expect(enPrueba('2026-12-09')).toBeNull(); // terminó ayer
  });

  it('sin prueba ni pago no avisa', () => {
    expect(avisoDeSuscripcion(base)).toBeNull();
  });

  it('con un período pagado manda el pago, no la prueba', () => {
    const datos = { ...base, pruebaHasta: f('2026-12-11') };
    expect(avisoDeSuscripcion({ ...datos, vigenteHasta: f('2026-12-12') })).toEqual({
      tipo: 'por_vencer',
      fecha: '2026-12-12',
    });
    expect(avisoDeSuscripcion({ ...datos, vigenteHasta: f('2027-01-25') })).toBeNull();
  });

  it('suspendida o cancelada no recibe avisos', () => {
    for (const marca of [{ suspendida: true }, { cancelada: true }]) {
      expect(avisoDeSuscripcion({ ...base, ...marca, vigenteHasta: f('2026-12-11') })).toBeNull();
      expect(avisoDeSuscripcion({ ...base, ...marca, pruebaHasta: f('2026-12-11') })).toBeNull();
    }
  });
});

describe('atraso y sugerencia de suspender', () => {
  it('cuenta los días solo cuando está vencida', () => {
    expect(diasDeAtraso(f('2026-12-05'), HOY, 'vencida')).toBe(5);
    expect(diasDeAtraso(f('2026-12-20'), HOY, 'activa')).toBe(0);
    expect(diasDeAtraso(null, HOY, 'sin_pago')).toBe(0);
  });

  it('sugiere suspender con más de 7 días de atraso', () => {
    expect(corresponderiaSuspender(f('2026-12-03'), HOY, 'vencida')).toBe(false); // 7 días
    expect(corresponderiaSuspender(f('2026-12-02'), HOY, 'vencida')).toBe(true); // 8 días
    expect(corresponderiaSuspender(f('2026-11-01'), HOY, 'suspendida')).toBe(false);
  });

  it('solo cuenta como recurrente lo que está pagando', () => {
    expect(['activa', 'por_vencer', 'vencida'].every((e) => estaPagando(e as never))).toBe(true);
    expect(
      ['sin_pago', 'en_prueba', 'suspendida', 'cancelada'].some((e) => estaPagando(e as never)),
    ).toBe(false);
  });
});

describe('cobroDeSuscripcion', () => {
  const PRECIO = 39_990;
  const datos = {
    vigenteHasta: null,
    pruebaHasta: null,
    inicio: null,
    diaCobro: 25,
    fechaPago: f('2026-12-15'),
    meses: 1,
    precio: PRECIO,
  };

  it('empieza el 15-12 y paga 1 mes: 10 días hasta el 25-12', () => {
    expect(cobroDeSuscripcion({ ...datos, inicio: f('2026-12-15') })).toEqual({
      desde: f('2026-12-15'),
      vigenteHasta: f('2026-12-25'),
      monto: 13_330,
      dias: 10,
      vencimientoAnterior: null,
    });
  });

  it('empieza el 22-12 y paga 1 mes: 3 días más un mes completo', () => {
    expect(
      cobroDeSuscripcion({ ...datos, inicio: f('2026-12-22'), fechaPago: f('2026-12-22') }),
    ).toEqual({
      desde: f('2026-12-22'),
      vigenteHasta: f('2027-01-25'),
      monto: 43_989,
      dias: 3,
      vencimientoAnterior: null,
    });
  });

  it('vigente hasta el 25-12 y paga a tiempo 1 mes: mes completo', () => {
    expect(
      cobroDeSuscripcion({
        ...datos,
        vigenteHasta: f('2026-12-25'),
        fechaPago: f('2026-12-20'),
      }),
    ).toEqual({
      desde: f('2026-12-25'),
      vigenteHasta: f('2027-01-25'),
      monto: 39_990,
      dias: 0,
      vencimientoAnterior: f('2026-12-25'),
    });
  });

  it('vigente hasta el 25-12 y paga el 03-01: tramo de 22 días, sin cobrar lo atrasado', () => {
    expect(
      cobroDeSuscripcion({
        ...datos,
        vigenteHasta: f('2026-12-25'),
        fechaPago: f('2027-01-03'),
      }),
    ).toEqual({
      desde: f('2027-01-03'),
      vigenteHasta: f('2027-01-25'),
      monto: 29_326,
      dias: 22,
      vencimientoAnterior: f('2026-12-25'),
    });
  });

  it('empieza el 25-12 y paga 2 meses: meses completos', () => {
    expect(
      cobroDeSuscripcion({
        ...datos,
        inicio: f('2026-12-25'),
        fechaPago: f('2026-12-25'),
        meses: 2,
      }),
    ).toEqual({
      desde: f('2026-12-25'),
      vigenteHasta: f('2027-02-25'),
      monto: 79_980,
      dias: 0,
      vencimientoAnterior: null,
    });
  });

  it('con prueba hasta el 20-12, paga a tiempo: 5 días más un mes', () => {
    expect(
      cobroDeSuscripcion({ ...datos, pruebaHasta: f('2026-12-20'), fechaPago: f('2026-12-15') }),
    ).toEqual({
      desde: f('2026-12-20'),
      vigenteHasta: f('2027-01-25'),
      monto: 46_655,
      dias: 5,
      vencimientoAnterior: null,
    });
  });

  it('un pago de 3 meses desde el 15-12: el tramo cuenta como el primer mes', () => {
    const cobro = cobroDeSuscripcion({ ...datos, inicio: f('2026-12-15'), meses: 3 });
    expect(cobro.monto).toBe(13_330 + 2 * 39_990);
    expect(cobro.vigenteHasta).toBe('2027-02-25');
    expect(cobro.dias).toBe(10);
  });

  it('un tramo de menos de 7 días suma además los meses completos pedidos', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-12-22'),
      fechaPago: f('2026-12-22'),
      meses: 2,
    });
    expect(cobro.monto).toBe(3_999 + 2 * 39_990);
    expect(cobro.vigenteHasta).toBe('2027-02-25');
  });

  it('un tramo de exactamente 7 días no suma el mes extra', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-12-18'),
      fechaPago: f('2026-12-18'),
    });
    expect(cobro.dias).toBe(DIAS_MINIMOS_PRIMER_TRAMO);
    expect(cobro.vigenteHasta).toBe('2026-12-25');
    expect(cobro.monto).toBe(Math.round((PRECIO * 7) / 30));
  });

  it('sin inicio, el primer pago cuenta desde la fecha del pago', () => {
    const cobro = cobroDeSuscripcion({ ...datos, fechaPago: f('2026-12-15') });
    expect(cobro.desde).toBe('2026-12-15');
    expect(cobro.vigenteHasta).toBe('2026-12-25');
  });

  it('un inicio viejo, con su primer día de cobro ya pasado, cuenta desde la fecha del pago', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-10-01'),
      fechaPago: f('2026-12-14'),
    });
    expect(cobro).toEqual({
      desde: f('2026-12-14'),
      vigenteHasta: f('2026-12-25'),
      monto: Math.round((PRECIO * 11) / 30),
      dias: 11,
      vencimientoAnterior: null,
    });
  });

  it('un inicio que cae justo en un día de cobro ya pasado también cuenta desde el pago', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-10-25'),
      fechaPago: f('2026-12-14'),
    });
    expect(cobro.desde).toBe('2026-12-14');
    expect(cobro.vigenteHasta).toBe('2026-12-25');
  });

  it('un inicio futuro o de hoy no cambia: cuenta desde el inicio', () => {
    const futuro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-12-20'),
      fechaPago: f('2026-12-15'),
    });
    expect(futuro).toMatchObject({ desde: '2026-12-20', vigenteHasta: '2027-01-25', dias: 5 });
    const hoy = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-12-15'),
      fechaPago: f('2026-12-15'),
    });
    expect(hoy).toMatchObject({ desde: '2026-12-15', vigenteHasta: '2026-12-25', dias: 10 });
  });

  it('un inicio pasado cuyo primer día de cobro aún no llega cuenta desde el inicio', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      inicio: f('2026-11-30'),
      fechaPago: f('2026-12-14'),
    });
    expect(cobro).toMatchObject({ desde: '2026-11-30', vigenteHasta: '2026-12-25', dias: 25 });
    expect(cobro.monto).toBe(Math.round((PRECIO * 25) / 30));
  });

  it('el inicio no pesa cuando ya hay vigencia', () => {
    const cobro = cobroDeSuscripcion({
      ...datos,
      vigenteHasta: f('2026-12-25'),
      inicio: f('2026-06-01'),
      fechaPago: f('2026-12-20'),
    });
    expect(cobro.desde).toBe('2026-12-25');
  });

  it('un gimnasio existente con día 10 que paga a tiempo sigue pagando meses completos', () => {
    expect(
      cobroDeSuscripcion({
        ...datos,
        diaCobro: 10,
        vigenteHasta: f('2026-12-10'),
        fechaPago: f('2026-12-10'),
      }),
    ).toMatchObject({ monto: 39_990, vigenteHasta: '2027-01-10', dias: 0 });
  });

  it('el mismo gimnasio pagando atrasado el 14-12 paga el tramo hasta el 10-01 y no mueve su día', () => {
    expect(
      cobroDeSuscripcion({
        ...datos,
        diaCobro: 10,
        vigenteHasta: f('2026-12-10'),
        fechaPago: f('2026-12-14'),
      }),
    ).toMatchObject({
      desde: f('2026-12-14'),
      vigenteHasta: f('2027-01-10'),
      monto: 35_991,
      dias: 27,
    });
  });

  it('un día de cobro 31 se ajusta al fin de los meses cortos y vuelve al 31', () => {
    const febrero = cobroDeSuscripcion({
      ...datos,
      diaCobro: 31,
      vigenteHasta: f('2027-01-31'),
      fechaPago: f('2027-01-25'),
    });
    expect(febrero).toMatchObject({ vigenteHasta: '2027-02-28', monto: 39_990, dias: 0 });
    const marzo = cobroDeSuscripcion({
      ...datos,
      diaCobro: 31,
      vigenteHasta: febrero.vigenteHasta,
      fechaPago: f('2027-02-27'),
    });
    expect(marzo).toMatchObject({ vigenteHasta: '2027-03-31', monto: 39_990, dias: 0 });
  });

  it('rechaza meses que no sean enteros desde 1', () => {
    expect(() => cobroDeSuscripcion({ ...datos, meses: 0 })).toThrow(RangeError);
    expect(() => cobroDeSuscripcion({ ...datos, meses: 1.5 })).toThrow(RangeError);
  });

  it('rechaza un día de cobro fuera de 1 a 31', () => {
    expect(() => cobroDeSuscripcion({ ...datos, diaCobro: 0 })).toThrow(RangeError);
    expect(() => cobroDeSuscripcion({ ...datos, diaCobro: 32 })).toThrow(RangeError);
  });

  it('expone los valores por defecto', () => {
    expect(DIA_COBRO_POR_DEFECTO).toBe(25);
    expect(DIAS_MINIMOS_PRIMER_TRAMO).toBe(7);
  });
});

const usoVacio: UsoGimnasio = {
  sociosTotal: 0,
  sociosActivos: 0,
  alDia: 0,
  porVencer: 0,
  vencidos: 0,
  morosos: 0,
  congelados: 0,
  planesActivos: 0,
  conCorreo: 0,
  pagos: 0,
  ultimoPago: null,
  ultimaAsistencia: null,
  asistencias30d: 0,
  adminUltimoLogin: null,
  adminCambioPassword: false,
  dispositivosActivos: 0,
  cartelesActivos: 0,
};

const usoCompleto: UsoGimnasio = {
  ...usoVacio,
  sociosTotal: 200,
  sociosActivos: 190,
  alDia: 150,
  porVencer: 20,
  vencidos: 10,
  morosos: 10,
  planesActivos: 3,
  conCorreo: 120,
  pagos: 400,
  ultimoPago: f('2026-12-10'),
  ultimaAsistencia: f('2026-12-10'),
  asistencias30d: 900,
  adminUltimoLogin: '2026-12-10T15:00:00.000Z',
  adminCambioPassword: true,
  dispositivosActivos: 1,
};

describe('puestaEnMarcha', () => {
  it('un gimnasio recién creado no tiene ningún paso cumplido', () => {
    const pasos = puestaEnMarcha(usoVacio);
    expect(pasos).toHaveLength(6);
    expect(pasos.every((paso) => !paso.cumplido)).toBe(true);
  });

  it('un gimnasio funcionando los tiene todos', () => {
    expect(puestaEnMarcha(usoCompleto).every((paso) => paso.cumplido)).toBe(true);
  });

  it('el administrador solo cuenta si entró y cambió su contraseña', () => {
    const soloEntro = { ...usoCompleto, adminCambioPassword: false };
    expect(puestaEnMarcha(soloEntro).find((p) => p.clave === 'admin')?.cumplido).toBe(false);
    const nuncaEntro = { ...usoCompleto, adminUltimoLogin: null };
    expect(puestaEnMarcha(nuncaEntro).find((p) => p.clave === 'admin')?.cumplido).toBe(false);
  });

  it('la asistencia cuenta con una tablet o con un cartel', () => {
    const conCartel = { ...usoCompleto, dispositivosActivos: 0, cartelesActivos: 1 };
    expect(puestaEnMarcha(conCartel).find((p) => p.clave === 'asistencia')?.cumplido).toBe(true);
    const sin = { ...usoCompleto, dispositivosActivos: 0 };
    expect(puestaEnMarcha(sin).find((p) => p.clave === 'asistencia')?.cumplido).toBe(false);
  });
});

describe('diasSinActividad', () => {
  it('es nulo si nunca hubo una señal', () => {
    expect(diasSinActividad(usoVacio, HOY)).toBeNull();
  });

  it('toma la señal más reciente', () => {
    const uso = {
      ...usoVacio,
      ultimoPago: f('2026-11-20'),
      ultimaAsistencia: f('2026-12-05'),
      adminUltimoLogin: '2026-12-01T12:00:00.000Z',
    };
    expect(diasSinActividad(uso, HOY)).toBe(5);
  });

  it('el ingreso del administrador cuenta con la fecha de Chile, no la de UTC', () => {
    // 02:00 UTC del 10 es el 9 a las 23:00 en Chile (verano, UTC-3).
    const uso = { ...usoVacio, adminUltimoLogin: '2026-12-10T02:00:00.000Z' };
    expect(diasSinActividad(uso, HOY)).toBe(1);
  });
});

describe('alertasDeGimnasio', () => {
  const datos = (cambios: Partial<DatosAlertas>): DatosAlertas => ({
    estado: 'activa',
    pruebaHasta: null,
    vigenteHasta: f('2027-01-10'),
    gimnasioActivo: true,
    creadoEn: '2026-10-01T12:00:00.000Z',
    uso: usoCompleto,
    topeSocios: null,
    hoy: HOY,
    ...cambios,
  });
  const claves = (d: DatosAlertas) => alertasDeGimnasio(d).map((a) => a.clave);

  it('un gimnasio sano no tiene alertas', () => {
    expect(claves(datos({}))).toEqual([]);
  });

  it('un gimnasio desactivado no genera alertas', () => {
    expect(claves(datos({ gimnasioActivo: false, estado: 'vencida' }))).toEqual([]);
  });

  it('avisa si vence pronto, hoy o ya venció', () => {
    expect(
      alertasDeGimnasio(datos({ estado: 'por_vencer', vigenteHasta: f('2026-12-13') }))[0]?.mensaje,
    ).toBe('Su mensualidad vence en 3 días.');
    expect(
      alertasDeGimnasio(datos({ estado: 'por_vencer', vigenteHasta: f('2026-12-10') }))[0]?.mensaje,
    ).toBe('Su mensualidad vence hoy.');
    expect(claves(datos({ estado: 'vencida', vigenteHasta: f('2026-12-08') }))).toEqual([
      'vencida',
    ]);
  });

  it('con más de 7 días de atraso sugiere suspender', () => {
    const alertas = alertasDeGimnasio(datos({ estado: 'vencida', vigenteHasta: f('2026-12-01') }));
    expect(alertas[0]).toMatchObject({ clave: 'suspender', gravedad: 'alta' });
    expect(alertas[0]?.mensaje).toContain('9 días');
  });

  it('avisa cuando la prueba está por terminar, pero no antes', () => {
    expect(
      claves(datos({ estado: 'en_prueba', vigenteHasta: null, pruebaHasta: f('2026-12-13') })),
    ).toEqual(['prueba_termina']);
    expect(
      claves(datos({ estado: 'en_prueba', vigenteHasta: null, pruebaHasta: f('2026-12-20') })),
    ).toEqual([]);
  });

  it('avisa si no tiene ni período pagado ni prueba', () => {
    expect(claves(datos({ estado: 'sin_pago', vigenteHasta: null }))).toEqual(['sin_pago']);
  });

  it('avisa primero que el gimnasio dijo que transfirió y falta confirmarlo', () => {
    const alertas = alertasDeGimnasio(
      datos({
        estado: 'vencida',
        vigenteHasta: f('2026-12-08'),
        avisoPago: { monto: 30_000, fechaPago: f('2026-12-09') },
      }),
    );
    expect(alertas.map((a) => a.clave)).toEqual(['aviso_pago', 'vencida']);
    expect(alertas[0]?.mensaje).toBe(
      'Avisó que transfirió $30.000 el 09-12-2026: falta confirmarlo.',
    );
    expect(claves(datos({ avisoPago: null }))).toEqual([]);
  });

  it('avisa si el gimnasio todavía no tiene un plan asignado', () => {
    expect(claves(datos({ estado: null, vigenteHasta: null }))).toEqual(['sin_suscripcion']);
  });

  it('avisa cuando lleva una semana sin actividad, pero no en un gimnasio nuevo', () => {
    const quieto = {
      ...usoCompleto,
      ultimoPago: f('2026-11-20'),
      ultimaAsistencia: f('2026-11-25'),
      adminUltimoLogin: '2026-11-25T12:00:00.000Z',
    };
    expect(claves(datos({ uso: quieto }))).toEqual(['sin_actividad']);
    expect(claves(datos({ uso: quieto, creadoEn: '2026-12-08T12:00:00.000Z' }))).toEqual([]);
  });

  it('avisa si el gimnasio no terminó de configurarse', () => {
    expect(claves(datos({ uso: { ...usoVacio, sociosTotal: 5 } }))).toEqual(['sin_terminar']);
  });

  it('un gimnasio suspendido o cancelado no recibe avisos de actividad', () => {
    expect(claves(datos({ estado: 'suspendida', uso: usoVacio }))).toEqual([]);
    expect(claves(datos({ estado: 'cancelada', uso: usoVacio }))).toEqual([]);
  });

  it('avisa que está cerca del tope de socios de su plan', () => {
    expect(claves(datos({ topeSocios: 200 }))).toEqual(['cerca_del_tope']); // 190 de 200 = 95 %
    expect(claves(datos({ topeSocios: 300 }))).toEqual([]);
    expect(claves(datos({ topeSocios: null }))).toEqual([]);
  });

  it('ordena de la más grave a la menos grave', () => {
    const alertas = alertasDeGimnasio(
      datos({ estado: 'vencida', vigenteHasta: f('2026-12-01'), topeSocios: 200 }),
    );
    expect(alertas.map((a) => a.gravedad)).toEqual(['alta', 'baja']);
  });
});

describe('describirVigencia', () => {
  const texto = (
    estado: Parameters<typeof describirVigencia>[0]['estado'],
    cambios: { pruebaHasta?: FechaISO | null; vigenteHasta?: FechaISO | null } = {},
  ) => describirVigencia({ estado, pruebaHasta: null, vigenteHasta: null, hoy: HOY, ...cambios });

  it('dice hasta cuándo está pagado y cuánto falta', () => {
    expect(texto('activa', { vigenteHasta: f('2027-01-10') })).toBe(
      'Pagado hasta el 10-01-2027 (en 31 días)',
    );
    expect(texto('por_vencer', { vigenteHasta: f('2026-12-10') })).toBe(
      'Pagado hasta el 10-12-2026 (hoy)',
    );
    expect(texto('por_vencer', { vigenteHasta: f('2026-12-11') })).toBe(
      'Pagado hasta el 11-12-2026 (en 1 día)',
    );
  });

  it('cuando está vencida dice hace cuánto', () => {
    expect(texto('vencida', { vigenteHasta: f('2026-12-05') })).toBe(
      'Venció el 05-12-2026 (hace 5 días)',
    );
  });

  it('en prueba dice hasta cuándo', () => {
    expect(texto('en_prueba', { pruebaHasta: f('2026-12-24') })).toBe(
      'Prueba hasta el 24-12-2026 (en 14 días)',
    );
  });

  it('los demás estados no inventan fechas', () => {
    expect(texto('sin_pago')).toBe('Sin período pagado');
    expect(texto('suspendida', { vigenteHasta: f('2027-01-10') })).toBe('Suspendida');
    expect(texto('cancelada')).toBe('Cancelada');
  });
});

describe('cobroParaPasarAPro', () => {
  const datos = (
    estado: EstadoSuscripcion,
    vigenteHasta: string | null,
    otros: Partial<Parameters<typeof cobroParaPasarAPro>[0]> = {},
  ): Parameters<typeof cobroParaPasarAPro>[0] => ({
    estado,
    precioActual: 39_990,
    precioPro: 59_990,
    vigenteHasta: vigenteHasta === null ? null : f(vigenteHasta),
    hoy: f('2026-12-14'),
    mensualidadPro: 59_990,
    ...otros,
  });

  it('cobra solo la diferencia por los días que quedan pagados', () => {
    expect(cobroParaPasarAPro(datos('activa', '2026-12-29'))).toEqual({
      tipo: 'diferencia',
      monto: 10_000,
      meses: 0,
      dias: 15,
    });
  });

  it('cobra la diferencia por cada mes completo que queda', () => {
    expect(cobroParaPasarAPro(datos('activa', '2027-01-14'))).toEqual({
      tipo: 'diferencia',
      monto: 20_000,
      meses: 1,
      dias: 0,
    });
    expect(cobroParaPasarAPro(datos('activa', '2027-06-14'))).toEqual({
      tipo: 'diferencia',
      monto: 120_000,
      meses: 6,
      dias: 0,
    });
  });

  it('suma los meses completos y los días sobrantes, redondeando', () => {
    // 20_000 × 7 / 30 = 4_666,67 → 4_667
    expect(cobroParaPasarAPro(datos('activa', '2027-01-21'))).toEqual({
      tipo: 'diferencia',
      monto: 24_667,
      meses: 1,
      dias: 7,
    });
  });

  it('si vence hoy no queda nada pagado y no cobra', () => {
    expect(cobroParaPasarAPro(datos('por_vencer', '2026-12-14'))).toEqual({
      tipo: 'diferencia',
      monto: 0,
      meses: 0,
      dias: 0,
    });
  });

  it('un tramo de más de 30 días cuenta como máximo 30 (mes de 31 días)', () => {
    expect(cobroParaPasarAPro(datos('por_vencer', '2026-12-31', { hoy: f('2026-12-01') }))).toEqual(
      { tipo: 'diferencia', monto: 20_000, meses: 0, dias: 30 },
    );
  });

  it('con un precio especial igual o mayor que el Pro, la diferencia es 0', () => {
    for (const precioActual of [59_990, 65_000]) {
      expect(cobroParaPasarAPro(datos('activa', '2027-06-14', { precioActual }))).toEqual({
        tipo: 'diferencia',
        monto: 0,
        meses: 6,
        dias: 0,
      });
    }
  });

  it('en prueba no cobra nada', () => {
    expect(cobroParaPasarAPro(datos('en_prueba', null))).toEqual({
      tipo: 'sin_cobro',
      monto: 0,
      meses: 0,
      dias: 0,
    });
  });

  it('vencida o sin pago cobra una mensualidad del Pro', () => {
    for (const estado of ['vencida', 'sin_pago'] as const) {
      expect(cobroParaPasarAPro(datos(estado, '2026-12-01', { mensualidadPro: 19_997 }))).toEqual({
        tipo: 'mensualidad',
        monto: 19_997,
        meses: 1,
        dias: 0,
      });
    }
  });

  it('activa o por vencer sin fecha de vigencia se trata como sin pago', () => {
    for (const estado of ['activa', 'por_vencer'] as const) {
      expect(cobroParaPasarAPro(datos(estado, null, { mensualidadPro: 19_997 }))).toEqual({
        tipo: 'mensualidad',
        monto: 19_997,
        meses: 1,
        dias: 0,
      });
    }
  });

  it('una suscripción suspendida o cancelada no puede pasar a Pro', () => {
    for (const estado of ['suspendida', 'cancelada'] as const) {
      expect(() => cobroParaPasarAPro(datos(estado, '2027-01-14'))).toThrow(RangeError);
    }
  });
});
