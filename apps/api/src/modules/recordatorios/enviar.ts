import {
  avisoQueCorresponde,
  dateAFecha,
  enVentanaDeEnvio,
  esCelular,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  mensajePara,
  mensajeWhatsapp,
  type NombrePlantilla,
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
  type CanalGimnasio,
  type EnvioWhatsapp,
  type EstadoCanal,
} from '../whatsapp/canal-gimnasio.js';
import { anotarProblema } from '../whatsapp/problema.js';
import { contextoDeSistema, limiteDeReintento, pagoDeLaClave } from './generar.js';
import { PLANTILLA_DE } from './plantillas.js';
import { enSerie } from '../../lib/serie.js';

/**
 * Envío de una fila de `recordatorios`: reservar (tomarla), enviar y registrar. Lo usan la
 * tarea programada y el aviso de pago recibido. Reglas contra duplicados:
 * - Nunca se llama al proveedor sin haber tomado la fila con un UPDATE atómico.
 * - La llamada va fuera de la transacción; si el proceso muere ahí, la fila queda
 *   `enviando`, pasa a "resultado incierto" y no se reintenta.
 * - Antes de pasar al canal de respaldo se vuelve a revisar (pudo haber un pago).
 * - No decide la ventana horaria: eso le corresponde a quien llama. Solo la mira antes del
 *   respaldo, porque el primer canal puede haber tardado.
 * - WhatsApp sale del número del gimnasio. Si está encendido pero no puede enviar ahora, quien no
 *   tiene correo espera sin gastar el intento.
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
 * `sin_cambios`: la fila no estaba para enviar (otro la tomó, ya terminó o aún no toca) o quedó
 * para mañana porque el respaldo caía fuera de la ventana.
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
  | { canal: 'correo'; destino: string }
  | { canal: 'whatsapp'; destino: string; mensaje: string; cuenta: CanalGimnasio };

interface Tomada {
  id: string;
  gimnasioId: string;
  clave: string;
  plantilla: NombrePlantilla;
  variables: string[];
  gimnasio: string;
  /** Solo para el correo. No se guarda ni se anota: quien lo tenga puede abrir el cobro. */
  urlPago: string | undefined;
  /** El mismo enlace, para el botón de WhatsApp. */
  codigoPago: string | undefined;
  /** Lleva el código del socio: no se guarda ni se anota. */
  baja: BajaCorreo;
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

type Socio = Fila['membresia']['socio'];

/** El celular al que se le puede escribir por WhatsApp; null si no lo aceptó o no tiene. */
function celularDeWhatsapp({ aceptaWhatsapp, telefono }: Socio): string | null {
  return aceptaWhatsapp && telefono !== null && esCelular(telefono) ? telefono : null;
}

/** El correo al que se le puede escribir; null si no lo aceptó o CORREO_SOLO_A no lo permite. */
function correoDe(socio: Socio, canales: Canales): string | null {
  const correo = socio.aceptaCorreo ? socio.email : null;
  return correo !== null && canales.correoPermitido(correo) ? correo : null;
}

/**
 * Canales que se pueden usar, solo con consentimiento: WhatsApp (celular, número del gimnasio y
 * mensaje aprobado) y después correo. `espera`: solo queda WhatsApp y ahora no puede.
 */
function elegirDestinos(
  socio: Socio,
  canales: Canales,
  p: {
    whatsapp: EstadoCanal;
    plantilla: NombrePlantilla;
    conPago: boolean;
    yaPasoACorreo: boolean;
  },
): Destinatario[] | MotivoOmision | 'espera' {
  const { whatsapp, plantilla, conPago, yaPasoACorreo } = p;
  const celular = celularDeWhatsapp(socio);
  const correo = correoDe(socio, canales);

  const destinos: Destinatario[] = [];
  // Si ya se pasó a correo, no se repite WhatsApp: pudo haber llegado.
  const porWhatsapp = yaPasoACorreo ? null : celular;
  if (porWhatsapp !== null && typeof whatsapp === 'object' && whatsapp !== null) {
    const mensaje = mensajePara(plantilla, { conPago, aprobados: whatsapp.aprobados });
    if (mensaje !== null) {
      destinos.push({ canal: 'whatsapp', destino: porWhatsapp, mensaje, cuenta: whatsapp });
    }
  }
  if (correo !== null) destinos.push({ canal: 'correo', destino: correo });

  if (destinos.length > 0) return destinos;
  if (porWhatsapp !== null && whatsapp !== null) return 'espera';
  if (socio.aceptaCorreo && socio.email !== null) return 'fuera de la lista de prueba';
  if (celular !== null && whatsapp === null) return 'WhatsApp no configurado';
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

/**
 * El enlace de pago, solo para un aviso de cobranza que lo vaya a mostrar: por correo, o por
 * WhatsApp con la versión con botón aprobada.
 */
async function enlaceDelAviso(
  tx: ClienteTx,
  envio: Envio,
  fila: Fila,
  whatsapp: EstadoCanal,
): Promise<{ codigo: string; url: string } | undefined> {
  if (!envio.cobro || fila.tipo === 'pago_recibido') return undefined;
  const { gimnasioId, membresia } = fila;
  const { socio } = membresia;
  const conBoton =
    fila.canal !== 'correo' &&
    celularDeWhatsapp(socio) !== null &&
    typeof whatsapp === 'object' &&
    whatsapp !== null &&
    mensajeWhatsapp(
      mensajePara(PLANTILLA_DE[fila.tipo], { conPago: true, aprobados: whatsapp.aprobados }) ?? '',
    )?.conPago === true;
  if (!conBoton && correoDe(socio, envio.canales) === null) return undefined;
  return enlacePagoParaAviso(tx, envio.cobro, { gimnasioId, socioId: socio.id });
}

/** Devuelve a la fila un aviso tomado que espera a WhatsApp: el intento no se cuenta. */
async function dejarEnEspera(
  tx: ClienteTx,
  fila: Fila,
  ahora: Date,
): Promise<ResultadoRecordatorio> {
  await tx.recordatorio.update({
    where: { id: fila.id },
    // Con el canal anotado se lee "en espera de WhatsApp"; no le impide salir después por correo.
    data: {
      estado: 'pendiente',
      canal: 'whatsapp',
      intentos: fila.intentos - 1,
      actualizadoEn: ahora,
    },
  });
  return 'espera_whatsapp';
}

/** En una sola transacción: toma la fila, revalida, elige canal y lo deja anotado. */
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
      const pedido = { whatsapp, socioId: socio.id, recordatorioId: id, ahora };
      const canal =
        celularDeWhatsapp(socio) === null ? null : await canalDelGimnasio(tx, pedido, gimnasioId);
      cuenta.claveIlegible = canal === 'sin_clave';
      const enlace = await enlaceDelAviso(tx, envio, fila, canal);
      const destinos = elegirDestinos(socio, canales, {
        whatsapp: canal,
        plantilla: PLANTILLA_DE[fila.tipo],
        conPago: enlace !== undefined,
        yaPasoACorreo: fila.canal === 'correo',
      });
      if (destinos === 'espera') return dejarEnEspera(tx, fila, ahora);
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
        gimnasio: fila.gimnasio.nombre,
        urlPago: enlace?.url,
        codigoPago: enlace?.codigo,
        baja: bajaDeCorreo(envio.enlaces, {
          gimnasio: fila.gimnasio.nombre,
          codigoAvisos: socio.codigoAvisos,
        }),
        intentos: fila.intentos,
        destinos: [principal, ...respaldos],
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
    // El respaldo es el correo: WhatsApp ya no se vuelve a mirar.
    const destinos = elegirDestinos(fila.membresia.socio, envio.canales, {
      whatsapp: null,
      plantilla: tomada.plantilla,
      conPago: false,
      yaPasoACorreo: true,
    });
    const autorizado =
      typeof destinos !== 'string' &&
      destinos.some((d) => d.canal === respaldo.canal && d.destino === respaldo.destino);
    if (!autorizado) return false;
    await anotar(tx, tomada, ahora, { canal: respaldo.canal });
    return true;
  });
}

function enviarPor(
  envio: Envio,
  tomada: Tomada,
  destinatario: Destinatario,
): Promise<IntentoWhatsapp> {
  const { prisma, canales, whatsapp, reloj, alFallarWhatsapp: alFallar } = envio;
  const { gimnasioId, variables } = tomada;
  if (destinatario.canal === 'correo') {
    return llamar(canales.correo, {
      destino: destinatario.destino,
      plantilla: tomada.plantilla,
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

/** Envía por el canal preferido y, si falla, por el respaldo autorizado. */
async function despachar(
  envio: Envio,
  tomada: Tomada,
): Promise<'enviado' | 'fallido' | 'sin_cupo' | 'espera_whatsapp' | 'sin_cambios'> {
  const [principal, ...respaldos] = tomada.destinos;
  let usado = principal;
  let resultado: IntentoWhatsapp & { paraManana?: boolean } = await enviarPor(
    envio,
    tomada,
    principal,
  );
  // Basta con que un intento haya sido dudoso: el mensaje pudo haber llegado.
  let incierto = !resultado.ok && resultado.incierto === true;
  await enSerie(respaldos, async (respaldo) => {
    if (resultado.ok || resultado.sinRespaldo === true) return false;
    if (!(await pasarARespaldo(envio, tomada, respaldo))) return false;
    // El primer canal pudo tardar: fuera de la ventana no se manda nada más.
    if (!enVentanaDeEnvio(envio.reloj())) {
      resultado = { ...resultado, paraManana: true };
      return false;
    }
    usado = respaldo;
    resultado = await enviarPor(envio, tomada, respaldo);
    incierto ||= !resultado.ok && resultado.incierto === true;
    return true;
  });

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
    const devolver = { estado: 'pendiente', intentos: tomada.intentos - 1, error } as const;
    // Queda como correo: mañana sale por ahí, sin repetir WhatsApp.
    if (resultado.paraManana === true) {
      await enContextoDelGimnasio({ ...devolver, ...duda, canal: 'correo' });
      return 'sin_cambios';
    }
    // Sin cupo y sin dudas de que algo haya salido: sale cuando haya cupo.
    if (resultado.sinCupo === true && !incierto) {
      await enContextoDelGimnasio({ ...devolver, canal: usado.canal });
      return 'sin_cupo';
    }
    if (resultado.espera === true) {
      await enContextoDelGimnasio({ ...devolver, canal: usado.canal });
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
  await enContextoDelGimnasio({ ...data, ...duda, canal: usado.canal });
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
