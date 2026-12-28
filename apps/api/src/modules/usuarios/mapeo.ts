import { DOMINIO_CUENTA_ELIMINADA, type Usuario } from '@corexa/shared';
import { conflicto } from '../../lib/errores.js';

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

/** Deja fuera de una consulta a las cuentas a las que se les eliminaron los datos. */
export const SIN_CUENTAS_ELIMINADAS = {
  NOT: { email: { endsWith: DOMINIO_CUENTA_ELIMINADA } },
};

export function esCuentaEliminada(fila: { id: string; email: string }): boolean {
  return fila.email === `${fila.id}${DOMINIO_CUENTA_ELIMINADA}`;
}

export function exigirCuentaConDatos(fila: { id: string; email: string }): void {
  if (esCuentaEliminada(fila)) {
    throw conflicto('Los datos de esta cuenta se eliminaron y no se puede volver a usar.');
  }
}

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
  const datosEliminados = esCuentaEliminada(fila);
  return {
    ...resto,
    email: datosEliminados ? '' : fila.email,
    datosEliminados,
    esSoporte: soporteDeId !== null,
    ultimoLogin: fila.ultimoLogin?.toISOString() ?? null,
    creadoEn: fila.creadoEn.toISOString(),
  };
}
