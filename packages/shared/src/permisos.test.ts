import { describe, expect, it } from 'vitest';
import { PERMISOS, tienePermiso, type Permiso, type Rol } from './permisos.js';

type RolDeGimnasio = 'admin' | 'staff' | 'entrenador';

/**
 * Permisos de los tres roles de un gimnasio. Pedido del usuario el 2026-12-04: administrador
 * y staff pueden lo mismo (salvo gestionar usuarios y lo de la plataforma); el entrenador
 * hace lo operativo, pero no ve lo contable (reportes e ingresos).
 */
const TABLA: Record<Permiso, Record<RolDeGimnasio, boolean>> = {
  'gimnasios.gestionar': { admin: false, staff: false, entrenador: false },
  'plataforma.gestionar': { admin: false, staff: false, entrenador: false },
  'suscripcion.ver': { admin: true, staff: false, entrenador: false },
  'usuarios.gestionar': { admin: true, staff: false, entrenador: false },
  'cobro_en_linea.configurar': { admin: true, staff: false, entrenador: false },
  'cobro_en_linea.revisar': { admin: true, staff: true, entrenador: false },
  'whatsapp.configurar': { admin: true, staff: false, entrenador: false },
  'socios.gestionar': { admin: true, staff: true, entrenador: true },
  'socios.eliminar_datos': { admin: true, staff: true, entrenador: false },
  'planes.ver': { admin: true, staff: true, entrenador: true },
  'planes.gestionar': { admin: true, staff: true, entrenador: false },
  'membresias.gestionar': { admin: true, staff: true, entrenador: true },
  'membresias.cambiar': { admin: true, staff: true, entrenador: false },
  'pagos.registrar': { admin: true, staff: true, entrenador: true },
  'pagos.anular': { admin: true, staff: true, entrenador: false },
  'importaciones.ejecutar': { admin: true, staff: true, entrenador: false },
  'reportes.ver': { admin: true, staff: true, entrenador: false },
  'configuracion.gestionar': { admin: true, staff: true, entrenador: false },
  'asistencia.registrar': { admin: true, staff: true, entrenador: true },
  'asistencia.ver': { admin: true, staff: true, entrenador: true },
  'asistencia.dispositivos': { admin: true, staff: true, entrenador: false },
  'asistencia.autorizar': { admin: true, staff: true, entrenador: false },
  'rescate.gestionar': { admin: true, staff: true, entrenador: true },
  'datos_socio.revisar': { admin: true, staff: true, entrenador: true },
  'datos_socio.codigo': { admin: true, staff: true, entrenador: false },
  'terminos.aceptar': { admin: true, staff: false, entrenador: false },
  'membresias.ajustar_vencimiento': { admin: true, staff: false, entrenador: false },
  'solicitudes.crear': { admin: false, staff: false, entrenador: true },
  'solicitudes.resolver': { admin: true, staff: true, entrenador: false },
};

describe('permisos', () => {
  it('cubre exactamente las acciones de la tabla', () => {
    expect(Object.keys(PERMISOS).sort()).toEqual(Object.keys(TABLA).sort());
  });

  it.each(Object.entries(TABLA) as [Permiso, Record<RolDeGimnasio, boolean>][])(
    '%s respeta la tabla de roles',
    (permiso, esperado) => {
      for (const rol of ['admin', 'staff', 'entrenador'] as const satisfies readonly Rol[]) {
        expect(tienePermiso(rol, permiso), `${rol} / ${permiso}`).toBe(esperado[rol]);
      }
    },
  );

  it('solo el superadmin gestiona gimnasios, y no tiene permisos de gimnasio por defecto', () => {
    expect(tienePermiso('superadmin', 'gimnasios.gestionar')).toBe(true);
    expect(tienePermiso('superadmin', 'socios.gestionar')).toBe(false);
    expect(tienePermiso('superadmin', 'pagos.anular')).toBe(false);
    expect(tienePermiso('superadmin', 'socios.eliminar_datos')).toBe(false);
  });

  it('el entrenador no ve nada contable', () => {
    expect(tienePermiso('entrenador', 'reportes.ver')).toBe(false);
    expect(tienePermiso('entrenador', 'pagos.anular')).toBe(false);
  });
});
