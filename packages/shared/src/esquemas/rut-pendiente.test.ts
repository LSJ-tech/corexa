import { describe, expect, it } from 'vitest';
import { ACCIONES_AUDITORIA } from '../auditoria.js';
import {
  esquemaCompletarRut,
  esquemaCrearSocio,
  esquemaEditarSocio,
  esquemaEliminarDatosSocio,
  esquemaFiltrosSocios,
  esquemaSocioResumen,
} from './gestion.js';
import { esquemaFilaRevisada } from './importaciones.js';

const socioSinRut = {
  nombre: 'Ana',
  apellido: 'Soto',
  telefono: '+56912345678',
  aceptaWhatsapp: false,
  aceptaCorreo: false,
};

describe('RUT al crear y editar', () => {
  it('crear un socio sigue exigiendo RUT', () => {
    const resultado = esquemaCrearSocio.safeParse({
      ...socioSinRut,
      membresia: { planId: '00000000-0000-7000-8000-000000000000', inicio: '2026-12-01' },
    });
    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues.map((i) => i.path.join('.'))).toEqual(['rut']);
  });

  it('editar acepta un cuerpo sin RUT, y sigue validando el que venga', () => {
    expect(esquemaEditarSocio.safeParse({ ...socioSinRut, activo: true }).success).toBe(true);
    expect(
      esquemaEditarSocio.safeParse({ ...socioSinRut, activo: true, rut: '12.345.678-9' }).success,
    ).toBe(false);
  });
});

describe('panel nuevo con una API anterior', () => {
  it('una respuesta sin rutPendiente se lee como socio con su RUT', () => {
    const campo = esquemaSocioResumen.shape.rutPendiente;
    expect(campo.parse(undefined)).toBe(false);
  });
});

describe('completar el RUT', () => {
  it('normaliza un RUT válido y rechaza uno con el dígito incorrecto', () => {
    expect(esquemaCompletarRut.parse({ rut: '12.345.678-5' })).toEqual({ rut: '12345678-5' });
    expect(esquemaCompletarRut.safeParse({ rut: '12.345.678-9' }).success).toBe(false);
  });
});

describe('confirmar la eliminación de datos', () => {
  it('acepta el RUT o el nombre completo', () => {
    expect(esquemaEliminarDatosSocio.parse({ rut: '12.345.678-5' })).toEqual({
      rut: '12345678-5',
    });
    expect(esquemaEliminarDatosSocio.parse({ nombreCompleto: ' Ana Soto ' })).toEqual({
      nombreCompleto: 'Ana Soto',
    });
  });

  it.each([
    [{ rut: '12.345.678-5', nombreCompleto: 'Ana Soto' }],
    [{}],
    [{ nombreCompleto: '   ' }],
  ])('rechaza %o', (cuerpo) => {
    expect(esquemaEliminarDatosSocio.safeParse(cuerpo).success).toBe(false);
  });
});

describe('errores al confirmar la eliminación', () => {
  it('un RUT mal escrito se informa en el campo rut', () => {
    const resultado = esquemaEliminarDatosSocio.safeParse({ rut: '12.345.678-9' });
    expect(resultado.error?.issues.map((i) => i.path.join('.'))).toEqual(['rut']);
  });
});

describe('respuestas con RUT pendiente', () => {
  it('un socio puede venir sin RUT y marcado como pendiente', () => {
    const resumen = {
      id: 'x',
      rut: null,
      rutPendiente: true,
      nombre: 'Ana',
      apellido: 'Soto',
      telefono: '+56912345678',
      email: null,
      activo: true,
      plan: null,
      precioRenovacion: null,
      mesesAdeudados: 0,
      vencimiento: null,
      diasParaVencer: null,
      estadoMembresia: null,
      estadoCobranza: null,
    };
    expect(esquemaSocioResumen.parse(resumen)).toMatchObject({ rut: null, rutPendiente: true });
  });

  it('el filtro Sin RUT solo admite "si"', () => {
    expect(esquemaFiltrosSocios.parse({ rutPendiente: 'si' }).rutPendiente).toBe('si');
    expect(esquemaFiltrosSocios.safeParse({ rutPendiente: 'no' }).success).toBe(false);
  });

  it('una fila revisada de importación puede venir sin RUT', () => {
    const fila = {
      fila: 2,
      estado: 'valida',
      errores: [],
      datos: {
        rut: null,
        nombre: 'Ana',
        apellido: 'Soto',
        telefono: '+56912345678',
        email: null,
        planId: null,
        plan: null,
        vencimiento: null,
        activo: false,
        fechaIngreso: null,
        sexo: null,
        aceptaWhatsapp: false,
        aceptaCorreo: false,
      },
    };
    expect(esquemaFilaRevisada.parse(fila).datos?.rut).toBeNull();
  });

  it('completar el RUT tiene su propia acción de auditoría', () => {
    expect(ACCIONES_AUDITORIA.SOCIO_RUT_COMPLETAR).toBe('socio.rut_completar');
  });
});
