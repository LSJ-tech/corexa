/**
 * Acciones de auditoría. Se guardan como texto, así sumar una acción no requiere una
 * migración. Formato: "entidad.accion".
 */
export const ACCIONES_AUDITORIA = {
  LOGIN_FALLIDO_REPETIDO: 'auth.login_fallido_repetido',
  REUSO_REFRESH: 'auth.reuso_refresh',
  CAMBIO_PASSWORD: 'usuario.cambio_password',
  RESTABLECER_PASSWORD: 'usuario.restablecer_password',
  GIMNASIO_CREAR: 'gimnasio.crear',
  GIMNASIO_CAMBIAR_ESTADO: 'gimnasio.cambiar_estado',
  GIMNASIO_ELIMINAR: 'gimnasio.eliminar',
  GIMNASIO_EDITAR: 'gimnasio.editar',
  GIMNASIO_ENTRAR_SOPORTE: 'gimnasio.entrar_soporte',
  USUARIO_CREAR: 'usuario.crear',
  USUARIO_EDITAR: 'usuario.editar',
  PLAN_CREAR: 'plan.crear',
  PLAN_EDITAR: 'plan.editar',
  SOCIO_CREAR: 'socio.crear',
  SOCIO_EDITAR: 'socio.editar',
  MEMBRESIA_CREAR: 'membresia.crear',
  PRECIO_ESPECIAL: 'membresia.precio_especial',
  MEMBRESIA_CONGELAR: 'membresia.congelar',
  MEMBRESIA_REACTIVAR: 'membresia.reactivar',
  PAGO_REGISTRAR: 'pago.registrar',
  PAGO_ANULAR: 'pago.anular',
  IMPORTACION_EJECUTAR: 'importacion.ejecutar',
  CONFIGURACION_EDITAR: 'configuracion.editar',
  EXPORTACION_SOCIOS: 'exportacion.socios',
  EXPORTACION_ASISTENCIA: 'exportacion.asistencia',
  ASISTENCIA_MANUAL: 'asistencia.registrar_manual',
  ASISTENCIA_ANULAR: 'asistencia.anular',
  ASISTENCIA_ACTIVAR_TABLET: 'asistencia.activar_tablet',
  ASISTENCIA_REVOCAR_TABLET: 'asistencia.revocar_tablet',
  ASISTENCIA_REGENERAR_CODIGO: 'asistencia.regenerar_codigo',
  ASISTENCIA_ACTIVAR_CARTEL: 'asistencia.activar_cartel',
  ASISTENCIA_DESACTIVAR_CARTEL: 'asistencia.desactivar_cartel',
  ASISTENCIA_ENVIAR_CODIGO: 'asistencia.enviar_codigo',
  ASISTENCIA_ENVIO_MASIVO: 'asistencia.envio_qr_masivo',
} as const;

export type AccionAuditoria = (typeof ACCIONES_AUDITORIA)[keyof typeof ACCIONES_AUDITORIA];
