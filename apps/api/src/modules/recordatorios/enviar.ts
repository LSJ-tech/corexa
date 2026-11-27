import {
  avisoQueCorresponde,
  dateAFecha,
  esCelular,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  type NombrePlantilla,
  type TipoAviso,
} from '@corexa/shared';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import type {
  CanalMensajeria,
  MensajeSaliente,
  NombreCanal,
  ResultadoEnvio,
} from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema, pagoDeLaClave } from './generar.js';

/**
 * Envío de una fila de `recordatorios`: reservar (tomarla), enviar y registrar. Lo usan la
 * tarea programada y el aviso de pago recibido. Reglas contra duplicados:
 * - Nunca se llama al proveedor sin haber tomado la fila con un UPDATE atómico.
 * - La llamada va fuera de la transacción; si el proceso muere ahí, la fila queda
 *   `enviando`, pasa a "resultado incierto" y no se reintenta.
 * - No decide la ventana horaria: eso le corresponde a quien llama.
 */

export const MAX_INTENTOS = 3;
const MINUTO_MS = 60_000;
/** Espera antes del segundo y del tercer intento (1 h y 4 h), con holgura para el cron. */
const ESPERA_MIN = [55, 235] as const;
/**
 * Resend recuerda la clave de idempotencia unas 24 horas: pasado ese plazo, repetir un envío
 * de resultado dudoso podría duplicarlo. Se cuenta desde que se creó el aviso, que nunca es
 * posterior al primer intento.
 */
const PLAZO_REINTENTO_MIN = 23 * 60;
const PLAZO_ENVIANDO_MIN = 30;

const PLANTILLA_DE: Record<TipoAviso, NombrePlantilla> = {
  preventivo: 'aviso_vencimiento',
  vencido: 'plan_vencido',
  moroso: 'recordatorio_moroso',
  pago_recibido: 'pago_recibido',
};

export type MotivoOmision =
  | 'sin canal autorizado'
  | 'WhatsApp no configurado'
  | 'fuera de la lista de prueba'
  | 'ya no corresponde'
  | 'pago anulado';

/** `sin_cambios`: la fila no estaba para enviar (otro la tomó, ya terminó o aún no toca). */
export type ResultadoRecordatorio = 'enviado' | 'fallido' | 'omitido' | 'sin_cambios';

export interface DependenciasEnvio {
  prisma: ClienteBD;
  canales: Canales;
  ahora: Date;
}

interface Destinatario {
  canal: NombreCanal;
  destino: string;
}

interface Tomada {
  id: string;
  gimnasioId: string;
  clave: string;
  plantilla: NombrePlantilla;
  variables: string[];
  intentos: number;
  /** En orden de preferencia: el segundo es el respaldo si el primero falla. */
  destinos: [Destinatario, ...Destinatario[]];
}

function haceMinutos(ahora: Date, minutos: number): string {
  return new Date(ahora.getTime() - minutos * MINUTO_MS).toISOString();
}

/**
 * Toma la fila si está para enviar: pendiente, o fallida reintentable con intentos, espera
 * cumplida y dentro del plazo. Es un solo UPDATE: de dos a la vez, el segundo no la ve.
 */
async function tomar(tx: ClienteTx, id: string, ahora: Date): Promise<boolean> {
  const [segunda, tercera] = ESPERA_MIN;
  const filas = await tx.$queryRaw<{ id: string }[]>`
    UPDATE recordatorios
    SET estado = 'enviando', intentos = intentos + 1, reintentable = false,
        actualizado_en = ${ahora.toISOString()}::timestamptz
    WHERE id = ${id}::uuid
      AND intentos < ${MAX_INTENTOS}::int
      AND (
        estado = 'pendiente'
        OR (
          estado = 'fallido' AND reintentable
          AND creado_en > ${haceMinutos(ahora, PLAZO_REINTENTO_MIN)}::timestamptz
          AND actualizado_en <= CASE WHEN intentos = 1
                THEN ${haceMinutos(ahora, segunda)}::timestamptz
                ELSE ${haceMinutos(ahora, tercera)}::timestamptz END
        )
      )
    RETURNING id::text AS "id"`;
  return filas.length === 1;
}

function leerFila(tx: ClienteTx, id: string) {
  return tx.recordatorio.findUniqueOrThrow({
    where: { id },
    include: {
      gimnasio: { select: { nombre: true, activo: true, diasAviso: true, diasGracia: true } },
      membresia: { select: { estado: true, vencimiento: true, socio: true } },
    },
  });
}

type Fila = Awaited<ReturnType<typeof leerFila>>;

/** Revalida justo antes de enviar y arma las variables de la plantilla. */
async function prepararVariables(
  tx: ClienteTx,
  fila: Fila,
  ahora: Date,
): Promise<{ variables: string[] } | { motivo: MotivoOmision }> {
  const { gimnasio, membresia } = fila;
  const { socio } = membresia;
  const noCorresponde = { motivo: 'ya no corresponde' } as const;
  if (!gimnasio.activo || !socio.activo || membresia.estado !== 'activa') return noCorresponde;

  if (fila.tipo === 'pago_recibido') {
    const pagoId = pagoDeLaClave(fila.claveIdempotencia);
    const pago =
      pagoId === null
        ? null
        : await tx.pago.findUnique({
            where: { id: pagoId },
            select: { monto: true, vencimientoNuevo: true, anulado: true, membresiaId: true },
          });
    if (pago?.membresiaId !== fila.membresiaId) return noCorresponde;
    if (pago.anulado) return { motivo: 'pago anulado' };
    const vencimiento = formatearFecha(dateAFecha(pago.vencimientoNuevo));
    return { variables: [socio.nombre, formatearPesos(pago.monto), vencimiento] };
  }

  const vencimiento = dateAFecha(membresia.vencimiento);
  // El ciclo sigue vigente y hoy todavía toca este tipo de aviso (un pago lo cambia).
  const vigente = vencimiento === dateAFecha(fila.cicloVencimiento);
  const toca = avisoQueCorresponde({
    vencimiento,
    hoy: hoyEnChile(ahora),
    diasAviso: gimnasio.diasAviso,
    diasGracia: gimnasio.diasGracia,
    enviados: [],
  });
  if (!vigente || toca?.tipo !== fila.tipo) return noCorresponde;
  return { variables: [socio.nombre, gimnasio.nombre, formatearFecha(vencimiento)] };
}

/**
 * Canales que se pueden usar, solo con consentimiento: WhatsApp (celular y canal activo) y
 * después correo (con dirección y permitido por CORREO_SOLO_A).
 */
function elegirDestinos(
  socio: Fila['membresia']['socio'],
  canales: Canales,
  yaPasoACorreo: boolean,
): Destinatario[] | MotivoOmision {
  const quiereWhatsapp = socio.aceptaWhatsapp && esCelular(socio.telefono);
  const correo = socio.aceptaCorreo ? socio.email : null;
  const correoPermitido = correo !== null && canales.correoPermitido(correo);

  const destinos: Destinatario[] = [];
  // Si ya se pasó a correo, no se repite WhatsApp: pudo haber llegado.
  if (quiereWhatsapp && canales.whatsapp !== null && !yaPasoACorreo) {
    destinos.push({ canal: 'whatsapp', destino: socio.telefono });
  }
  if (correoPermitido) destinos.push({ canal: 'correo', destino: correo });

  if (destinos.length > 0) return destinos;
  if (correo !== null && !correoPermitido) return 'fuera de la lista de prueba';
  if (quiereWhatsapp && canales.whatsapp === null) return 'WhatsApp no configurado';
  return 'sin canal autorizado';
}

/**
 * Cierra sin enviar una fila recién tomada. El intento no se cuenta. Si ya había fallado
 * antes y el aviso dejó de corresponder, conserva ese fallo.
 */
async function descartar(
  tx: ClienteTx,
  fila: Fila,
  motivo: MotivoOmision,
  ahora: Date,
): Promise<ResultadoRecordatorio> {
  const intentos = fila.intentos - 1;
  const conservarFallo = intentos > 0 && motivo === 'ya no corresponde';
  await tx.recordatorio.update({
    where: { id: fila.id },
    data: {
      estado: conservarFallo ? 'fallido' : 'omitido',
      motivoOmision: conservarFallo ? null : motivo,
      intentos,
      actualizadoEn: ahora,
    },
  });
  return conservarFallo ? 'sin_cambios' : 'omitido';
}

/** En una sola transacción: toma la fila, revalida, elige canal y lo deja anotado. */
async function preparar(
  deps: DependenciasEnvio,
  gimnasioId: string,
  id: string,
): Promise<Tomada | ResultadoRecordatorio> {
  const { prisma, canales, ahora } = deps;
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    if (!(await tomar(tx, id, ahora))) return 'sin_cambios';
    const fila = await leerFila(tx, id);

    const datos = await prepararVariables(tx, fila, ahora);
    if ('motivo' in datos) return descartar(tx, fila, datos.motivo, ahora);
    const destinos = elegirDestinos(fila.membresia.socio, canales, fila.canal === 'correo');
    if (typeof destinos === 'string') return descartar(tx, fila, destinos, ahora);
    const [principal, ...respaldos] = destinos;
    if (principal === undefined) return descartar(tx, fila, 'sin canal autorizado', ahora);

    await tx.recordatorio.update({
      where: { id },
      data: { canal: principal.canal, actualizadoEn: ahora },
    });
    return {
      id,
      gimnasioId,
      clave: fila.claveIdempotencia,
      plantilla: PLANTILLA_DE[fila.tipo],
      variables: datos.variables,
      intentos: fila.intentos,
      destinos: [principal, ...respaldos],
    };
  });
}

async function llamar(
  canal: CanalMensajeria | null,
  mensaje: MensajeSaliente,
): Promise<ResultadoEnvio> {
  const fallo = { ok: false, error: 'Error inesperado al enviar', reintentable: false } as const;
  if (canal === null) return fallo;
  try {
    return await canal.enviar(mensaje);
  } catch {
    // El error original podría traer datos del destinatario: no se guarda.
    return fallo;
  }
}

/** Anota en la fila tomada. Solo mientras siga siendo de este intento. */
async function anotar(
  deps: DependenciasEnvio,
  tomada: Tomada,
  data: Parameters<ClienteTx['recordatorio']['updateMany']>[0]['data'],
): Promise<void> {
  await enContexto(deps.prisma, contextoDeSistema(tomada.gimnasioId), (tx) =>
    tx.recordatorio.updateMany({
      where: { id: tomada.id, intentos: tomada.intentos },
      data: { ...data, actualizadoEn: deps.ahora },
    }),
  );
}

/** Envía por el canal preferido y, si falla, por el respaldo autorizado. */
async function despachar(deps: DependenciasEnvio, tomada: Tomada): Promise<'enviado' | 'fallido'> {
  const enviarPor = ({ canal, destino }: Destinatario) =>
    llamar(deps.canales[canal], {
      destino,
      plantilla: tomada.plantilla,
      variables: tomada.variables,
      claveIdempotencia: tomada.clave,
    });

  const [principal, ...respaldos] = tomada.destinos;
  let usado = principal;
  let resultado = await enviarPor(principal);
  for (const respaldo of respaldos) {
    if (resultado.ok) break;
    // Antes de llamar: si el proceso muere ahora, queda registrado por dónde iba.
    await anotar(deps, tomada, { canal: respaldo.canal });
    usado = respaldo;
    resultado = await enviarPor(respaldo);
  }

  if (resultado.ok) {
    await anotar(deps, tomada, {
      estado: 'enviado',
      canal: usado.canal,
      proveedorMensajeId: resultado.proveedorId.slice(0, 200),
      error: null,
      enviadoEn: deps.ahora,
    });
    return 'enviado';
  }
  await anotar(deps, tomada, {
    estado: 'fallido',
    canal: usado.canal,
    error: resultado.error.slice(0, 300),
    reintentable: resultado.reintentable && tomada.intentos < MAX_INTENTOS,
  });
  return 'fallido';
}

/** Procesa una fila: tomar → enviar → registrar. No lanza por fallas del proveedor. */
export async function enviarRecordatorio(
  deps: DependenciasEnvio,
  fila: { gimnasioId: string; id: string },
): Promise<ResultadoRecordatorio> {
  const preparado = await preparar(deps, fila.gimnasioId, fila.id);
  return typeof preparado === 'string' ? preparado : despachar(deps, preparado);
}

/**
 * Candidatas a enviar de un gimnasio: pendientes y fallidas reintentables aún dentro del
 * plazo. Si ya les toca, lo decide la toma de cada una.
 */
export async function filasPorEnviar(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<{ gimnasioId: string; id: string }[]> {
  const desde = new Date(ahora.getTime() - PLAZO_REINTENTO_MIN * MINUTO_MS);
  return enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.recordatorio.findMany({
      where: {
        OR: [
          { estado: 'pendiente' },
          { estado: 'fallido', reintentable: true, creadoEn: { gt: desde } },
        ],
      },
      select: { id: true, gimnasioId: true },
      orderBy: { id: 'asc' },
    }),
  );
}

/**
 * Filas que llevan demasiado tiempo `enviando`: el proceso que las tomó murió y no se sabe
 * si el mensaje salió. No se reintentan. Devuelve cuántas eran.
 */
export async function marcarInciertos(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<number> {
  const limite = new Date(ahora.getTime() - PLAZO_ENVIANDO_MIN * MINUTO_MS);
  const { count } = await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.recordatorio.updateMany({
      where: { estado: 'enviando', actualizadoEn: { lt: limite } },
      data: {
        estado: 'fallido',
        error: 'resultado incierto',
        reintentable: false,
        actualizadoEn: ahora,
      },
    }),
  );
  return count;
}
