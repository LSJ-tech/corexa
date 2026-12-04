import type { Usuario } from '@corexa/shared';

/** Columnas de un usuario que se pueden mostrar (nunca el hash de la contraseña). */
export const SELECCION_USUARIO = {
  id: true,
  nombre: true,
  email: true,
  rol: true,
  activo: true,
  debeCambiarPassword: true,
  ultimoLogin: true,
  creadoEn: true,
  soporteDeId: true,
} as const;

export function aUsuario(fila: {
  id: string;
  nombre: string;
  email: string;
  rol: Usuario['rol'];
  activo: boolean;
  debeCambiarPassword: boolean;
  ultimoLogin: Date | null;
  creadoEn: Date;
  soporteDeId: string | null;
}): Usuario {
  const { soporteDeId, ...resto } = fila;
  return {
    ...resto,
    esSoporte: soporteDeId !== null,
    ultimoLogin: fila.ultimoLogin?.toISOString() ?? null,
    creadoEn: fila.creadoEn.toISOString(),
  };
}
