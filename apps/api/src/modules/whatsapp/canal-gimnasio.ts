import { esCelular, mensajePara, TIPOS_REFUERZO, type TipoRefuerzo } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { descifrar } from '../../lib/cifrado.js';
import type { ClienteTx } from '../../lib/db/index.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import { crearProveedorWhatsapp } from './fabrica.js';
import type { ProveedorWhatsapp } from './proveedor.js';

/**
 * El número de cada gimnasio (diseño 2026-12-25, §6): con qué clave y desde qué número sale un
 * aviso, si es que puede salir.
 */

/** Meta permite 250 a una cuenta nueva; el margen es para lo que el gimnasio escriba. */
export const MAXIMO_SOCIOS_POR_DIA = 200;
const DIA_MS = 24 * 60 * 60_000;

/** Lo que necesita la instalación para enviar WhatsApp. La tarea y la API lo arman igual. */
export interface EnvioWhatsapp {
  proveedor: ProveedorWhatsapp;
  /** `WHATSAPP_CLAVE_CIFRADO`. */
  clave: string;
  /** Para el correo al administrador cuando la cuenta tiene un problema. */
  appUrl: string;
}

/** `null` si no se puede enviar: modo apagado o, como Mercado Pago, sin la clave de cifrado. */
export function crearEnvioWhatsapp(
  config: Config,
  proveedor: ProveedorWhatsapp | null = crearProveedorWhatsapp(config),
): EnvioWhatsapp | null {
  const clave = config.WHATSAPP_CLAVE_CIFRADO;
  return proveedor === null || clave === undefined
    ? null
    : { proveedor, clave, appUrl: config.APP_URL };
}

export interface CanalGimnasio {
  phoneNumberId: string;
  token: string;
  /** Nombres de los mensajes que se pueden usar: aprobados y de categoría `UTILITY`. */
  aprobados: ReadonlySet<string>;
}

/**
 * `null`: el gimnasio no tiene WhatsApp. `espera`: lo tiene encendido pero ahora no puede enviar
 * (problema en la cuenta o tope del día). `sin_clave`: la clave guardada no se puede leer.
 */
export type EstadoCanal = CanalGimnasio | 'espera' | 'sin_clave' | null;

interface Pedido {
  whatsapp: EnvioWhatsapp | null;
  socioId: string;
  /** La fila que se está enviando: no cuenta para el tope. */
  recordatorioId: string;
  ahora: Date;
}

/** El celular al que se le puede escribir por WhatsApp; null si no lo aceptó o no tiene. */
export function celularDeWhatsapp(socio: {
  aceptaWhatsapp: boolean;
  telefono: string | null;
}): string | null {
  const { aceptaWhatsapp, telefono } = socio;
  return aceptaWhatsapp && telefono !== null && esCelular(telefono) ? telefono : null;
}

/** La cuenta con que el gimnasio envía, solo si su plan lo incluye y la tiene encendida. */
async function cuentaEncendida(tx: ClienteTx, gimnasioId: string) {
  if (!(await funcionesDelGimnasio(tx)).includes('whatsapp_automatico')) return null;
  const cuenta = await tx.cuentaWhatsapp.findUnique({ where: { gimnasioId } });
  // Encendida implica conectada, con clave y número (lo exige un CHECK).
  if (!cuenta?.encendida) return null;
  const { tokenCifrado, phoneNumberId, problema } = cuenta;
  if (tokenCifrado === null || phoneNumberId === null) return null;
  return { tokenCifrado, phoneNumberId, problema };
}

async function mensajesAprobados(tx: ClienteTx, gimnasioId: string): Promise<Set<string>> {
  const mensajes = await tx.mensajeWhatsapp.findMany({
    where: { gimnasioId, estado: 'aprobado', categoria: 'UTILITY' },
    select: { nombre: true },
  });
  return new Set(mensajes.map(({ nombre }) => nombre));
}

/** Los refuerzos que el gimnasio puede programar: con WhatsApp encendido y el mensaje aprobado. */
export async function refuerzosDisponibles(
  tx: ClienteTx,
  whatsapp: EnvioWhatsapp | null,
  gimnasioId: string,
): Promise<ReadonlySet<TipoRefuerzo>> {
  if (whatsapp === null || (await cuentaEncendida(tx, gimnasioId)) === null) return new Set();
  const aprobados = await mensajesAprobados(tx, gimnasioId);
  return new Set(
    TIPOS_REFUERZO.filter((tipo) => mensajePara(tipo, { conPago: false, aprobados }) !== null),
  );
}

/**
 * ¿Ya se llegó a los socios distintos del día? Cuenta lo enviado, en camino o de resultado
 * incierto por WhatsApp. Quien ya está entre ellos sigue.
 */
async function topeLleno(tx: ClienteTx, gimnasioId: string, p: Pedido): Promise<boolean> {
  const desde = new Date(p.ahora.getTime() - DIA_MS).toISOString();
  const [fila] = await tx.$queryRaw<{ total: number; incluido: boolean }[]>`
    SELECT count(DISTINCT m.socio_id)::int AS "total",
           COALESCE(bool_or(m.socio_id = ${p.socioId}::uuid), false) AS "incluido"
    FROM recordatorios r
    JOIN membresias m ON m.id = r.membresia_id
    WHERE r.gimnasio_id = ${gimnasioId}::uuid
      AND r.id <> ${p.recordatorioId}::uuid
      AND r.canal = 'whatsapp' AND (r.estado IN ('enviado', 'enviando') OR r.incierto)
      AND COALESCE(r.enviado_en, r.actualizado_en) > ${desde}::timestamptz`;
  return fila !== undefined && !fila.incluido && fila.total >= MAXIMO_SOCIOS_POR_DIA;
}

/** Se consulta en la transacción que toma la fila: el plan o el interruptor pueden cambiar. */
export async function canalDelGimnasio(
  tx: ClienteTx,
  pedido: Pedido,
  gimnasioId: string,
): Promise<EstadoCanal> {
  const { whatsapp } = pedido;
  if (!whatsapp) return null;
  const cuenta = await cuentaEncendida(tx, gimnasioId);
  if (cuenta === null) return null;
  if (cuenta.problema !== null || (await topeLleno(tx, gimnasioId, pedido))) return 'espera';
  let token: string;
  try {
    token = descifrar(cuenta.tokenCifrado, whatsapp.clave);
  } catch {
    return 'sin_clave';
  }
  const aprobados = await mensajesAprobados(tx, gimnasioId);
  return { phoneNumberId: cuenta.phoneNumberId, token, aprobados };
}
