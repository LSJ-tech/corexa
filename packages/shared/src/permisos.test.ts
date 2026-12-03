import { describe, expect, it } from 'vitest';
import { PERMISOS, tienePermiso, type Permiso, type Rol } from './permisos.js';

/** Tabla de CLAUDE.md, sección 7, para los roles de un gimnasio (admin y staff). */
const TABLA: Record<Permiso, { admin: boolean; staff: boolean }> = {
  'gimnasios.gestionar': { admin: false, staff: false },
  'plataforma.gestionar': { admin: false, staff: false },
  'suscripcion.ver': { admin: true, staff: false },
  'usuarios.gestionar': { admin: true, staff: false },
  'socios.gestionar': { admin: true, staff: true },
  'socios.eliminar_datos': { admin: true, staff: false },
  'planes.ver': { admin: true, staff: true },
  'planes.gestionar': { admin: true, staff: false },
  'membresias.gestionar': { admin: true, staff: true },
  'pagos.registrar': { admin: true, staff: true },
  'pagos.anular': { admin: true, staff: false },
  'importaciones.ejecutar': { admin: true, staff: false },
  'reportes.ver': { admin: true, staff: false },
  'configuracion.gestionar': { admin: true, staff: false },
  // Diseño de asistencia (2026-11-28), §4.7.
  'asistencia.registrar': { admin: true, staff: true },
  'asistencia.ver': { admin: true, staff: true },
  'asistencia.dispositivos': { admin: true, staff: false },
  'asistencia.autorizar': { admin: true, staff: false },
  'terminos.aceptar': { admin: true, staff: false },
};

describe('permisos', () => {
  it('cubre exactamente las acciones de la tabla', () => {
    expect(Object.keys(PERMISOS).sort()).toEqual(Object.keys(TABLA).sort());
  });

  it.each(Object.entries(TABLA) as [Permiso, { admin: boolean; staff: boolean }][])(
    '%s respeta la tabla de la sección 7',
    (permiso, esperado) => {
      for (const rol of ['admin', 'staff'] as const satisfies readonly Rol[]) {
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
});
