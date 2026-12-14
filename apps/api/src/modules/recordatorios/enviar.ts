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
import { urlPagoParaAviso, type CobroEnAvisos } from '../cobro-en-linea/enlace-de-aviso.js';
import type {
  CanalMensajeria,
  MensajeSaliente,
  NombreCanal,
  ResultadoEnvio,
} from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema, limiteDeReintento, pagoDeLaClave } from './generar.js';
import { enSerie } from '../../lib/serie.js';

/**
 * Envío de una fila de `recordatorios`: reservar (tomarla), enviar y registrar. Lo usan la
 * tarea programada y el aviso de pago recibido. Reglas contra duplicados:
 * - Nunca se llama al proveedor sin haber tomado la fila con un UPDATE atómico.
 * - La llamada va fuera de la transacción; si el proceso muere ahí, la fila queda
 *   `enviando`, pasa a "resultado incierto" y no se reintenta.
 * - Antes de pasar al canal de respaldo se vuelve a revisar (pudo haber un pago).
 * - No decide la ventana horaria: eso le corresponde a quien llama.
 *
 * Con el cron de 11:00 a 15:00 UTC y el plazo de 23 h, en la práctica hay un solo
 * reintento: el tercero casi nunca alcanza a correr. Se acepta, antes que duplicar.
 */

export const MAX_INTENTOS = 3;
const MINUTO_MS = 60_000;
/** Espera antes del segundo y del tercer intento (1 h y 4 h), con holgura para el cron. */
const ESPERA_MIN = [55, 235] as const;
const PLAZO_ENVIANDO_MIN = 30;
/** Error de una fila cuyo envío quedó a medias: no se sabe si el mensaje salió. */
const ERROR_ABANDONADO = 'resultado incierto';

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

/**
 * `sin_cambios`: la fila no estaba para enviar (otro la tomó, ya terminó o aún no toca).
 * `sin_cupo`: el proveedor no acepta más por ahora; queda pendiente sin gastar el intento.
 */
export type ResultadoRecordatorio = 'enviado' | 'fallido' | 'omitido' | 'sin_cambios' | 'sin_cupo';

/** Un "recibimos tu pago" más viejo que esto ya no se envía. */
const PLAZO_AVISO_DE_PAGO_MS = 72 * 60 * 60_000;

export type Reloj = () => Date;

/** `inicio` más el tiempo que va pasando desde que se pide el reloj. */
export function relojDesde(inicio: Date): Reloj {
  const desde = Date.now();
  return () => new Date(inicio.getTime() + (Date.now() - desde));
}

export interface DependenciasEnvio {
  prisma: ClienteBD;
  canales: Canales;
  ahora: Date;
  /** Hora real durante el envío; por defecto, `ahora` más lo que vaya pasando. */
  reloj?: Reloj;
  /**
   * Para poner el botón de pago en los avisos de cobranza; sin esto (cobro apagado) salen sin él.
   * El aviso de pago recibido nunca lo lleva, así que quien solo envía ese no lo necesita.
   */
  cobro?: CobroEnAvisos | null;
}

/** Las dependencias con el reloj ya resuelto. */
type Envio = Omit<DependenciasEnvio, 'ahora' | 'reloj'> & { reloj: Reloj };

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
  gimnasio: string;
  /** Solo para el correo. No se guarda ni se anota: quien lo tenga puede abrir el cobro. */
  urlPago: string | undefined;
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
          AND creado_en > ${limiteDeReintento(ahora).toISOString()}::timestamptz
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
    if (ahora.getTime() - fila.creadoEn.getTime() > PLAZO_AVISO_DE_PAGO_MS) return noCorresponde;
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
  const { telefono } = socio;
  const celular = telefono !== null && esCelular(telefono) ? telefono : null;
  const quiereWhatsapp = socio.aceptaWhatsapp && celular !== null;
  const correo = socio.aceptaCorreo ? socio.email : null;
  const correoPermitido = correo !== null && canales.correoPermitido(correo);

  const destinos: Destinatario[] = [];
  // Si ya se pasó a correo, no se repite WhatsApp: pudo haber llegado.
  if (quiereWhatsapp && canales.whatsapp !== null && !yaPasoACorreo) {
    destinos.push({ canal: 'whatsapp', destino: celular });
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

/** El enlace de pago, solo para un aviso de cobranza que pueda salir por correo. */
async function urlPagoDelAviso(
  tx: ClienteTx,
  cobro: CobroEnAvisos | null | undefined,
  fila: Fila,
  destinos: readonly Destinatario[],
): Promise<string | undefined> {
  if (!cobro || fila.tipo === 'pago_recibido') return undefined;
  if (!destinos.some((destino) => destino.canal === 'correo')) return undefined;
  const { gimnasioId, membresia } = fila;
  return urlPagoParaAviso(tx, cobro, { gimnasioId, socioId: membresia.socio.id });
}

/** En una sola transacción: toma la fila, revalida, elige canal y lo deja anotado. */
async function preparar(
  envio: Envio,
  gimnasioId: string,
  id: string,
): Promise<Tomada | ResultadoRecordatorio> {
  const { prisma, canales } = envio;
  const ahora = envio.reloj();
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    if (!(await tomar(tx, id, ahora))) return 'sin_cambios';
    const fila = await leerFila(tx, id);

    const datos = await prepararVariables(tx, fila, ahora);
    if ('motivo' in datos) return descartar(tx, fila, datos.motivo, ahora);
    const destinos = elegirDestinos(fila.membresia.socio, canales, fila.canal === 'correo');
    if (typeof destinos === 'string') return descartar(tx, fila, destinos, ahora);
    const [principal, ...respaldos] = destinos;
    if (principal === undefined) return descartar(tx, fila, 'sin canal autorizado', ahora);
    const urlPago = await urlPagoDelAviso(tx, envio.cobro, fila, destinos);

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
      gimnasio: fila.gimnasio.nombre,
      urlPago,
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
    // No se sabe hasta dónde llegó. El error original podría traer datos del destinatario.
    return { ...fallo, incierto: true };
  }
}

/** Anota en la fila tomada. Solo mientras siga siendo de este intento. */
async function anotar(
  tx: ClienteTx,
  tomada: Tomada,
  ahora: Date,
  data: Parameters<ClienteTx['recordatorio']['updateMany']>[0]['data'],
): Promise<void> {
  await tx.recordatorio.updateMany({
    where: { id: tomada.id, intentos: tomada.intentos },
    data: { ...data, actualizadoEn: ahora },
  });
}

/**
 * Antes del canal de respaldo: el aviso todavía tiene que corresponder (pudo registrarse un
 * pago) y el canal seguir autorizado. Si es así, lo deja anotado antes de llamar, por si el
 * proceso muere.
 */
async function pasarARespaldo(
  envio: Envio,
  tomada: Tomada,
  respaldo: Destinatario,
): Promise<boolean> {
  const ahora = envio.reloj();
  return enContexto(envio.prisma, contextoDeSistema(tomada.gimnasioId), async (tx) => {
    const fila = await leerFila(tx, tomada.id);
    const datos = await prepararVariables(tx, fila, ahora);
    if ('motivo' in datos) return false;
    const destinos = elegirDestinos(fila.membresia.socio, envio.canales, true);
    const autorizado =
      typeof destinos !== 'string' &&
      destinos.some((d) => d.canal === respaldo.canal && d.destino === respaldo.destino);
    if (!autorizado) return false;
    await anotar(tx, tomada, ahora, { canal: respaldo.canal });
    return true;
  });
}

/** Envía por el canal preferido y, si falla, por el respaldo autorizado. */
async function despachar(
  envio: Envio,
  tomada: Tomada,
): Promise<'enviado' | 'fallido' | 'sin_cupo'> {
  const enviarPor = ({ canal, destino }: Destinatario) =>
    llamar(envio.canales[canal], {
      destino,
      plantilla: tomada.plantilla,
      variables: tomada.variables,
      gimnasio: tomada.gimnasio,
      // WhatsApp usa su plantilla aprobada: no lleva el enlace.
      ...(canal === 'correo' && tomada.urlPago !== undefined ? { urlPago: tomada.urlPago } : {}),
      claveIdempotencia: tomada.clave,
    });

  const [principal, ...respaldos] = tomada.destinos;
  let usado = principal;
  let resultado = await enviarPor(principal);
  // Basta con que un intento haya sido dudoso: el mensaje pudo haber llegado.
  let incierto = !resultado.ok && resultado.incierto === true;
  await enSerie(respaldos, async (respaldo) => {
    if (resultado.ok || !(await pasarARespaldo(envio, tomada, respaldo))) return false;
    usado = respaldo;
    resultado = await enviarPor(respaldo);
    incierto ||= !resultado.ok && resultado.incierto === true;
    return true;
  });

  const ahora = envio.reloj();
  // Sin cupo y sin dudas de que algo haya salido: se devuelve a la fila, como si no se
  // hubiera intentado, para que salga cuando haya cupo.
  if (!resultado.ok && resultado.sinCupo === true && !incierto) {
    const error = resultado.error.slice(0, 300);
    await enContexto(envio.prisma, contextoDeSistema(tomada.gimnasioId), (tx) =>
      anotar(tx, tomada, ahora, {
        estado: 'pendiente',
        intentos: tomada.intentos - 1,
        canal: usado.canal,
        error,
      }),
    );
    return 'sin_cupo';
  }
  const data = resultado.ok
    ? {
        estado: 'enviado' as const,
        proveedorMensajeId: resultado.proveedorId.slice(0, 200),
        error: null,
        enviadoEn: ahora,
      }
    : {
        estado: 'fallido' as const,
        error: resultado.error.slice(0, 300),
        reintentable: resultado.reintentable && tomada.intentos < MAX_INTENTOS,
      };
  await enContexto(envio.prisma, contextoDeSistema(tomada.gimnasioId), (tx) =>
    // Solo se marca: una duda de un intento anterior no se borra.
    anotar(tx, tomada, ahora, { ...data, canal: usado.canal, ...(incierto ? { incierto } : {}) }),
  );
  return data.estado;
}

/** Procesa una fila: tomar → enviar → registrar. No lanza por fallas del proveedor. */
export async function enviarRecordatorio(
  deps: DependenciasEnvio,
  fila: { gimnasioId: string; id: string },
): Promise<ResultadoRecordatorio> {
  const { prisma, canales, ahora, reloj = relojDesde(ahora), cobro } = deps;
  const envio = { prisma, canales, reloj, cobro };
  const preparado = await preparar(envio, fila.gimnasioId, fila.id);
  return typeof preparado === 'string' ? preparado : despachar(envio, preparado);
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
  return enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.recordatorio.findMany({
      where: {
        OR: [
          { estado: 'pendiente' },
          { estado: 'fallido', reintentable: true, creadoEn: { gt: limiteDeReintento(ahora) } },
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
        error: ERROR_ABANDONADO,
        incierto: true,
        reintentable: false,
        actualizadoEn: ahora,
      },
    }),
  );
  return count;
}

/** Los fallidos que ya pasaron el plazo dejan de ser reintentables. */
export async function vencerReintentos(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<void> {
  await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.recordatorio.updateMany({
      where: {
        estado: 'fallido',
        reintentable: true,
        creadoEn: { lte: limiteDeReintento(ahora) },
      },
      data: { reintentable: false, actualizadoEn: ahora },
    }),
  );
}
