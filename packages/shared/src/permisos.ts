/**
 * Roles y permisos (CLAUDE.md, sección 7). Es la única definición: el backend la usa
 * para autorizar y el frontend solo para mostrar u ocultar opciones (el frontend no es
 * un control de seguridad).
 *
 * El superadmin no aparece en los permisos de un gimnasio: su acceso a los datos de un
 * gimnasio ("Auditado" en la tabla) pasa por rutas propias que fijan el gimnasio de
 * forma explícita y quedan auditadas (Sprint 1B). No es una excepción general.
 */
export const ROLES = ['superadmin', 'admin', 'staff'] as const;
export type Rol = (typeof ROLES)[number];

export const PERMISOS = {
  'gimnasios.gestionar': ['superadmin'],
  /** Planes comerciales, suscripciones y pagos de suscripción: el negocio de la plataforma. */
  'plataforma.gestionar': ['superadmin'],
  /** Ver su propia suscripción a COREXA y avisar que transfirió. */
  'suscripcion.ver': ['admin'],
  'usuarios.gestionar': ['admin'],
  'socios.gestionar': ['admin', 'staff'],
  /** Eliminar los datos personales de un socio (Ley 21.719). Va a una papelera de 7 días. */
  'socios.eliminar_datos': ['admin'],
  'planes.ver': ['admin', 'staff'],
  'planes.gestionar': ['admin'],
  'membresias.gestionar': ['admin', 'staff'],
  'pagos.registrar': ['admin', 'staff'],
  'pagos.anular': ['admin'],
  'importaciones.ejecutar': ['admin'],
  'reportes.ver': ['admin'],
  'configuracion.gestionar': ['admin'],
  /** Registrar a mano un ingreso, y ver o cambiar el QR de un socio. */
  'asistencia.registrar': ['admin', 'staff'],
  'asistencia.ver': ['admin', 'staff'],
  /** Activar y desactivar tablets de entrada, y enviar los QR a todos. */
  'asistencia.dispositivos': ['admin'],
  /** Autorizar el ingreso de quien no está habilitado (deuda, sin plan o inactivo). */
  'asistencia.autorizar': ['admin'],
  /** Aceptar los términos de uso y el acuerdo de tratamiento de datos en nombre del gimnasio. */
  'terminos.aceptar': ['admin'],
} as const satisfies Record<string, readonly Rol[]>;

export type Permiso = keyof typeof PERMISOS;

export function tienePermiso(rol: Rol, permiso: Permiso): boolean {
  return (PERMISOS[permiso] as readonly Rol[]).includes(rol);
}
