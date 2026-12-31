import {
  avisoQueCorresponde,
  dateAFecha,
  esRefuerzo,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  mensajePara,
  mensajeWhatsapp,
  refuerzoQueCorresponde,
  respetaSeparacion,
  type AvisoDelCiclo,
  type NombrePlantilla,
  type TipoAviso,
  type TipoRefuerzo,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { bajaDeCorreo } from '../avisos-correo/enlace.js';
import { enlacePagoParaAviso, type CobroEnAvisos } from '../cobro-en-linea/enlace-de-aviso.js';
import type {
  BajaCorreo,
  CanalCorreo,
  MensajeSaliente,
  ResultadoEnvio,
} from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { enviarAviso, type IntentoWhatsapp } from '../whatsapp/aviso.js';
import {
  canalDelGimnasio,
  celularDeWhatsapp,
  type CanalGimnasio,
  type EnvioWhatsapp,
  type EstadoCanal,
} from '../whatsapp/canal-gimnasio.js';
import { anotarProblema } from '../whatsapp/problema.js';
import {
  aAvisoDelCiclo,
  avisosRecientes,
  contextoDeSistema,
  esDeOtroCiclo,
  limiteDeReintento,
  pagoDeLaClave,
  type AvisoReciente,
} from './generar.js';
import { PLANTILLA_DE } from './plantillas.js';

/**
 * Envío de una fila de `recordatorios`: reservar (tomarla), enviar y registrar. Lo usan la
 * tarea programada y el aviso de pago recibido. Reglas contra duplicados:
 * - Nunca se llama al proveedor sin haber tomado la fila con un UPDATE atómico.
 * - La llamada va fuera de la transacción; si el proceso muere ahí, la fila queda
 *   `enviando`, pasa a "resultado incierto" y no se reintenta.
 * - El tipo decide el canal: los avisos del plan y el comprobante salen por correo; los
 *   refuerzos, por el WhatsApp del gimnasio. No hay respaldo de uno en el otro.
 * - No decide la ventana horaria: eso le corresponde a quien llama.
 * - Un aviso del plan que hoy no puede salir (ya salió otro, o no cumple el límite de
 *   cobranza) vuelve a `pendiente` sin gastar el intento.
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

export type MotivoOmision =
  | 'sin canal autorizado'
  | 'WhatsApp no configurado'
  | 'fuera de la lista de prueba'
  | 'ya no corresponde'
  | 'pago anulado';

/**
 * `sin_cambios`: la fila no estaba para enviar (otro la tomó, ya terminó o aún no toca) o es un
 * correo que espera al día que le corresponde.
 * `sin_cupo`: el proveedor de correo no acepta más por ahora; queda pendiente sin gastar el
 * intento. `espera_whatsapp`: igual, pero solo esta fila: WhatsApp no puede enviarla ahora.
 */
export type ResultadoRecordatorio =
  'enviado' | 'fallido' | 'omitido' | 'sin_cambios' | 'sin_cupo' | 'espera_whatsapp';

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
  /** `null`: la instalación no envía WhatsApp. */
  whatsapp: EnvioWhatsapp | null;
  /** Para el enlace de cada correo con que el socio deja de recibirlos. */
  enlaces: Pick<Config, 'APP_URL' | 'API_URL'>;
  /** Para anotar el tipo de una falla al registrar un problema de WhatsApp. */
  alFallarWhatsapp?: (error: unknown) => void;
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

type Destinatario =
  | { canal: 'correo'; destino: string; plantilla: NombrePlantilla }
  | { canal: 'whatsapp'; destino: string; mensaje: string; cuenta: CanalGimnasio };

interface Tomada {
  id: string;
  gimnasioId: string;
  clave: string;
  variables: string[];
  gimnasio: string;
  /** Solo para el correo. No se guarda ni se anota: quien lo tenga puede abrir el cobro. */
  urlPago: string | undefined;
  /** El mismo enlace, para el botón de WhatsApp. */
  codigoPago: string | undefined;
  /** Lleva el código del socio: no se guarda ni se anota. */
  baja: BajaCorreo;
  intentos: number;
  destinatario: Destinatario;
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

/** Los demás avisos del mismo ciclo, hayan llegado o no. */
async function otrosDelCiclo(tx: ClienteTx, fila: Fila): Promise<AvisoDelCiclo[]> {
  const filas = await tx.recordatorio.findMany({
    where: {
      membresiaId: fila.membresiaId,
      cicloVencimiento: fila.cicloVencimiento,
      id: { not: fila.id },
    },
  });
  return filas.map(aAvisoDelCiclo);
}

/** Lo que le llegó hace poco al socio, sin contar este mismo aviso. */
async function recientesDelSocio(tx: ClienteTx, fila: Fila, ahora: Date): Promise<AvisoReciente[]> {
  const recientes = await avisosRecientes(tx, ahora, fila.membresia.socio.id);
  return recientes.filter((aviso) => aviso.id !== fila.id);
}

/** ¿Hoy todavía toca este tipo de aviso? Un pago o el paso de los días lo cambian. */
async function sigueTocando(tx: ClienteTx, fila: Fila, ahora: Date): Promise<boolean> {
  const { gimnasio, membresia } = fila;
  const vencimiento = dateAFecha(membresia.vencimiento);
  if (vencimiento !== dateAFecha(fila.cicloVencimiento)) return false;
  const datos = {
    vencimiento,
    hoy: hoyEnChile(ahora),
    diasAviso: gimnasio.diasAviso,
    diasGracia: gimnasio.diasGracia,
  };
  if (!esRefuerzo(fila.tipo)) {
    return avisoQueCorresponde({ ...datos, enviados: [] })?.tipo === fila.tipo;
  }
  const avisos = await otrosDelCiclo(tx, fila);
  const ciclo = { membresiaId: fila.membresiaId, vencimiento };
  const deOtrosCiclos = (await recientesDelSocio(tx, fila, ahora)).filter((aviso) =>
    esDeOtroCiclo(aviso, ciclo),
  );
  return refuerzoQueCorresponde({ ...datos, avisos, deOtrosCiclos }) === fila.tipo;
}

/** El comprobante: el pago tiene que seguir en pie y ser reciente. */
async function variablesDePago(
  tx: ClienteTx,
  fila: Fila,
  ahora: Date,
): Promise<{ variables: string[] } | { motivo: MotivoOmision }> {
  const noCorresponde = { motivo: 'ya no corresponde' } as const;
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
  return { variables: [fila.membresia.socio.nombre, formatearPesos(pago.monto), vencimiento] };
}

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
  if (fila.tipo === 'pago_recibido') return variablesDePago(tx, fila, ahora);
  if (!(await sigueTocando(tx, fila, ahora))) return noCorresponde;
  const variables = [socio.nombre, gimnasio.nombre];
  if (esRefuerzo(fila.tipo)) return { variables };
  return { variables: [...variables, formatearFecha(dateAFecha(membresia.vencimiento))] };
}

type Socio = Fila['membresia']['socio'];

/** El correo al que se le puede escribir; null si no lo aceptó o CORREO_SOLO_A no lo permite. */
function correoDe(socio: Socio, canales: Canales): string | null {
  const correo = socio.aceptaCorreo ? socio.email : null;
  return correo !== null && canales.correoPermitido(correo) ? correo : null;
}

function destinoDeCorreo(
  socio: Socio,
  canales: Canales,
  plantilla: NombrePlantilla,
): Destinatario | MotivoOmision {
  const destino = correoDe(socio, canales);
  if (destino !== null) return { canal: 'correo', destino, plantilla };
  const tieneCorreo = socio.aceptaCorreo && socio.email !== null;
  return tieneCorreo ? 'fuera de la lista de prueba' : 'sin canal autorizado';
}

/** `espera`: el gimnasio tiene WhatsApp, pero ahora no puede enviar este mensaje. */
function destinoDeWhatsapp(
  socio: Socio,
  p: { whatsapp: EstadoCanal; tipo: TipoRefuerzo; conPago: boolean },
): Destinatario | MotivoOmision | 'espera' {
  const { whatsapp, tipo, conPago } = p;
  const destino = celularDeWhatsapp(socio);
  if (destino === null) return 'sin canal autorizado';
  if (whatsapp === null) return 'WhatsApp no configurado';
  if (typeof whatsapp === 'string') return 'espera';
  const mensaje = mensajePara(tipo, { conPago, aprobados: whatsapp.aprobados });
  return mensaje === null ? 'espera' : { canal: 'whatsapp', destino, mensaje, cuenta: whatsapp };
}

const DE_DEUDA: ReadonlySet<TipoAviso> = new Set(['vencido', 'moroso']);

/**
 * ¿Este correo tiene que esperar otro día? Nunca dos avisos el mismo día, salvo el comprobante,
 * y los de deuda cumplen además el límite de cobranza. Cuenta todo lo que le llegó al socio,
 * de cualquier vencimiento.
 */
async function debeEsperar(tx: ClienteTx, fila: Fila, ahora: Date): Promise<boolean> {
  if (fila.tipo === 'pago_recibido') return false;
  const llegados = await recientesDelSocio(tx, fila, ahora);
  const hoy = hoyEnChile(ahora);
  if (llegados.some((aviso) => aviso.fecha === hoy)) return true;
  return DE_DEUDA.has(fila.tipo) && !respetaSeparacion(hoy, llegados);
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

/** ¿El mensaje va a mostrar el pago? El correo de cobranza, o el WhatsApp con botón aprobado. */
function muestraPago(envio: Envio, fila: Fila, whatsapp: EstadoCanal): boolean {
  const { socio } = fila.membresia;
  if (!esRefuerzo(fila.tipo)) {
    return fila.tipo !== 'pago_recibido' && correoDe(socio, envio.canales) !== null;
  }
  if (whatsapp === null || typeof whatsapp === 'string') return false;
  if (celularDeWhatsapp(socio) === null) return false;
  const mensaje = mensajePara(fila.tipo, { conPago: true, aprobados: whatsapp.aprobados });
  return mensajeWhatsapp(mensaje ?? '')?.conPago === true;
}

/** El enlace de pago, solo para un aviso que lo vaya a mostrar. */
async function enlaceDelAviso(
  tx: ClienteTx,
  envio: Envio,
  fila: Fila,
  whatsapp: EstadoCanal,
): Promise<{ codigo: string; url: string } | undefined> {
  if (!envio.cobro || !muestraPago(envio, fila, whatsapp)) return undefined;
  const { gimnasioId, membresia } = fila;
  return enlacePagoParaAviso(tx, envio.cobro, { gimnasioId, socioId: membresia.socio.id });
}

/** Devuelve a la fila un aviso tomado que espera a WhatsApp: el intento no se cuenta. */
async function dejarEnEspera(
  tx: ClienteTx,
  fila: Fila,
  ahora: Date,
): Promise<ResultadoRecordatorio> {
  await tx.recordatorio.update({
    where: { id: fila.id },
    // Con el canal anotado se lee "en espera de WhatsApp".
    data: {
      estado: 'pendiente',
      canal: 'whatsapp',
      intentos: fila.intentos - 1,
      actualizadoEn: ahora,
    },
  });
  return 'espera_whatsapp';
}

/**
 * Deja el correo para otro día sin gastar el intento. Con un intento anterior no espera: se
 * cierra con ese fallo, porque repetirlo más tarde podría duplicarlo.
 */
async function posponer(tx: ClienteTx, fila: Fila, ahora: Date): Promise<ResultadoRecordatorio> {
  if (fila.intentos > 1) return descartar(tx, fila, 'ya no corresponde', ahora);
  await tx.recordatorio.update({
    where: { id: fila.id },
    data: { estado: 'pendiente', intentos: fila.intentos - 1, actualizadoEn: ahora },
  });
  return 'sin_cambios';
}

/** El WhatsApp del gimnasio, solo para un refuerzo a quien se le puede escribir. */
async function canalDeLaFila(
  tx: ClienteTx,
  envio: Envio,
  fila: Fila,
  ahora: Date,
): Promise<EstadoCanal> {
  const { socio } = fila.membresia;
  if (!esRefuerzo(fila.tipo) || celularDeWhatsapp(socio) === null) return null;
  const pedido = { whatsapp: envio.whatsapp, socioId: socio.id, recordatorioId: fila.id, ahora };
  return canalDelGimnasio(tx, pedido, fila.gimnasioId);
}

/** En una sola transacción: toma la fila, revalida, decide el destino y lo deja anotado. */
async function preparar(
  envio: Envio,
  gimnasioId: string,
  id: string,
): Promise<Tomada | ResultadoRecordatorio> {
  const { prisma, canales, whatsapp } = envio;
  const ahora = envio.reloj();
  const cuenta = { claveIlegible: false };
  const preparado = await enContexto(
    prisma,
    contextoDeSistema(gimnasioId),
    async (tx): Promise<Tomada | ResultadoRecordatorio> => {
      if (!(await tomar(tx, id, ahora))) return 'sin_cambios';
      const fila = await leerFila(tx, id);

      const datos = await prepararVariables(tx, fila, ahora);
      if ('motivo' in datos) return descartar(tx, fila, datos.motivo, ahora);
      const { socio } = fila.membresia;
      const canal = await canalDeLaFila(tx, envio, fila, ahora);
      cuenta.claveIlegible = canal === 'sin_clave';
      const enlace = await enlaceDelAviso(tx, envio, fila, canal);
      const conPago = enlace !== undefined;
      const destinatario = esRefuerzo(fila.tipo)
        ? destinoDeWhatsapp(socio, { whatsapp: canal, tipo: fila.tipo, conPago })
        : destinoDeCorreo(socio, canales, PLANTILLA_DE[fila.tipo]);
      if (destinatario === 'espera') return dejarEnEspera(tx, fila, ahora);
      if (typeof destinatario === 'string') return descartar(tx, fila, destinatario, ahora);
      if (destinatario.canal === 'correo' && (await debeEsperar(tx, fila, ahora))) {
        return posponer(tx, fila, ahora);
      }

      await tx.recordatorio.update({
        where: { id },
        data: { canal: destinatario.canal, actualizadoEn: ahora },
      });
      return {
        id,
        gimnasioId,
        clave: fila.claveIdempotencia,
        variables: datos.variables,
        gimnasio: fila.gimnasio.nombre,
        urlPago: enlace?.url,
        codigoPago: enlace?.codigo,
        baja: bajaDeCorreo(envio.enlaces, {
          gimnasio: fila.gimnasio.nombre,
          codigoAvisos: socio.codigoAvisos,
        }),
        intentos: fila.intentos,
        destinatario,
      };
    },
  );
  // El correo al administrador no va dentro de la transacción.
  if (cuenta.claveIlegible && whatsapp)
    await anotarClaveIlegible(envio, whatsapp, gimnasioId, ahora);
  return preparado;
}

/** Una clave que no se puede leer es un problema de la cuenta: hay que volver a conectar. */
async function anotarClaveIlegible(
  envio: Envio,
  whatsapp: EnvioWhatsapp,
  gimnasioId: string,
  ahora: Date,
): Promise<void> {
  const { prisma, canales, alFallarWhatsapp: alFallar } = envio;
  const deps = { prisma, canales, appUrl: whatsapp.appUrl, alFallar };
  try {
    await anotarProblema(deps, gimnasioId, 'clave', ahora);
  } catch (error) {
    alFallar?.(error);
  }
}

async function llamar(canal: CanalCorreo, mensaje: MensajeSaliente): Promise<ResultadoEnvio> {
  try {
    return await canal.enviar(mensaje);
  } catch {
    // No se sabe hasta dónde llegó. El error original podría traer datos del destinatario.
    return { ok: false, error: 'Error inesperado al enviar', reintentable: false, incierto: true };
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

function enviarPor(envio: Envio, tomada: Tomada): Promise<IntentoWhatsapp> {
  const { prisma, canales, whatsapp, reloj, alFallarWhatsapp: alFallar } = envio;
  const { gimnasioId, variables, destinatario } = tomada;
  if (destinatario.canal === 'correo') {
    return llamar(canales.correo, {
      destino: destinatario.destino,
      plantilla: destinatario.plantilla,
      variables,
      gimnasio: tomada.gimnasio,
      ...(tomada.urlPago === undefined ? {} : { urlPago: tomada.urlPago }),
      baja: tomada.baja,
      claveIdempotencia: tomada.clave,
    });
  }
  // Sin WhatsApp en la instalación no se elige ese destino.
  if (!whatsapp) throw new Error('WhatsApp no está configurado.');
  const { destino, mensaje, cuenta } = destinatario;
  const conPago = mensajeWhatsapp(mensaje)?.conPago === true;
  return enviarAviso(
    { prisma, canales, whatsapp, alFallar },
    {
      gimnasioId,
      cuenta,
      reloj,
      datos: {
        destino,
        mensaje,
        variables,
        ...(conPago ? { codigoPago: tomada.codigoPago } : {}),
        referencia: tomada.id,
      },
    },
  );
}

/** Envía y deja anotado qué pasó. */
async function despachar(
  envio: Envio,
  tomada: Tomada,
): Promise<'enviado' | 'fallido' | 'sin_cupo' | 'espera_whatsapp'> {
  const resultado = await enviarPor(envio, tomada);
  const incierto = !resultado.ok && resultado.incierto === true;
  const { canal } = tomada.destinatario;

  const ahora = envio.reloj();
  const enContextoDelGimnasio = (data: Parameters<typeof anotar>[3]) =>
    enContexto(envio.prisma, contextoDeSistema(tomada.gimnasioId), (tx) =>
      anotar(tx, tomada, ahora, data),
    );
  // Solo se marca: una duda de un intento anterior no se borra.
  const duda = incierto ? { incierto } : {};
  if (!resultado.ok) {
    const error = resultado.error.slice(0, 300);
    // Se devuelve a la fila como si no se hubiera intentado.
    const devolver = { estado: 'pendiente', intentos: tomada.intentos - 1, error, canal } as const;
    // Sin cupo y sin dudas de que algo haya salido: sale cuando haya cupo.
    if (resultado.sinCupo === true && !incierto) {
      await enContextoDelGimnasio(devolver);
      return 'sin_cupo';
    }
    if (resultado.espera === true) {
      await enContextoDelGimnasio(devolver);
      return 'espera_whatsapp';
    }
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
  await enContextoDelGimnasio({ ...data, ...duda, canal });
  return data.estado;
}

/** Procesa una fila: tomar → enviar → registrar. No lanza por fallas del proveedor. */
export async function enviarRecordatorio(
  deps: DependenciasEnvio,
  fila: { gimnasioId: string; id: string },
): Promise<ResultadoRecordatorio> {
  const { ahora, reloj = relojDesde(ahora), ...resto } = deps;
  const envio = { ...resto, reloj };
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
