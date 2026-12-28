import { describe, expect, it } from 'vitest';
import { configurarValidacion } from '../validacion.js';
import {
  esquemaEmail,
  esquemaEmailDeCuenta,
  esquemaFecha,
  esquemaPesos,
  esquemaRut,
  esquemaTelefono,
  MONTO_MAXIMO,
} from './campos.js';

configurarValidacion();

function primerMensaje(resultado: { success: boolean; error?: { issues: { message: string }[] } }) {
  return resultado.error?.issues[0]?.message;
}

describe('esquemaRut', () => {
  it('entrega el RUT normalizado', () => {
    expect(esquemaRut.parse(' 12.345.678-5 ')).toBe('12345678-5');
  });

  it('rechaza un RUT inválido con un mensaje para el usuario', () => {
    const resultado = esquemaRut.safeParse('12.345.678-9');
    expect(resultado.success).toBe(false);
    expect(primerMensaje(resultado)).toMatch(/RUT válido/);
  });

  it('rechaza valores que no son texto', () => {
    expect(esquemaRut.safeParse(12345678).success).toBe(false);
  });
});

describe('esquemaTelefono', () => {
  it('entrega el teléfono en E.164', () => {
    expect(esquemaTelefono.parse('9 1234 5678')).toBe('+56912345678');
  });

  it('rechaza un teléfono inválido con un mensaje para el usuario', () => {
    const resultado = esquemaTelefono.safeParse('1234');
    expect(primerMensaje(resultado)).toMatch(/teléfono chileno válido/);
  });
});

describe('esquemaEmailDeCuenta', () => {
  it('rechaza el dominio de las cuentas eliminadas', () => {
    expect(esquemaEmailDeCuenta.safeParse('Alguien@Eliminado.invalid ').success).toBe(false);
    expect(esquemaEmailDeCuenta.parse('alguien@example.com')).toBe('alguien@example.com');
  });
});

describe('esquemaEmail', () => {
  it('normaliza a minúsculas y sin espacios', () => {
    expect(esquemaEmail.parse('  Socia.Uno@Example.COM ')).toBe('socia.uno@example.com');
  });

  it.each([['sin-arroba'], ['a@b'], [''], [`${'a'.repeat(250)}@example.com`]])(
    'rechaza %j',
    (valor) => {
      expect(esquemaEmail.safeParse(valor).success).toBe(false);
    },
  );
});

describe('esquemaFecha', () => {
  it('acepta AAAA-MM-DD válidas', () => {
    expect(esquemaFecha.parse('2026-11-26')).toBe('2026-11-26');
  });

  it('rechaza fechas que no existen', () => {
    expect(primerMensaje(esquemaFecha.safeParse('2026-02-30'))).toMatch(/fecha válida/);
  });
});

describe('esquemaPesos', () => {
  it('acepta pesos enteros desde 0 hasta el máximo de la base de datos', () => {
    expect(esquemaPesos.parse(0)).toBe(0);
    expect(esquemaPesos.parse(25000)).toBe(25000);
    expect(esquemaPesos.parse(MONTO_MAXIMO)).toBe(MONTO_MAXIMO);
  });

  it.each([[-1], [25000.5], [MONTO_MAXIMO + 1], ['25000']])('rechaza %j', (valor) => {
    expect(esquemaPesos.safeParse(valor).success).toBe(false);
  });
});
