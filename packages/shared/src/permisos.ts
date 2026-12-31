/**
 * Roles y permisos (CLAUDE.md, sección 7). Es la única definición: el backend la usa
 * para autorizar y el frontend solo para mostrar u ocultar opciones (el frontend no es
 * un control de seguridad).
 *
 * El superadmin no aparece en los permisos de un gimnasio: su acceso a los datos de un
 * gimnasio ("Auditado" en la tabla) pasa por rutas propias que fijan el gimnasio de
 * forma explícita y quedan auditadas (Sprint 1B). No es una excepción general.
 */
export const ROLES = ['superadmin', 'admin', 'staff', 'entrenador'] as const;
export type Rol = (typeof ROLES)[number];

/** Los roles que el administrador puede dar a los usuarios de su gimnasio. */
export const ROLES_DE_GIMNASIO = ['admin', 'staff', 'entrenador'] as const;
export type RolDeGimnasio = (typeof ROLES_DE_GIMNASIO)[number];

/** Cómo se llama cada rol en la interfaz y en los correos. */
export const ETIQUETA_ROL: Record<Rol, string> = {
  superadmin: 'Superadmin',
  admin: 'Administrador',
  staff: 'Staff',
  entrenador: 'Entrenador',
};

export const PERMISOS = {
  'gimnasios.gestionar': ['superadmin'],
  /** Planes comerciales, suscripciones y pagos de suscripción: el negocio de la plataforma. */
  'plataforma.gestionar': ['superadmin'],
  /** Ver su propia suscripción a COREXA y avisar que transfirió. */
  'suscripcion.ver': ['admin'],
  'usuarios.gestionar': ['admin'],
  /** Conectar la cuenta de Mercado Pago del gimnasio y encender o apagar el cobro en línea. */
  'cobro_en_linea.configurar': ['admin'],
  /** Ver los cobros en línea, revisarlos y marcar como resueltos los que no se aplicaron. */
  'cobro_en_linea.revisar': ['admin', 'staff'],
  /** Conectar el WhatsApp del gimnasio, probarlo, encenderlo y desconectarlo. */
  'whatsapp.configurar': ['admin'],
  'socios.gestionar': ['admin', 'staff', 'entrenador'],
  /** Eliminar los datos personales de un socio (Ley 21.719). Va a una papelera de 7 días. */
  'socios.eliminar_datos': ['admin', 'staff'],
  'planes.ver': ['admin', 'staff', 'entrenador'],
  'planes.gestionar': ['admin', 'staff'],
  'membresias.gestionar': ['admin', 'staff', 'entrenador'],
  /** Cambiar el plan o la fecha de inicio de una membresía: puede borrar deuda. */
  'membresias.cambiar': ['admin', 'staff'],
  /** Mover un vencimiento sin un pago: congelar a quien debe, no cobrar meses o corregirlo. */
  'membresias.ajustar_vencimiento': ['admin'],
  'pagos.registrar': ['admin', 'staff', 'entrenador'],
  'pagos.anular': ['admin', 'staff'],
  'importaciones.ejecutar': ['admin', 'staff'],
  /** Lo contable: ingresos del mes, gráfico, reportes y Excel de pagos. El entrenador no lo ve. */
  'reportes.ver': ['admin', 'staff'],
  'configuracion.gestionar': ['admin', 'staff'],
  /** Registrar a mano un ingreso, y ver o cambiar el QR de un socio. */
  'asistencia.registrar': ['admin', 'staff', 'entrenador'],
  'asistencia.ver': ['admin', 'staff', 'entrenador'],
  /** Activar y desactivar tablets de entrada, y enviar los QR a todos. */
  'asistencia.dispositivos': ['admin', 'staff'],
  /** Autorizar el ingreso de quien no está habilitado (deuda, sin plan o inactivo). */
  'asistencia.autorizar': ['admin', 'staff'],
  /** Ver quién dejó de venir y anotar que se le contactó (lista de rescate). */
  'rescate.gestionar': ['admin', 'staff', 'entrenador'],
  /** Ver los datos que envían los socios ("Actualiza tus datos") y aprobarlos o descartarlos. */
  'datos_socio.revisar': ['admin', 'staff', 'entrenador'],
  /** Crear, cambiar y desactivar el código del QR de "Actualiza tus datos". */
  'datos_socio.codigo': ['admin', 'staff'],
  /** Aceptar los términos de uso y el acuerdo de tratamiento de datos en nombre del gimnasio. */
  'terminos.aceptar': ['admin'],
  /** Pedir al administrador que apruebe una acción delicada (el entrenador no la hace directo). */
  'solicitudes.crear': ['entrenador'],
  /** Aprobar o rechazar lo que pide el entrenador; además se exige el permiso de la acción. */
  'solicitudes.resolver': ['admin', 'staff'],
} as const satisfies Record<string, readonly Rol[]>;

export type Permiso = keyof typeof PERMISOS;

export function tienePermiso(rol: Rol, permiso: Permiso): boolean {
  return (PERMISOS[permiso] as readonly Rol[]).includes(rol);
}
