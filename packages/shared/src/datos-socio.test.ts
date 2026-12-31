import { describe, expect, it } from 'vitest';
import {
  bajaMasReciente,
  compararDatos,
  esLaDelEnvio,
  permisosNuevos,
  textoDeudaAlAprobar,
  textoEnviado,
  textoFichasPorCompletar,
  textoPorAprobar,
} from './datos-socio.js';
import type { FechaISO } from './fechas.js';
import type { DuracionPlan } from './pagos.js';

const ENVIO = {
  nombre: 'Ana',
  apellido: 'Ejemplo',
  rut: '12345678-5',
  fechaNacimiento: '2011-05-14',
  telefono: '+56911112222',
  email: 'ana@ejemplo.cl',
  aceptaWhatsapp: true,
  aceptaCorreo: true,
};

const FICHA = {
  nombre: 'Ana',
  apellido: 'Ejemplo',
  rut: '12345678-5',
  fechaNacimiento: '2011-05-14',
  telefono: '+56911112222',
  email: 'ana@ejemplo.cl',
};

const estados = (ficha: Parameters<typeof compararDatos>[1], envio = ENVIO) =>
  Object.fromEntries(compararDatos(envio, ficha).map((c) => [c.campo, c.estado]));

describe('compararDatos', () => {
  it('con todo igual, no hay nada que cambiar', () => {
    expect(estados(FICHA)).toEqual({
      nombre: 'igual',
      apellido: 'igual',
      rut: 'igual',
      fechaNacimiento: 'igual',
      telefono: 'igual',
      email: 'igual',
    });
  });

  it('lo que la ficha no tiene se completa', () => {
    const vacia = {
      nombre: 'Ana',
      apellido: '',
      rut: null,
      fechaNacimiento: null,
      telefono: null,
      email: null,
    };
    expect(estados(vacia)).toEqual({
      nombre: 'igual',
      apellido: 'completa',
      rut: 'completa',
      fechaNacimiento: 'completa',
      telefono: 'completa',
      email: 'completa',
    });
  });

  it('un RUT pendiente se completa aunque venga el provisorio', () => {
    expect(estados({ ...FICHA, rut: '99000001-0', rutPendiente: true }).rut).toBe('completa');
  });

  it('mayúsculas, tildes y espacios de un nombre no son una diferencia', () => {
    const ficha = { ...FICHA, nombre: 'ÁNA', apellido: '  ejemplo ' };
    expect(estados(ficha)).toMatchObject({ nombre: 'igual', apellido: 'igual' });
  });

  it('lo que es otra cosa es distinto', () => {
    const otra = {
      nombre: 'Berta',
      apellido: 'Prueba',
      rut: '11111111-1',
      fechaNacimiento: '2000-01-31',
      telefono: '+56933334444',
      email: 'otra@ejemplo.cl',
    };
    expect(new Set(Object.values(estados(otra)))).toEqual(new Set(['distinto']));
  });

  it('solo devuelve lo que el socio envió', () => {
    const campos = compararDatos({ ...ENVIO, email: null }, FICHA).map((c) => c.campo);
    expect(campos).toEqual(['nombre', 'apellido', 'rut', 'fechaNacimiento', 'telefono']);
  });

  it('un envío anterior, sin fecha de nacimiento, no la compara', () => {
    const campos = compararDatos({ ...ENVIO, fechaNacimiento: null }, FICHA).map((c) => c.campo);
    expect(campos).not.toContain('fechaNacimiento');
  });
});

describe('esLaDelEnvio', () => {
  it('no la cambian las mayúsculas, las tildes ni los espacios del nombre', () => {
    expect(esLaDelEnvio({ ...ENVIO, nombre: ' ÁNA', apellido: 'ejemplo' }, ENVIO)).toBe(true);
  });

  it('sin correo en ninguno de los dos sigue siendo la misma', () => {
    const sinCorreo = { ...ENVIO, email: null };
    expect(esLaDelEnvio(sinCorreo, sinCorreo)).toBe(true);
  });

  it.each([
    ['nombre', { nombre: 'Berta' }],
    ['apellido', { apellido: 'Prueba' }],
    ['teléfono', { telefono: '+56933334444' }],
    ['correo', { email: null }],
  ])('es otra si cambia el %s', (_dato, cambio) => {
    expect(esLaDelEnvio({ ...ENVIO, ...cambio }, ENVIO)).toBe(false);
  });
});

describe('permisosNuevos', () => {
  it('valen para el número y el correo con que se dieron', () => {
    expect(permisosNuevos(ENVIO, FICHA)).toEqual({ whatsapp: true, correo: true });
    expect(permisosNuevos(ENVIO, { telefono: '+56933334444', email: null })).toEqual({
      whatsapp: false,
      correo: false,
    });
  });

  it('sin marcar la casilla no hay permiso', () => {
    const sinMarcar = { ...ENVIO, aceptaWhatsapp: false, aceptaCorreo: false };
    expect(permisosNuevos(sinMarcar, FICHA)).toEqual({ whatsapp: false, correo: false });
  });

  it.each([
    ['antes de la BAJA', '2026-05-01T12:00:00Z', false],
    ['en el mismo instante', '2026-05-02T12:00:00Z', false],
    ['después de la BAJA', '2026-05-03T12:00:00Z', true],
  ])('WhatsApp marcado %s', (_caso, enviadoEn, whatsapp) => {
    const ficha = { ...FICHA, whatsappBajaEn: '2026-05-02T12:00:00.000Z' };
    expect(permisosNuevos({ ...ENVIO, enviadoEn }, ficha)).toEqual({ whatsapp, correo: true });
  });

  it.each([
    ['antes de la baja', '2026-05-01T12:00:00Z', false],
    ['en el mismo instante', '2026-05-02T12:00:00Z', false],
    ['después de la baja', '2026-05-03T12:00:00Z', true],
  ])('correo marcado %s', (_caso, enviadoEn, correo) => {
    const ficha = { ...FICHA, correoBajaEn: '2026-05-02T12:00:00.000Z' };
    expect(permisosNuevos({ ...ENVIO, enviadoEn }, ficha)).toEqual({ whatsapp: true, correo });
  });

  it('sin correo enviado no hay permiso de correo', () => {
    expect(permisosNuevos({ ...ENVIO, email: null }, { ...FICHA, email: null }).correo).toBe(false);
  });
});

describe('bajaMasReciente', () => {
  const antes = '2026-05-01T12:00:00.000Z';
  const despues = '2026-05-02T12:00:00.000Z';

  it('devuelve la posterior, venga primero o segunda', () => {
    expect(bajaMasReciente(antes, despues)).toBe(despues);
    expect(bajaMasReciente(despues, antes)).toBe(despues);
  });

  it('con una sola, esa; sin ninguna, null', () => {
    expect(bajaMasReciente(null, antes)).toBe(antes);
    expect(bajaMasReciente(antes, undefined)).toBe(antes);
    expect(bajaMasReciente(null, undefined)).toBeNull();
  });
});

describe('textoFichasPorCompletar', () => {
  it('cuenta las que faltan, con separador de miles', () => {
    expect(textoFichasPorCompletar(214, 327)).toBe('Faltan 214 de 327 fichas por completar');
    expect(textoFichasPorCompletar(1200, 2500)).toBe('Faltan 1.200 de 2.500 fichas por completar');
  });

  it('usa el singular', () => {
    expect(textoFichasPorCompletar(1, 327)).toBe('Falta 1 de 327 fichas por completar');
    expect(textoFichasPorCompletar(1, 1)).toBe('Falta 1 de 1 ficha por completar');
  });

  it('dice que están todas completas', () => {
    expect(textoFichasPorCompletar(0, 327)).toBe('Todas las fichas están completas.');
  });
});

describe('textoPorAprobar', () => {
  it('cuenta los envíos', () => {
    expect(textoPorAprobar(12)).toBe('12 por aprobar');
    expect(textoPorAprobar(1)).toBe('1 por aprobar');
    expect(textoPorAprobar(1500)).toBe('1.500 por aprobar');
  });
});

describe('textoEnviado', () => {
  const ahora = new Date('2027-01-15T15:00:00Z');

  it('lo de hoy en Chile muestra solo la hora', () => {
    expect(textoEnviado(new Date('2027-01-15T12:05:00Z'), ahora)).toBe('enviado hoy 09:05');
  });

  it('lo de otro día muestra la fecha, según el día en Chile y no en UTC', () => {
    // 02:00 UTC del 15 todavía es el 14 en Chile.
    expect(textoEnviado(new Date('2027-01-15T02:00:00Z'), ahora)).toBe(
      'enviado el 14-01-2027 23:00',
    );
  });
});

describe('textoDeudaAlAprobar', () => {
  const hoy = '2027-03-20' as FechaISO;
  const mensual = { duracionDias: 30, duracionMeses: 1, precio: 25_000 };
  const porDias = { duracionDias: 30, duracionMeses: null, precio: 20_000 };
  const texto = (vencimiento: string, plan: DuracionPlan & { precio: number }) =>
    textoDeudaAlAprobar({ vencimiento: vencimiento as FechaISO, hoy, plan });

  it('queda al día hasta el mismo día del vencimiento', () => {
    expect(texto('2027-03-20', mensual)).toBe('Queda al día');
    expect(texto('2027-04-15', porDias)).toBe('Queda al día');
  });

  it('dice los meses y el monto que debe', () => {
    expect(texto('2027-03-19', mensual)).toBe('Queda debiendo 1 mes: $25.000');
    expect(texto('2027-02-10', mensual)).toBe('Queda debiendo 2 meses: $50.000');
  });

  it('un plan de varios meses muestra solo el monto: sus periodos no son meses', () => {
    const trimestral = { duracionDias: 90, duracionMeses: 3, precio: 60_000 };
    expect(texto('2027-03-19', trimestral)).toBe('Queda debiendo: $60.000');
    expect(texto('2026-12-10', trimestral)).toBe('Queda debiendo: $120.000');
  });

  it('un plan por días vencido debe un periodo, sin contar meses', () => {
    expect(texto('2027-01-01', porDias)).toBe('Queda debiendo: $20.000');
  });
});
