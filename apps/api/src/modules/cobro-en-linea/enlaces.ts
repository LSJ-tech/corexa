import { ACCIONES_AUDITORIA } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import type { ClienteTx } from '../../lib/db/index.js';
import { noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';

/**
 * El enlace de pago de cada socio: un código al azar, estable, que el personal copia y manda por
 * WhatsApp o correo. Hay uno activo por socio (lo garantiza un índice único). Nunca se borra: se
 * revoca, para que los cobros ya hechos sigan apuntando a su enlace. El código lo genera la base
 * (`generar_codigo_acceso()`, 122 bits al azar, el mismo de los códigos de asistencia).
 */

interface Quien {
  gimnasioId: string;
  socioId: string;
  usuarioId: string | null;
}

/**
 * Turno por socio: el mismo candado que toman registrar un ingreso y eliminar sus datos. Con él,
 * dos peticiones a la vez no chocan con el índice único (una espera a la otra y ve su resultado),
 * y nadie crea un enlace para un socio que se está eliminando. El candado sale del texto del id:
 * va en minúsculas para que sea el mismo como sea que lo hayan escrito.
 */
export async function turnoDelSocio(tx: ClienteTx, socioId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${socioId.toLowerCase()}, 0))`;
}

/** Falla con 404 si el socio no existe, está eliminado o es de otro gimnasio (lo filtra RLS). */
async function exigirSocio(tx: ClienteTx, socioId: string): Promise<void> {
  const socio = await tx.socio.findUnique({
    where: { id: socioId, eliminadoEn: null },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
}

async function activoDe(tx: ClienteTx, socioId: string): Promise<{ codigo: string } | null> {
  return tx.enlacePago.findFirst({
    where: { socioId, revocadoEn: null },
    select: { codigo: true },
  });
}

function crear(tx: ClienteTx, p: Quien): Promise<{ codigo: string }> {
  return tx.enlacePago.create({
    data: { gimnasioId: p.gimnasioId, socioId: p.socioId, creadoPorId: p.usuarioId },
    select: { codigo: true },
  });
}

/** El enlace activo del socio; si no tiene, crea uno. */
export async function enlaceDeSocio(tx: ClienteTx, p: Quien): Promise<{ codigo: string }> {
  await turnoDelSocio(tx, p.socioId);
  await exigirSocio(tx, p.socioId);
  return (await activoDe(tx, p.socioId)) ?? (await crear(tx, p));
}

/**
 * Como `enlaceDeSocio`, pero sin esperar nunca el turno del socio: si hay que crear el enlace y
 * el turno está tomado, devuelve `null`. Es para quien ya tiene filas bloqueadas (el envío de un
 * aviso): esperar ahí podría trabarse con la eliminación de datos, que toma el turno y después
 * modifica los avisos del socio. Un enlace que ya existe se entrega sin pedir turno, así los
 * reintentos de un aviso llevan el mismo.
 */
export async function enlaceDeSocioSinEsperar(
  tx: ClienteTx,
  p: Quien,
): Promise<{ codigo: string } | null> {
  const activo = await activoDe(tx, p.socioId);
  if (activo !== null) return activo;
  const [turno] = await tx.$queryRaw<{ libre: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${p.socioId.toLowerCase()}, 0)) AS "libre"`;
  return turno?.libre === true ? enlaceDeSocio(tx, p) : null;
}

/** Revoca el enlace activo del socio (si lo hay) y crea otro. Queda en la auditoría. */
export async function regenerarEnlace(tx: ClienteTx, p: Quien): Promise<{ codigo: string }> {
  await turnoDelSocio(tx, p.socioId);
  await exigirSocio(tx, p.socioId);
  const revocados = await revocarEnlaces(tx, p.socioId);
  const nuevo = await crear(tx, p);
  await registrarAuditoria(tx, {
    gimnasioId: p.gimnasioId,
    usuarioId: p.usuarioId,
    accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_REGENERAR_ENLACE,
    entidad: 'socio',
    entidadId: p.socioId,
    // El código no va a la auditoría: quien lo tenga puede abrir el cobro del socio.
    datos: { enlacesRevocados: revocados },
  });
  return nuevo;
}

/** Revoca los enlaces activos del socio. Devuelve cuántos eran. No exige turno ni socio. */
export async function revocarEnlaces(tx: ClienteTx, socioId: string): Promise<number> {
  const { count } = await tx.enlacePago.updateMany({
    where: { socioId, revocadoEn: null },
    data: { revocadoEn: new Date() },
  });
  return count;
}

/** La dirección que se copia y se manda al socio. */
export function urlDePago(config: Pick<Config, 'APP_URL'>, codigo: string): string {
  return `${config.APP_URL}/pagar/${codigo}`;
}
