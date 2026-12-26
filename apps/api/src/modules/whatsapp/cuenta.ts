import { randomInt } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  MENSAJES_WHATSAPP,
  TEXTO_PROBLEMA_WHATSAPP,
  type EstadoPruebaWhatsapp,
  type EstadoWhatsapp,
  type ProblemaWhatsapp,
} from '@corexa/shared';
import { z } from 'zod';
import { cifrar, descifrar } from '../../lib/cifrado.js';
import type { ClienteBD, ClienteTx } from '../../lib/db/index.js';
import { esViolacionDeUnicidad } from '../../lib/db/errores-bd.js';
import { buscarGimnasiosPorCuentaWhatsapp } from '../../lib/db/sin-contexto.js';
import { conflicto, type ErrorApp } from '../../lib/errores.js';
import { crearState, hashDeNonce, type DatosState } from '../../lib/state-conexion.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import type { ProveedorWhatsapp } from './proveedor.js';

/**
 * El WhatsApp de cada gimnasio (diseño 2026-12-25, §6): su estado, lo que se guarda al
 * conectar, encender y desconectar. La clave y el PIN se guardan cifrados y no salen nunca de
 * la API: ni en respuestas, ni en registros, ni en auditoría.
 */

export interface Quien {
  gimnasioId: string;
  usuarioId: string;
}

type Cuenta = NonNullable<Awaited<ReturnType<ClienteTx['cuentaWhatsapp']['findUnique']>>>;

type CuentaConectada = Cuenta & { wabaId: string; phoneNumberId: string; tokenCifrado: string };

/** La clave con que COREXA todavía puede hablar de una cuenta de Meta que se está soltando. */
export interface CuentaSoltada {
  wabaId: string;
  tokenCifrado: string;
}

export function estaConectada(cuenta: Cuenta | null): cuenta is CuentaConectada {
  return (
    cuenta !== null &&
    cuenta.conectadaEn !== null &&
    cuenta.desconectadaEn === null &&
    cuenta.wabaId !== null &&
    cuenta.phoneNumberId !== null &&
    cuenta.tokenCifrado !== null
  );
}

export const leerCuenta = (tx: ClienteTx, gimnasioId: string) =>
  tx.cuentaWhatsapp.findUnique({ where: { gimnasioId } });

/** La cuenta conectada del gimnasio, o 409. */
export async function exigirConectada(tx: ClienteTx, gimnasioId: string): Promise<CuentaConectada> {
  const cuenta = await leerCuenta(tx, gimnasioId);
  if (!estaConectada(cuenta)) throw conflicto('Primero conecta tu número de WhatsApp.');
  return cuenta;
}

/** La clave guardada, lista para usar, o 409 si ya no se puede leer. */
export function claveDe(cuenta: { tokenCifrado: string }, claveCifrado: string): string {
  try {
    return descifrar(cuenta.tokenCifrado, claveCifrado);
  } catch {
    throw conflicto('No pudimos leer la conexión. Vuelve a conectar tu número de WhatsApp.');
  }
}

/** Toma la fila hasta que termine la transacción. */
async function bloquear(tx: ClienteTx, gimnasioId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT 1 FROM cuentas_whatsapp WHERE gimnasio_id = ${gimnasioId}::uuid FOR UPDATE`;
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

/** Entregada solo si la llegada es del último envío. */
function estadoDePrueba(cuenta: Cuenta | null): EstadoPruebaWhatsapp {
  const enviada = cuenta?.pruebaEnviadaEn?.getTime();
  const entregada = cuenta?.pruebaEntregadaEn?.getTime();
  if (entregada !== undefined && entregada >= (enviada ?? 0)) return 'entregada';
  return enviada === undefined ? 'falta' : 'enviada';
}

async function contarMensajes(tx: ClienteTx, gimnasioId: string) {
  const nombres = MENSAJES_WHATSAPP.map((mensaje) => mensaje.nombre);
  const filas = await tx.mensajeWhatsapp.findMany({
    where: { gimnasioId, nombre: { in: nombres } },
    select: { estado: true, categoria: true },
  });
  const aprobados = filas.filter((m) => m.estado === 'aprobado');
  return {
    aprobados: aprobados.length,
    total: nombres.length,
    rechazados: filas.filter((m) => m.estado === 'rechazado').length,
    promocion: aprobados.filter((m) => m.categoria !== 'UTILITY').length,
  };
}

/** Lo entregado y lo que no llegó en el mes calendario de Chile. */
async function contarDelMes(tx: ClienteTx, gimnasioId: string, ahora: Date) {
  const [fila] = await tx.$queryRaw<{ entregados: number; noLlegaron: number }[]>`
    SELECT count(*) FILTER (WHERE r.entregado_en >= mes.inicio)::int AS "entregados",
           count(*) FILTER (WHERE r.fallo_entrega IS NOT NULL
             AND COALESCE(r.enviado_en, r.actualizado_en) >= mes.inicio)::int AS "noLlegaron"
    FROM recordatorios r,
         (SELECT date_trunc('month', ${ahora.toISOString()}::timestamptz
                   AT TIME ZONE 'America/Santiago') AT TIME ZONE 'America/Santiago' AS inicio) mes
    WHERE r.gimnasio_id = ${gimnasioId}::uuid`;
  return fila ?? { entregados: 0, noLlegaron: 0 };
}

export async function leerEstadoWhatsapp(
  tx: ClienteTx,
  gimnasioId: string,
  servicio: Pick<EstadoWhatsapp, 'incluida' | 'disponible'>,
  ahora: Date,
): Promise<EstadoWhatsapp> {
  const cuenta = await leerCuenta(tx, gimnasioId);
  const conectada = estaConectada(cuenta);
  return {
    ...servicio,
    conectada,
    numero: conectada ? cuenta.numeroVisible : null,
    encendida: cuenta?.encendida ?? false,
    problema: (cuenta?.problema ?? null) as ProblemaWhatsapp | null,
    mensajes: await contarMensajes(tx, gimnasioId),
    prueba: estadoDePrueba(cuenta),
    mes: await contarDelMes(tx, gimnasioId, ahora),
  };
}

// ---------------------------------------------------------------------------
// Conectar
// ---------------------------------------------------------------------------

/** Deja anotado el `state` de una conexión en curso y devuelve a dónde ir. */
export async function iniciarConexion(
  tx: ClienteTx,
  quien: Quien,
  p: { secreto: string; conectarUrl: string; ahora: Date },
): Promise<string> {
  const { state, hash, expira } = crearState({ ...quien, ambito: 'whatsapp' }, p.secreto, p.ahora);
  const conexion = { stateHash: hash, stateExpiraEn: expira };
  await tx.cuentaWhatsapp.upsert({
    where: { gimnasioId: quien.gimnasioId },
    create: { gimnasioId: quien.gimnasioId, ...conexion },
    update: conexion,
  });
  // En el fragmento: no viaja al servidor de esa página.
  return `${p.conectarUrl}/#${state}`;
}

/** Usa el `state`: sirve una sola vez, y solo hasta que vence. */
export async function consumirState(
  tx: ClienteTx,
  datos: Extract<DatosState, { ambito: 'whatsapp' }>,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.cuentaWhatsapp.updateMany({
    where: {
      gimnasioId: datos.gimnasioId,
      stateHash: hashDeNonce(datos.nonce),
      stateExpiraEn: { gt: ahora },
    },
    data: { stateHash: null, stateExpiraEn: null },
  });
  return count === 1;
}

export function numeroOcupado(): ErrorApp {
  return conflicto('Ese número ya está conectado a otro gimnasio de COREXA.');
}

/** El PIN de cada número registrado, para volver a registrarlo con el mismo. */
const esquemaPines = z.record(z.string(), z.string());

function leerPines(cifrado: string | null, claveCifrado: string): Record<string, string> {
  if (cifrado === null) return {};
  try {
    return esquemaPines.parse(JSON.parse(descifrar(cifrado, claveCifrado)));
  } catch {
    return {};
  }
}

/**
 * El PIN con que se registrará el número, guardado antes de llamar a Meta. Se guarda junto a su
 * número y sin tocar el de los demás: si la conexión falla, la anterior conserva el suyo.
 */
export async function prepararPin(
  tx: ClienteTx,
  p: { gimnasioId: string; phoneNumberId: string; claveCifrado: string },
): Promise<string> {
  await bloquear(tx, p.gimnasioId);
  const cuenta = await tx.cuentaWhatsapp.findUniqueOrThrow({
    where: { gimnasioId: p.gimnasioId },
  });
  const pines = leerPines(cuenta.pinCifrado, p.claveCifrado);
  const pin = pines[p.phoneNumberId] ?? String(randomInt(1_000_000)).padStart(6, '0');
  const nuevos = JSON.stringify({ ...pines, [p.phoneNumberId]: pin });
  await tx.cuentaWhatsapp.update({
    where: { id: cuenta.id },
    data: { pinCifrado: cifrar(nuevos, p.claveCifrado) },
  });
  return pin;
}

export interface NuevaConexion {
  wabaId: string;
  phoneNumberId: string;
  numeroVisible: string;
  token: string;
  claveCifrado: string;
}

/** Lo que vale de la conexión anterior según si cambió el número. */
function loQueSeConserva(anterior: Cuenta, phoneNumberId: string) {
  if (anterior.phoneNumberId !== phoneNumberId) {
    return {
      encendida: false,
      problema: null,
      problemaDesde: null,
      pruebaEnviadaEn: null,
      pruebaEntregadaEn: null,
    };
  }
  // Con una clave nueva se resuelve el problema de la clave; los demás siguen.
  return anterior.problema === 'clave' ? { problema: null, problemaDesde: null } : {};
}

/** Los números que tuvo antes, sin repetir y sin el que se está conectando. */
function numerosAnteriores(anterior: Cuenta, phoneNumberId: string): string[] {
  const numeros = new Set(anterior.numerosAnteriores);
  if (anterior.phoneNumberId !== null) numeros.add(anterior.phoneNumberId);
  numeros.delete(phoneNumberId);
  return [...numeros];
}

/** Los estados de los mensajes son de cada cuenta de Meta: en otra no valen. */
async function olvidarMensajes(tx: ClienteTx, gimnasioId: string, ahora: Date): Promise<void> {
  await tx.mensajeWhatsapp.updateMany({
    where: { gimnasioId },
    data: {
      metaId: null,
      categoria: null,
      estado: 'pendiente',
      motivo: null,
      actualizadoEn: ahora,
    },
  });
}

/** Guarda la conexión. Devuelve la cuenta de Meta anterior si se cambió por otra. */
export async function guardarConexion(
  tx: ClienteTx,
  quien: Quien,
  nueva: NuevaConexion,
  ahora: Date,
): Promise<CuentaSoltada | null> {
  await bloquear(tx, quien.gimnasioId);
  const anterior = await tx.cuentaWhatsapp.findUniqueOrThrow({
    where: { gimnasioId: quien.gimnasioId },
  });
  const otraCuenta = anterior.wabaId !== nueva.wabaId;
  try {
    await tx.cuentaWhatsapp.update({
      where: { id: anterior.id },
      data: {
        wabaId: nueva.wabaId,
        phoneNumberId: nueva.phoneNumberId,
        numerosAnteriores: numerosAnteriores(anterior, nueva.phoneNumberId),
        numeroVisible: nueva.numeroVisible.slice(0, 30),
        tokenCifrado: cifrar(nueva.token, nueva.claveCifrado),
        conectadaPorId: quien.usuarioId,
        conectadaEn: ahora,
        desconectadaEn: null,
        actualizadoEn: ahora,
        ...loQueSeConserva(anterior, nueva.phoneNumberId),
      },
    });
  } catch (error) {
    // Otro gimnasio se quedó con el número mientras tanto.
    if (esViolacionDeUnicidad(error)) throw numeroOcupado();
    throw error;
  }
  if (otraCuenta) await olvidarMensajes(tx, quien.gimnasioId, ahora);
  await registrarAuditoria(tx, {
    gimnasioId: quien.gimnasioId,
    usuarioId: quien.usuarioId,
    accion: ACCIONES_AUDITORIA.WHATSAPP_CONECTAR,
    entidad: 'cuenta_whatsapp',
    entidadId: anterior.id,
  });
  return otraCuenta && estaConectada(anterior) ? anterior : null;
}

/**
 * Deja de recibir los avisos de una cuenta de Meta, salvo que otro gimnasio la siga usando. Es
 * de mejor esfuerzo: la falla se anota y no detiene nada. Va fuera de toda transacción.
 */
export async function desuscribirSiNadieMasLaUsa(
  p: {
    prisma: ClienteBD;
    proveedor: ProveedorWhatsapp;
    claveCifrado: string;
    alFallar: (error: unknown) => void;
  },
  gimnasioId: string,
  soltada: CuentaSoltada,
): Promise<void> {
  try {
    const usan = await buscarGimnasiosPorCuentaWhatsapp(p.prisma, soltada.wabaId);
    if (usan.some((id) => id !== gimnasioId)) return;
    await p.proveedor.desuscribir(claveDe(soltada, p.claveCifrado), soltada.wabaId);
  } catch (error) {
    p.alFallar(error);
  }
}

// ---------------------------------------------------------------------------
// Encender y desconectar
// ---------------------------------------------------------------------------

/** Lo que exige encender (R16), además de la función en el plan. */
async function exigirListaParaEncender(tx: ClienteTx, gimnasioId: string): Promise<void> {
  const cuenta = await exigirConectada(tx, gimnasioId);
  if (cuenta.problema !== null) {
    throw conflicto(TEXTO_PROBLEMA_WHATSAPP[cuenta.problema as ProblemaWhatsapp]);
  }
  const { aprobados, total } = await contarMensajes(tx, gimnasioId);
  if (aprobados < total) {
    throw conflicto(`Faltan mensajes aprobados por Meta (${aprobados} de ${total}).`);
  }
  if (estadoDePrueba(cuenta) !== 'entregada') {
    throw conflicto('Primero envíate el mensaje de prueba y espera a que llegue.');
  }
}

/** Apagar siempre se puede. */
export async function cambiarEncendida(
  tx: ClienteTx,
  quien: Quien,
  encendida: boolean,
  ahora: Date,
): Promise<void> {
  const { gimnasioId, usuarioId } = quien;
  await bloquear(tx, gimnasioId);
  if (encendida) await exigirListaParaEncender(tx, gimnasioId);
  // Sin cambios no hay nada que anotar.
  const [cuenta] = await tx.cuentaWhatsapp.updateManyAndReturn({
    where: { gimnasioId, encendida: !encendida },
    data: { encendida, actualizadoEn: ahora },
    select: { id: true },
  });
  if (cuenta === undefined) return;
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId,
    accion: encendida ? ACCIONES_AUDITORIA.WHATSAPP_ENCENDER : ACCIONES_AUDITORIA.WHATSAPP_APAGAR,
    entidad: 'cuenta_whatsapp',
    entidadId: cuenta.id,
  });
}

/**
 * Borra la clave. El PIN queda cifrado: Meta lo pide para volver a registrar el mismo número.
 * Devuelve la cuenta de Meta que se soltó, para desuscribirla.
 */
export async function desconectarCuenta(
  tx: ClienteTx,
  quien: Quien,
  ahora: Date,
): Promise<CuentaSoltada | null> {
  await bloquear(tx, quien.gimnasioId);
  const cuenta = await leerCuenta(tx, quien.gimnasioId);
  if (cuenta === null) return null;
  const conectada = estaConectada(cuenta);
  await tx.cuentaWhatsapp.update({
    where: { id: cuenta.id },
    data: {
      encendida: false,
      tokenCifrado: null,
      problema: null,
      problemaDesde: null,
      pruebaEnviadaEn: null,
      pruebaEntregadaEn: null,
      stateHash: null,
      stateExpiraEn: null,
      ...(conectada ? { desconectadaEn: ahora } : {}),
      actualizadoEn: ahora,
    },
  });
  if (!conectada) return null;
  await registrarAuditoria(tx, {
    gimnasioId: quien.gimnasioId,
    usuarioId: quien.usuarioId,
    accion: ACCIONES_AUDITORIA.WHATSAPP_DESCONECTAR,
    entidad: 'cuenta_whatsapp',
    entidadId: cuenta.id,
  });
  return cuenta;
}
