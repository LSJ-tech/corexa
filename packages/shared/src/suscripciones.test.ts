import { describe, expect, it } from 'vitest';
import type { FechaISO } from './fechas.js';
import {
  alertasDeGimnasio,
  calcularEstadoSuscripcion,
  corresponderiaSuspender,
  describirVigencia,
  diasDeAtraso,
  diasSinActividad,
  estaPagando,
  extenderSuscripcion,
  puestaEnMarcha,
  type DatosAlertas,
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

describe('extenderSuscripcion', () => {
  it('el primer pago, sin prueba, cuenta desde la fecha del pago', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: null,
        pruebaHasta: null,
        diaCobro: null,
        fechaPago: f('2026-12-10'),
        meses: 1,
      }),
    ).toEqual({ vencimientoAnterior: null, vigenteHasta: f('2027-01-10'), diaCobro: 10 });
  });

  it('el primer pago durante la prueba suma desde donde termina la prueba', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: null,
        pruebaHasta: f('2026-12-15'),
        diaCobro: null,
        fechaPago: f('2026-12-10'),
        meses: 1,
      }),
    ).toEqual({ vencimientoAnterior: null, vigenteHasta: f('2027-01-15'), diaCobro: 15 });
  });

  it('el primer pago después de terminada la prueba cuenta desde el pago', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: null,
        pruebaHasta: f('2026-12-01'),
        diaCobro: null,
        fechaPago: f('2026-12-10'),
        meses: 1,
      }).vigenteHasta,
    ).toBe('2027-01-10');
  });

  it('pagando a tiempo suma al vencimiento y no corre el día', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: f('2026-12-15'),
        pruebaHasta: null,
        diaCobro: 15,
        fechaPago: f('2026-12-12'),
        meses: 1,
      }),
    ).toEqual({
      vencimientoAnterior: f('2026-12-15'),
      vigenteHasta: f('2027-01-15'),
      diaCobro: 15,
    });
  });

  it('pagar el mismo día del vencimiento todavía es a tiempo', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: f('2026-12-10'),
        pruebaHasta: null,
        diaCobro: 10,
        fechaPago: f('2026-12-10'),
        meses: 1,
      }).vigenteHasta,
    ).toBe('2027-01-10');
  });

  it('pagando atrasado cuenta desde el pago, sin acumular meses, y cambia el día de cobro', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: f('2026-10-15'),
        pruebaHasta: null,
        diaCobro: 15,
        fechaPago: f('2026-12-20'),
        meses: 1,
      }),
    ).toEqual({
      vencimientoAnterior: f('2026-10-15'),
      vigenteHasta: f('2027-01-20'),
      diaCobro: 20,
    });
  });

  it('un día 31 no se va corriendo al pasar por meses cortos', () => {
    const febrero = extenderSuscripcion({
      vigenteHasta: f('2027-01-31'),
      pruebaHasta: null,
      diaCobro: 31,
      fechaPago: f('2027-01-25'),
      meses: 1,
    });
    expect(febrero.vigenteHasta).toBe('2027-02-28');
    const marzo = extenderSuscripcion({
      vigenteHasta: febrero.vigenteHasta,
      pruebaHasta: null,
      diaCobro: febrero.diaCobro,
      fechaPago: f('2027-02-27'),
      meses: 1,
    });
    expect(marzo.vigenteHasta).toBe('2027-03-31');
  });

  it('un pago de varios meses los suma todos', () => {
    expect(
      extenderSuscripcion({
        vigenteHasta: f('2026-12-15'),
        pruebaHasta: null,
        diaCobro: 15,
        fechaPago: f('2026-12-10'),
        meses: 12,
      }).vigenteHasta,
    ).toBe('2027-12-15');
  });

  it('rechaza meses que no sean enteros desde 1', () => {
    const datos = {
      vigenteHasta: null,
      pruebaHasta: null,
      diaCobro: null,
      fechaPago: f('2026-12-10'),
    };
    expect(() => extenderSuscripcion({ ...datos, meses: 0 })).toThrow(RangeError);
    expect(() => extenderSuscripcion({ ...datos, meses: 1.5 })).toThrow(RangeError);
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
