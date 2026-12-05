import { describe, expect, it } from 'vitest';
import { tienePermiso } from '../permisos.js';
import {
  esquemaCrearSolicitud,
  esquemaResolverSolicitud,
  PERMISO_DE_SOLICITUD,
  TIPOS_SOLICITUD,
  VENCIMIENTO_SOLICITUD_MINUTOS,
} from './solicitudes.js';

const ID = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';

describe('esquemaCrearSolicitud', () => {
  it('acepta anular un pago y autorizar un ingreso', () => {
    expect(
      esquemaCrearSolicitud.safeParse({ tipo: 'anular_pago', pagoId: ID, motivo: 'Cobro doble' })
        .success,
    ).toBe(true);
    expect(
      esquemaCrearSolicitud.safeParse({ tipo: 'autorizar_ingreso', socioId: ID, motivo: 'Pagó' })
        .success,
    ).toBe(true);
  });

  it('rechaza un tipo desconocido, un motivo corto y campos de más', () => {
    const malos = [
      { tipo: 'borrar_todo', pagoId: ID, motivo: 'Cobro doble' },
      { tipo: 'anular_pago', pagoId: ID, motivo: 'no' },
      { tipo: 'autorizar_ingreso', socioId: ID, motivo: 'a' },
      { tipo: 'anular_pago', pagoId: ID, motivo: 'Cobro doble', gimnasioId: ID },
      { tipo: 'anular_pago', pagoId: 'no-es-uuid', motivo: 'Cobro doble' },
    ];
    for (const malo of malos) expect(esquemaCrearSolicitud.safeParse(malo).success).toBe(false);
  });

  it('el motivo se recorta y tiene tope', () => {
    const largo = 'x'.repeat(301);
    expect(
      esquemaCrearSolicitud.safeParse({ tipo: 'anular_pago', pagoId: ID, motivo: largo }).success,
    ).toBe(false);
    const ok = esquemaCrearSolicitud.parse({
      tipo: 'anular_pago',
      pagoId: ID,
      motivo: '  Cobro doble ',
    });
    expect(ok.motivo).toBe('Cobro doble');
  });
});

describe('esquemaResolverSolicitud', () => {
  it('aprobar no lleva motivo; rechazar lo exige', () => {
    expect(esquemaResolverSolicitud.safeParse({ decision: 'aprobar' }).success).toBe(true);
    expect(esquemaResolverSolicitud.safeParse({ decision: 'rechazar' }).success).toBe(false);
    expect(
      esquemaResolverSolicitud.safeParse({ decision: 'rechazar', motivo: 'No corresponde' })
        .success,
    ).toBe(true);
  });
});

describe('constantes', () => {
  it('cada tipo apunta a un permiso real que tienen administrador y staff y no el entrenador', () => {
    for (const tipo of TIPOS_SOLICITUD) {
      const permiso = PERMISO_DE_SOLICITUD[tipo];
      expect(tienePermiso('admin', permiso)).toBe(true);
      expect(tienePermiso('staff', permiso)).toBe(true);
      expect(tienePermiso('entrenador', permiso)).toBe(false);
    }
  });

  it('el ingreso vence antes que la anulación de un pago', () => {
    expect(VENCIMIENTO_SOLICITUD_MINUTOS.autorizar_ingreso).toBe(10);
    expect(VENCIMIENTO_SOLICITUD_MINUTOS.anular_pago).toBe(24 * 60);
  });
});
