import { describe, expect, it } from 'vitest';
import {
  dateAFecha,
  diferenciaEnDias,
  fechaADate,
  formatearFecha,
  hoyEnChile,
  parsearFechaChilena,
  parsearFechaISO,
  sumarDias,
  type FechaISO,
} from './fechas.js';

function fecha(valor: string): FechaISO {
  const resultado = parsearFechaISO(valor);
  if (resultado === null) throw new Error(`Fecha de prueba inválida: ${valor}`);
  return resultado;
}

describe('hoyEnChile', () => {
  it('no depende de la zona horaria del servidor', () => {
    // vitest.config.ts corre los tests con TZ=Pacific/Kiritimati (UTC+14).
    expect(process.env.TZ).toBe('Pacific/Kiritimati');
    expect(hoyEnChile(new Date('2026-11-26T15:00:00Z'))).toBe('2026-11-26');
  });

  it('en horario de verano (UTC-3) cambia de día a las 03:00 UTC', () => {
    expect(hoyEnChile(new Date('2026-11-26T02:59:00Z'))).toBe('2026-11-25');
    expect(hoyEnChile(new Date('2026-11-26T03:00:00Z'))).toBe('2026-11-26');
  });

  it('en horario de invierno (UTC-4) cambia de día a las 04:00 UTC', () => {
    expect(hoyEnChile(new Date('2026-07-15T03:59:00Z'))).toBe('2026-07-14');
    expect(hoyEnChile(new Date('2026-07-15T04:00:00Z'))).toBe('2026-07-15');
  });

  it('respeta el paso a horario de invierno (domingo 5 de abril de 2026)', () => {
    // A las 00:00 del domingo los relojes vuelven a las 23:00 del sábado.
    expect(hoyEnChile(new Date('2026-04-05T02:30:00Z'))).toBe('2026-04-04');
    expect(hoyEnChile(new Date('2026-04-05T03:30:00Z'))).toBe('2026-04-04');
    expect(hoyEnChile(new Date('2026-04-05T04:00:00Z'))).toBe('2026-04-05');
  });

  it('respeta el paso a horario de verano (domingo 6 de septiembre de 2026)', () => {
    // A las 00:00 del domingo los relojes saltan a la 01:00.
    expect(hoyEnChile(new Date('2026-09-06T03:59:00Z'))).toBe('2026-09-05');
    expect(hoyEnChile(new Date('2026-09-06T04:00:00Z'))).toBe('2026-09-06');
  });
});

describe('parsearFechaISO', () => {
  it.each([['2026-11-26'], ['2028-02-29'], ['1900-01-01'], ['2100-12-31']])(
    'acepta %j',
    (valor) => {
      expect(parsearFechaISO(valor)).toBe(valor);
    },
  );

  it.each([
    ['día inexistente', '2026-02-30'],
    ['29 de febrero en año no bisiesto', '2027-02-29'],
    ['mes 13', '2026-13-01'],
    ['sin ceros', '2026-1-5'],
    ['con hora', '2026-11-26T00:00:00Z'],
    ['año fuera de rango', '1899-12-31'],
    ['vacío', ''],
  ])('rechaza una fecha %s (%j)', (_motivo, valor) => {
    expect(parsearFechaISO(valor)).toBeNull();
  });
});

describe('sumarDias', () => {
  it('suma y resta días sin corrimientos', () => {
    expect(sumarDias(fecha('2026-11-26'), 30)).toBe('2026-12-26');
    expect(sumarDias(fecha('2026-12-31'), 1)).toBe('2027-01-01');
    expect(sumarDias(fecha('2028-02-28'), 1)).toBe('2028-02-29');
    expect(sumarDias(fecha('2026-03-01'), -1)).toBe('2026-02-28');
    expect(sumarDias(fecha('2026-11-26'), 0)).toBe('2026-11-26');
  });

  it('no se desfasa al cruzar los cambios de horario de Chile', () => {
    expect(sumarDias(fecha('2026-04-04'), 1)).toBe('2026-04-05');
    expect(sumarDias(fecha('2026-04-05'), 1)).toBe('2026-04-06');
    expect(sumarDias(fecha('2026-09-05'), 1)).toBe('2026-09-06');
    expect(sumarDias(fecha('2026-09-06'), 1)).toBe('2026-09-07');
  });

  it('rechaza días que no son enteros', () => {
    expect(() => sumarDias(fecha('2026-11-26'), 1.5)).toThrow(RangeError);
  });
});

describe('diferenciaEnDias', () => {
  it('cuenta días calendario (desde - hasta)', () => {
    expect(diferenciaEnDias(fecha('2026-11-29'), fecha('2026-11-26'))).toBe(3);
    expect(diferenciaEnDias(fecha('2026-11-26'), fecha('2026-11-26'))).toBe(0);
    expect(diferenciaEnDias(fecha('2026-11-25'), fecha('2026-11-26'))).toBe(-1);
    expect(diferenciaEnDias(fecha('2027-01-01'), fecha('2026-01-01'))).toBe(365);
  });

  it('no se desfasa al cruzar los cambios de horario de Chile', () => {
    expect(diferenciaEnDias(fecha('2026-04-10'), fecha('2026-04-01'))).toBe(9);
    expect(diferenciaEnDias(fecha('2026-09-10'), fecha('2026-09-01'))).toBe(9);
  });
});

describe('formatearFecha', () => {
  it('muestra dd-mm-aaaa', () => {
    expect(formatearFecha(fecha('2026-11-05'))).toBe('05-11-2026');
  });
});

describe('parsearFechaChilena', () => {
  it.each([
    ['05-11-2026', '2026-11-05'],
    ['5-11-2026', '2026-11-05'],
    ['05/11/2026', '2026-11-05'],
    [' 29-02-2028 ', '2028-02-29'],
  ])('lee %j como %j', (texto, esperado) => {
    expect(parsearFechaChilena(texto)).toBe(esperado);
  });

  it.each([['31-02-2026'], ['2026-11-05'], ['05-11-26'], ['05.11.2026'], ['']])(
    'rechaza %j',
    (texto) => {
      expect(parsearFechaChilena(texto)).toBeNull();
    },
  );
});

describe('conversión con columnas date de PostgreSQL', () => {
  it('fechaADate entrega la medianoche UTC de ese día', () => {
    expect(fechaADate(fecha('2026-11-26')).toISOString()).toBe('2026-11-26T00:00:00.000Z');
  });

  it('dateAFecha lee el día en UTC, sin aplicar la zona horaria local', () => {
    // Prisma entrega las columnas date como medianoche UTC.
    expect(dateAFecha(new Date('2026-11-26T00:00:00.000Z'))).toBe('2026-11-26');
  });

  it('ida y vuelta conserva el día', () => {
    expect(dateAFecha(fechaADate(fecha('2026-04-05')))).toBe('2026-04-05');
  });

  it('dateAFecha rechaza una fecha que no es medianoche UTC', () => {
    expect(() => dateAFecha(new Date('2026-11-26T03:00:00.000Z'))).toThrow(RangeError);
  });
});
