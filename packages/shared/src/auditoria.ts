/**
 * Acciones de auditoría. Se guardan como texto, así sumar una acción no requiere una
 * migración. Formato: "entidad.accion".
 */
export const ACCIONES_AUDITORIA = {
  LOGIN_FALLIDO_REPETIDO: 'auth.login_fallido_repetido',
  REUSO_REFRESH: 'auth.reuso_refresh',
  CAMBIO_PASSWORD: 'usuario.cambio_password',
} as const;

export type AccionAuditoria = (typeof ACCIONES_AUDITORIA)[keyof typeof ACCIONES_AUDITORIA];
