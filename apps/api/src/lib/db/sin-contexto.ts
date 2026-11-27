import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * Únicos accesos a la base sin contexto de gimnasio. Los necesitan el login y el
 * refresh, que ocurren antes de saber quién es el usuario. Usan las funciones
 * SECURITY DEFINER de la migración `funciones_auth`, que buscan por un dato exacto y
 * devuelven solo lo necesario. Cualquier otra consulta va por `enContexto`.
 */

export interface Credenciales {
  id: string;
  gimnasioId: string | null;
  rol: 'superadmin' | 'admin' | 'staff';
  passwordHash: string;
  activo: boolean;
  debeCambiarPassword: boolean;
  bloqueadoHasta: Date | null;
  /** Nulo para el superadmin, que no tiene gimnasio. */
  gimnasioActivo: boolean | null;
}

export interface SesionGuardada {
  id: string;
  usuarioId: string;
  familiaId: string;
  expiraEn: Date;
  revocadaEn: Date | null;
  /** Por qué se revocó: solo "rotacion" indica una posible reutilización del token. */
  motivoRevocacion: string | null;
  gimnasioId: string | null;
  usuarioActivo: boolean;
  gimnasioActivo: boolean | null;
}

export async function buscarCredenciales(
  prisma: PrismaClient,
  email: string,
): Promise<Credenciales | null> {
  const filas = await prisma.$queryRaw<Credenciales[]>`
    SELECT id::text AS "id", gimnasio_id::text AS "gimnasioId", rol::text AS "rol",
           password_hash AS "passwordHash", activo AS "activo",
           debe_cambiar_password AS "debeCambiarPassword", bloqueado_hasta AS "bloqueadoHasta",
           gimnasio_activo AS "gimnasioActivo"
    FROM auth_credenciales_por_email(${email})`;
  return filas[0] ?? null;
}

export async function buscarSesionPorHash(
  prisma: PrismaClient,
  hashRefresh: string,
): Promise<SesionGuardada | null> {
  const filas = await prisma.$queryRaw<SesionGuardada[]>`
    SELECT id::text AS "id", usuario_id::text AS "usuarioId", familia_id::text AS "familiaId",
           expira_en AS "expiraEn", revocada_en AS "revocadaEn",
           motivo_revocacion::text AS "motivoRevocacion",
           gimnasio_id::text AS "gimnasioId", usuario_activo AS "usuarioActivo",
           gimnasio_activo AS "gimnasioActivo"
    FROM auth_sesion_por_hash(${hashRefresh})`;
  return filas[0] ?? null;
}
