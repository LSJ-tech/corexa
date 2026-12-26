import { MENSAJES_WHATSAPP, type MensajeWhatsapp } from '@corexa/shared';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import type { MensajeEnCuenta, ProveedorWhatsapp } from './proveedor.js';

/** Los 7 mensajes en la cuenta de Meta del gimnasio (diseño 2026-12-25, §5). */

interface Dependencias {
  prisma: ClienteBD;
  proveedor: ProveedorWhatsapp;
}

interface CuentaDeMeta {
  token: string;
  wabaId: string;
}

async function enLaCuenta(
  proveedor: ProveedorWhatsapp,
  { token, wabaId }: CuentaDeMeta,
): Promise<Map<string, MensajeEnCuenta>> {
  const lista = await proveedor.mensajes(token, wabaId);
  return new Map(lista.map((mensaje) => [mensaje.nombre, mensaje]));
}

/** Si al crearlo ya existe (lo creó otro gimnasio de la misma cuenta), se adopta. */
async function crearOAdoptar(
  proveedor: ProveedorWhatsapp,
  cuenta: CuentaDeMeta,
  mensaje: MensajeWhatsapp,
): Promise<MensajeEnCuenta> {
  try {
    return await proveedor.crearMensaje(cuenta.token, cuenta.wabaId, mensaje);
  } catch (error) {
    const existente = (await enLaCuenta(proveedor, cuenta)).get(mensaje.nombre);
    if (existente === undefined) throw error;
    return existente;
  }
}

/** Solo si el gimnasio sigue conectado a esa cuenta: pudo cambiar mientras respondía Meta. */
async function guardar(
  prisma: ClienteBD,
  gimnasioId: string,
  wabaId: string,
  { nombre, metaId, estado, categoria, motivo }: MensajeEnCuenta,
): Promise<void> {
  const datos = {
    metaId,
    estado,
    categoria: categoria?.slice(0, 20) ?? null,
    motivo: motivo?.slice(0, 80) ?? null,
  };
  await enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const sigue = await tx.cuentaWhatsapp.findFirst({
      where: { gimnasioId, wabaId, conectadaEn: { not: null }, desconectadaEn: null },
      select: { id: true },
    });
    if (sigue === null) return;
    await tx.mensajeWhatsapp.upsert({
      where: { gimnasioId_nombre: { gimnasioId, nombre } },
      create: { gimnasioId, nombre, ...datos },
      update: datos,
    });
  });
}

/**
 * Crea los que falten, adopta los que existan y relee estado, categoría y motivo. Se puede
 * repetir. Uno que Meta no acepte no impide los demás: su error se lanza al final.
 */
export async function revisarMensajes(
  { prisma, proveedor }: Dependencias,
  gimnasioId: string,
  cuenta: CuentaDeMeta,
): Promise<void> {
  const existentes = await enLaCuenta(proveedor, cuenta);
  const fallas: unknown[] = [];
  await cadaUnoEnSerie(MENSAJES_WHATSAPP, async (mensaje) => {
    try {
      const enMeta =
        existentes.get(mensaje.nombre) ?? (await crearOAdoptar(proveedor, cuenta, mensaje));
      await guardar(prisma, gimnasioId, cuenta.wabaId, enMeta);
    } catch (error) {
      fallas.push(error);
    }
  });
  if (fallas.length > 0) throw fallas[0];
}
