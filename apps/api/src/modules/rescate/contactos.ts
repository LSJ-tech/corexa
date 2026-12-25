import { ACCIONES_AUDITORIA, hoyEnChile, type ContactadoRescate } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto, noEncontrado } from '../../lib/errores.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { contactosRecientes, sigueOculto } from './consultas.js';

/** Marcar a un socio como contactado y deshacerlo (lista de rescate, diseño 2026-12-25). */

interface Autor {
  gimnasioId: string;
  usuarioId: string;
  ahora: Date;
}

const MENSAJE_SIN_CONTACTO = 'No encontramos ese contacto.';

function auditar(
  tx: ClienteTx,
  autor: Autor,
  accion: (typeof ACCIONES_AUDITORIA)['RESCATE_CONTACTAR' | 'RESCATE_ANULAR_CONTACTO'],
  contacto: { id: string; socioId: string },
): Promise<void> {
  return registrarAuditoria(tx, {
    gimnasioId: autor.gimnasioId,
    usuarioId: autor.usuarioId,
    accion,
    entidad: 'contacto_rescate',
    entidadId: contacto.id,
    datos: { socioId: contacto.socioId, contactoId: contacto.id },
  });
}

/**
 * Anota que se contactó al socio. Si ya hay un contacto que todavía lo oculta, devuelve ese
 * (`repetido`) sin crear otro. No exige que siga en la lista: pudo marcar ingreso entretanto.
 */
export async function marcarContactado(
  tx: ClienteTx,
  p: Autor & { socioId: string },
): Promise<{ contacto: ContactadoRescate; repetido: boolean }> {
  // La fila se bloquea antes de buscar: dos solicitudes a la vez se turnan y queda un contacto.
  await tx.$queryRaw`SELECT 1 FROM socios WHERE id = ${p.socioId}::uuid FOR UPDATE`;
  const socio = await tx.socio.findFirst({
    where: { id: p.socioId, gimnasioId: p.gimnasioId, activo: true },
    select: { id: true },
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');

  const hoy = hoyEnChile(p.ahora);
  const [previo] = await contactosRecientes(tx, hoy, p.socioId);
  if (previo !== undefined && sigueOculto(previo, hoy)) {
    return { contacto: previo, repetido: true };
  }

  const { id } = await tx.contactoRescate.create({
    data: {
      gimnasioId: p.gimnasioId,
      socioId: p.socioId,
      usuarioId: p.usuarioId,
      creadoEn: p.ahora,
    },
    select: { id: true },
  });
  await auditar(tx, p, ACCIONES_AUDITORIA.RESCATE_CONTACTAR, { id, socioId: p.socioId });
  const [contacto] = await contactosRecientes(tx, hoy, p.socioId);
  if (contacto === undefined) throw new Error('No se pudo leer el contacto recién creado.');
  return { contacto, repetido: false };
}

/** Anula un contacto marcado por error: solo el mismo día de Chile, y nunca se borra. */
export async function deshacerContacto(tx: ClienteTx, p: Autor & { id: string }): Promise<void> {
  const contacto = await tx.contactoRescate.findFirst({
    where: { id: p.id, gimnasioId: p.gimnasioId, anuladoEn: null },
    select: { id: true, socioId: true, creadoEn: true },
  });
  if (contacto === null) throw noEncontrado(MENSAJE_SIN_CONTACTO);
  if (hoyEnChile(contacto.creadoEn) !== hoyEnChile(p.ahora)) {
    throw conflicto('Solo puedes deshacer un contacto el mismo día en que lo marcaste.');
  }
  // La condición se repite al escribir: de dos anulaciones a la vez, solo una encuentra la fila.
  const { count } = await tx.contactoRescate.updateMany({
    where: { id: p.id, anuladoEn: null },
    data: { anuladoEn: p.ahora },
  });
  if (count === 0) throw noEncontrado(MENSAJE_SIN_CONTACTO);
  await auditar(tx, p, ACCIONES_AUDITORIA.RESCATE_ANULAR_CONTACTO, contacto);
}
