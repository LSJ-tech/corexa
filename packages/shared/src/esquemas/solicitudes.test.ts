import { describe, expect, it } from 'vitest';
import { tienePermiso } from '../permisos.js';
import {
  esquemaCrearSolicitud,
  esquemaResolverSolicitud,
  esquemaSolicitud,
  PERMISO_DE_SOLICITUD,
  puedePedir,
  puedeResolver,
  TIPOS_SOLICITUD,
  tiposQueResuelve,
  TIPOS_SOLICITUD_ETAPA_3,
  VENCIMIENTO_SOLICITUD_MINUTOS,
} from './solicitudes.js';

const ID = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const DE_VENCIMIENTO: readonly string[] = ['congelar_con_deuda', 'cambiar_vencimiento'];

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
  it('cada tipo apunta a un permiso del administrador que el entrenador no tiene', () => {
    for (const tipo of TIPOS_SOLICITUD) {
      const permiso = PERMISO_DE_SOLICITUD[tipo];
      expect(tienePermiso('admin', permiso)).toBe(true);
      // Los cambios de vencimiento son solo del administrador.
      expect(tienePermiso('staff', permiso)).toBe(!DE_VENCIMIENTO.includes(tipo));
      expect(tienePermiso('entrenador', permiso)).toBe(false);
    }
  });

  it('el ingreso vence antes que la anulación de un pago', () => {
    expect(VENCIMIENTO_SOLICITUD_MINUTOS.autorizar_ingreso).toBe(10);
    expect(VENCIMIENTO_SOLICITUD_MINUTOS.anular_pago).toBe(24 * 60);
  });
});

const PLAN = { nombre: 'Mensual', precio: 25000, duracionDias: 30 };

describe('esquemaCrearSolicitud — etapa 3', () => {
  it('acepta las cinco formas nuevas', () => {
    const buenas = [
      { tipo: 'crear_plan', plan: PLAN, motivo: 'Plan nuevo de verano' },
      { tipo: 'editar_plan', planId: ID, plan: PLAN, motivo: 'Sube el precio' },
      { tipo: 'precio_especial', socioId: ID, monto: 18000, motivo: 'Convenio' },
      { tipo: 'congelar', socioId: ID, desde: '2026-12-01', motivo: 'Viaje' },
      { tipo: 'reactivar', socioId: ID, motivo: 'Volvió de viaje' },
    ];
    for (const buena of buenas) {
      expect(esquemaCrearSolicitud.safeParse(buena).success, JSON.stringify(buena)).toBe(true);
    }
  });

  it('crear_plan rechaza un plan inválido con el mismo mensaje que la ruta', () => {
    const r = esquemaCrearSolicitud.safeParse({
      tipo: 'crear_plan',
      plan: { ...PLAN, precio: 0 },
      motivo: 'Plan nuevo',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({
      path: ['plan', 'precio'],
      message: 'El precio debe ser mayor que cero.',
    });
  });

  it('precio_especial acepta monto null para quitar y rechaza un motivo de 121 caracteres', () => {
    expect(
      esquemaCrearSolicitud.safeParse({
        tipo: 'precio_especial',
        socioId: ID,
        monto: null,
        motivo: 'Ya no corresponde',
      }).success,
    ).toBe(true);
    expect(
      esquemaCrearSolicitud.safeParse({
        tipo: 'precio_especial',
        socioId: ID,
        monto: 18000,
        motivo: 'x'.repeat(121),
      }).success,
    ).toBe(false);
    expect(
      esquemaCrearSolicitud.safeParse({
        tipo: 'precio_especial',
        socioId: ID,
        monto: 0,
        motivo: 'Convenio',
      }).success,
    ).toBe(false);
  });

  it('congelar rechaza una fecha inválida y un campo de más', () => {
    const base = { tipo: 'congelar', socioId: ID, desde: '2026-12-01', motivo: 'Viaje' };
    expect(esquemaCrearSolicitud.safeParse({ ...base, desde: '1 de diciembre' }).success).toBe(
      false,
    );
    expect(esquemaCrearSolicitud.safeParse({ ...base, gimnasioId: ID }).success).toBe(false);
  });

  it('reactivar, crear_plan y editar_plan exigen un motivo de 3 a 300', () => {
    const formas = [
      { tipo: 'reactivar', socioId: ID },
      { tipo: 'crear_plan', plan: PLAN },
      { tipo: 'editar_plan', planId: ID, plan: PLAN },
    ];
    for (const forma of formas) {
      expect(esquemaCrearSolicitud.safeParse({ ...forma, motivo: 'no' }).success).toBe(false);
      expect(esquemaCrearSolicitud.safeParse({ ...forma, motivo: 'x'.repeat(301) }).success).toBe(
        false,
      );
      expect(esquemaCrearSolicitud.safeParse({ ...forma, motivo: 'Lo necesitamos' }).success).toBe(
        true,
      );
    }
  });
});

describe('constantes — etapa 3', () => {
  it('los tipos de la etapa 3 vencen a las 24 h; dos piden mover un vencimiento', () => {
    expect(TIPOS_SOLICITUD_ETAPA_3).toHaveLength(7);
    for (const tipo of TIPOS_SOLICITUD_ETAPA_3) {
      expect(TIPOS_SOLICITUD).toContain(tipo);
      expect(VENCIMIENTO_SOLICITUD_MINUTOS[tipo]).toBe(24 * 60);
      expect(PERMISO_DE_SOLICITUD[tipo]).toBe(
        DE_VENCIMIENTO.includes(tipo) ? 'membresias.ajustar_vencimiento' : 'planes.gestionar',
      );
    }
  });
});

describe('quién pide y quién resuelve', () => {
  it.each(TIPOS_SOLICITUD)('%s', (tipo) => {
    const soloAdmin = DE_VENCIMIENTO.includes(tipo);
    expect(puedePedir('admin', tipo)).toBe(false);
    expect(puedePedir('staff', tipo)).toBe(soloAdmin);
    expect(puedePedir('entrenador', tipo)).toBe(true);
    expect(puedePedir('superadmin', tipo)).toBe(false);
    expect(puedeResolver('admin', tipo)).toBe(true);
    expect(puedeResolver('staff', tipo)).toBe(!soloAdmin);
    expect(puedeResolver('entrenador', tipo)).toBe(false);
    expect(puedeResolver('superadmin', tipo)).toBe(false);
  });

  it('tiposQueResuelve lista lo que cuenta cada rol', () => {
    expect(tiposQueResuelve('admin')).toEqual([...TIPOS_SOLICITUD]);
    expect(tiposQueResuelve('staff')).toEqual(
      TIPOS_SOLICITUD.filter((tipo) => !DE_VENCIMIENTO.includes(tipo)),
    );
    expect(tiposQueResuelve('entrenador')).toEqual([]);
  });
});

describe('esquemaCrearSolicitud — cambios de vencimiento', () => {
  const comunes = { socioId: ID, vencimientoEsperado: '2026-12-20', motivo: 'No vino' };
  const conDeuda = (opcion: object) => ({ tipo: 'congelar_con_deuda', opcion, ...comunes });

  it('acepta cada opción y la fecha nueva', () => {
    const buenas = [
      conDeuda({ tipo: 'meses', meses: 1 }),
      conDeuda({ tipo: 'dias', desde: '2026-12-20', hasta: '2026-12-28' }),
      conDeuda({ tipo: 'congelar', desde: '2026-12-20' }),
      { tipo: 'cambiar_vencimiento', vencimiento: '2027-01-15', ...comunes },
    ];
    for (const buena of buenas) {
      expect(esquemaCrearSolicitud.safeParse(buena).success, JSON.stringify(buena)).toBe(true);
    }
  });

  it('rechaza una opción de otro tipo, campos de más y lo que falta', () => {
    const malas = [
      conDeuda({ tipo: 'fecha', vencimiento: '2027-01-15' }),
      conDeuda({ tipo: 'meses', meses: 0 }),
      conDeuda({ tipo: 'congelar', desde: '2026-12-20', meses: 1 }),
      { ...conDeuda({ tipo: 'meses', meses: 1 }), vencimientoEsperado: undefined },
      { tipo: 'cambiar_vencimiento', ...comunes },
      { tipo: 'cambiar_vencimiento', vencimiento: '2027-01-15', ...comunes, motivo: '' },
    ];
    for (const mala of malas) {
      expect(esquemaCrearSolicitud.safeParse(mala).success, JSON.stringify(mala)).toBe(false);
    }
  });
});

describe('esquemaSolicitud — detalle', () => {
  const base = {
    id: ID,
    tipo: 'congelar',
    estado: 'pendiente',
    motivo: 'Viaje',
    creadaEn: '2026-12-06T12:00:00.000Z',
    venceEn: '2026-12-07T12:00:00.000Z',
    solicitante: { id: ID, nombre: 'Ana' },
    resolvio: null,
    resueltaEn: null,
    motivoRechazo: null,
    resultado: null,
    socio: null,
    pago: null,
  };

  it('acepta detalle null y sin detalle (un panel nuevo frente a una API anterior)', () => {
    expect(esquemaSolicitud.safeParse(base).success).toBe(true);
    expect(esquemaSolicitud.safeParse({ ...base, detalle: null }).success).toBe(true);
  });

  it('acepta el detalle de cada clase', () => {
    const plan = {
      nombre: 'Mensual',
      precio: 25000,
      duracionDias: 30,
      duracionMeses: 1,
      visitasSemana: null,
      activo: true,
    };
    const detalles = [
      { clase: 'plan', actual: null, propuesto: plan },
      { clase: 'precio', nuevo: 18000, plan: { nombre: 'Mensual', precio: 25000 }, actual: null },
      { clase: 'congelar', desde: '2026-12-01', vencimiento: '2026-12-20' },
      {
        clase: 'vencimiento',
        opcion: 'fecha',
        desde: null,
        hasta: null,
        vencimientoAntes: '2026-12-20',
        vencimientoDespues: '2027-01-15',
        dejaDeCobrar: 25000,
        ingresos: 0,
      },
      {
        clase: 'reactivar',
        congeladaDesde: '2026-12-01',
        dias: 5,
        vencimientoAntes: '2026-12-20',
        vencimientoDespues: '2026-12-25',
      },
    ];
    for (const detalle of detalles) {
      expect(esquemaSolicitud.safeParse({ ...base, detalle }).success, detalle.clase).toBe(true);
    }
  });
});
