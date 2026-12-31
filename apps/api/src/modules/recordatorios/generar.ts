import {
  avisoQueCorresponde,
  dateAFecha,
  DIAS_ENTRE_AVISOS_MOROSO,
  diferenciaEnDias,
  esRefuerzo,
  fechaADate,
  hoyEnChile,
  refuerzoQueCorresponde,
  type AvisoDelCiclo,
  type AvisoEnviado,
  type AvisoPendiente,
  type FechaISO,
  type TipoAviso,
  type TipoRefuerzo,
} from '@corexa/shared';
import { enContexto, type ClienteBD, type ClienteTx, type ContextoBD } from '../../lib/db/index.js';
import {
  celularDeWhatsapp,
  refuerzosDisponibles,
  type EnvioWhatsapp,
} from '../whatsapp/canal-gimnasio.js';

/**
 * Reserva de los avisos de cobranza (CLAUDE.md §12). Cada aviso es una fila con una clave
 * de idempotencia única: insertarla es reservarlo, y si la clave ya existe no se crea otro,
 * cualquiera sea el estado de la anterior. Por eso un preventivo o un vencido omitido o
 * fallido no se vuelve a crear en ese ciclo.
 *
 * Sin preventivo para quien tiene una suscripción de cobro automático `activa` (pendiente,
 * pausada o cancelada: sí): el vencido y el moroso salen siempre.
 *
 * Moroso se repite: cada fila lleva el número siguiente, a lo menos 7 días después de la
 * anterior (haya salido o no), hasta tener 3 enviados. Cuenta entre esos 3 todo aviso que
 * pudo haber llegado (`incierto`: sin respuesta del proveedor, 5xx o envío abandonado); los
 * rechazos seguros y los omitidos no.
 *
 * La separación entre avisos de deuda mira además lo que le llegó al socio por otro
 * vencimiento (`avisosRecientes`): no parte de cero cuando el vencimiento cambia.
 *
 * Los avisos del plan van por correo. Además, con WhatsApp encendido, se reserva a lo más un
 * refuerzo ese día, solo si no toca ningún correo ni queda uno en curso.
 */

/** La tarea no tiene usuario: este identificador solo cumple el formato del contexto. */
export const USUARIO_SISTEMA = '00000000-0000-0000-0000-000000000000';

export function contextoDeSistema(gimnasioId: string): ContextoBD {
  return { usuarioId: USUARIO_SISTEMA, gimnasioId };
}

export function claveCobranza(
  membresiaId: string,
  aviso: { tipo: AvisoPendiente['tipo'] | TipoRefuerzo; numero: number },
  cicloVencimiento: FechaISO,
): string {
  return `${membresiaId}:${aviso.tipo}:${cicloVencimiento}:${aviso.numero}`;
}

/**
 * Resend recuerda la clave de idempotencia unas 24 horas: pasado ese plazo, repetir un envío
 * de resultado dudoso podría duplicarlo. Se cuenta desde que se creó el aviso, que nunca es
 * posterior al primer intento.
 */
const PLAZO_REINTENTO_MS = 23 * 60 * 60_000;

/** Los avisos creados antes de este instante ya no se reintentan. */
export function limiteDeReintento(ahora: Date): Date {
  return new Date(ahora.getTime() - PLAZO_REINTENTO_MS);
}

export interface FilaDelCiclo {
  tipo: TipoAviso;
  estado: EstadoFila;
  incierto: boolean;
  fechaObjetivo: Date;
  enviadoEn: Date | null;
  actualizadoEn: Date;
}

interface FilaReservada extends FilaDelCiclo {
  numero: number;
  reintentable: boolean;
  creadoEn: Date;
}

type EstadoFila = 'pendiente' | 'enviando' | 'enviado' | 'fallido' | 'omitido';

/** ¿Pudo llegarle al socio? Cada fila cuenta una sola vez. */
function llego(fila: FilaDelCiclo): boolean {
  return fila.estado === 'enviado' || fila.estado === 'enviando' || fila.incierto;
}

/**
 * Día en que salió (o debía salir) el aviso. Uno en camino o en duda puede haber salido días
 * después de lo previsto: vale el día del último intento.
 */
function diaDe(fila: FilaDelCiclo): FechaISO {
  if (fila.enviadoEn) return hoyEnChile(fila.enviadoEn);
  const intentado = fila.estado === 'enviando' || fila.incierto;
  return intentado ? hoyEnChile(fila.actualizadoEn) : dateAFecha(fila.fechaObjetivo);
}

export function aAvisoDelCiclo(fila: FilaDelCiclo): AvisoDelCiclo {
  return { tipo: fila.tipo, fecha: diaDe(fila), llego: llego(fila) };
}

/** Más que los 7 días que mira el límite de cobranza. */
const DIAS_RECIENTES = 8;

export interface AvisoReciente extends AvisoDelCiclo {
  id: string;
  socioId: string;
  membresiaId: string;
  cicloVencimiento: FechaISO;
}

/**
 * Lo que le llegó o pudo llegarle hace poco a los socios del gimnasio (o a uno), por
 * cualquiera de sus membresías y vencimientos. RLS limita al gimnasio.
 */
export async function avisosRecientes(
  tx: ClienteTx,
  ahora: Date,
  socioId?: string,
): Promise<AvisoReciente[]> {
  const desde = { gte: new Date(ahora.getTime() - DIAS_RECIENTES * 24 * 60 * 60_000) };
  const filas = await tx.recordatorio.findMany({
    where: {
      ...(socioId === undefined ? {} : { membresia: { socioId } }),
      OR: [
        { enviadoEn: desde },
        { enviadoEn: null, estado: 'enviando', actualizadoEn: desde },
        { enviadoEn: null, incierto: true, actualizadoEn: desde },
      ],
    },
    include: { membresia: { select: { socioId: true } } },
  });
  return filas
    .map((fila) => ({
      ...aAvisoDelCiclo(fila),
      id: fila.id,
      socioId: fila.membresia.socioId,
      membresiaId: fila.membresiaId,
      cicloVencimiento: dateAFecha(fila.cicloVencimiento),
    }))
    .filter((aviso) => aviso.llego);
}

/** ¿El aviso es de otra membresía o de otro vencimiento? */
export function esDeOtroCiclo(
  aviso: AvisoReciente,
  ciclo: { membresiaId: string; vencimiento: FechaISO },
): boolean {
  return aviso.membresiaId !== ciclo.membresiaId || aviso.cicloVencimiento !== ciclo.vencimiento;
}

function sigueEnCurso(fila: FilaReservada, ahora: Date): boolean {
  if (fila.estado === 'pendiente' || fila.estado === 'enviando') return true;
  return fila.estado === 'fallido' && fila.reintentable && fila.creadoEn > limiteDeReintento(ahora);
}

/**
 * Número del próximo aviso moroso del ciclo, o null si hay que esperar: hay uno en curso o
 * el último es de hace menos de 7 días. El máximo de 3 lo aplica `avisoQueCorresponde`.
 */
function numeroDeMoroso(
  morosos: readonly FilaReservada[],
  hoy: FechaISO,
  ahora: Date,
): number | null {
  const esperar = morosos.some(
    (fila) =>
      sigueEnCurso(fila, ahora) || diferenciaEnDias(hoy, diaDe(fila)) < DIAS_ENTRE_AVISOS_MOROSO,
  );
  return esperar ? null : Math.max(0, ...morosos.map((fila) => fila.numero)) + 1;
}

/** De estos solo cuentan los que pudieron llegar; el preventivo y el vencido no se repiten. */
const SOLO_SI_LLEGO: ReadonlySet<TipoAviso> = new Set(['moroso', 'refuerzo_pendiente']);

interface Ciclo {
  filas: readonly FilaReservada[];
  /** Lo que le llegó al socio por otro vencimiento. */
  deOtrosCiclos: readonly AvisoEnviado[];
  vencimiento: FechaISO;
  diasAviso: number;
  diasGracia: number;
  ahora: Date;
}

/** El correo que hay que reservar hoy para una membresía, según las filas de su ciclo. */
function avisoNuevo(p: Ciclo): AvisoPendiente | null {
  const { filas, ahora, ...datos } = p;
  const hoy = hoyEnChile(ahora);
  const enviados = filas
    .filter((fila) => !SOLO_SI_LLEGO.has(fila.tipo) || llego(fila))
    .map(aAvisoDelCiclo);
  const aviso = avisoQueCorresponde({ ...datos, hoy, enviados });
  if (aviso?.tipo !== 'moroso') return aviso;

  const morosos = filas.filter((fila) => fila.tipo === 'moroso');
  const numero = numeroDeMoroso(morosos, hoy, ahora);
  return numero === null ? null : { tipo: 'moroso', numero };
}

/** El WhatsApp que hay que reservar hoy, cuando no toca ningún correo. */
function refuerzoNuevo(p: Ciclo): TipoRefuerzo | null {
  const { filas, ahora, ...datos } = p;
  const correoEnCurso = filas.some((fila) => !esRefuerzo(fila.tipo) && sigueEnCurso(fila, ahora));
  if (correoEnCurso) return null;
  const avisos = filas.map(aAvisoDelCiclo);
  return refuerzoQueCorresponde({ ...datos, hoy: hoyEnChile(ahora), avisos });
}

interface Destino {
  /** Tiene el cobro automático activo. */
  cobroAutomatico: boolean;
  /** Los refuerzos que se le pueden mandar. */
  refuerzos: ReadonlySet<TipoRefuerzo>;
}

/** A lo más un aviso por membresía y corrida: primero el correo. */
function reservaDeHoy(ciclo: Ciclo, { cobroAutomatico, refuerzos }: Destino) {
  const correo = avisoNuevo(ciclo);
  // Con el cobro automático activo, Mercado Pago cobra solo: no se le avisa que vence. El
  // vencido y el moroso salen igual: significan que el cargo falló.
  if (correo !== null) return correo.tipo === 'preventivo' && cobroAutomatico ? null : correo;
  const tipo = refuerzoNuevo(ciclo);
  if (tipo === null || !refuerzos.has(tipo)) return null;
  if (tipo === 'refuerzo_vence_hoy' && cobroAutomatico) return null;
  return { tipo, numero: 1 };
}

const PREFIJO_PAGO = 'pago:';

/** Un solo aviso `pago_recibido` por pago. De la clave sale también qué pago informar. */
export function clavePagoRecibido(pagoId: string): string {
  return `${PREFIJO_PAGO}${pagoId}`;
}

export function pagoDeLaClave(clave: string): string | null {
  return clave.startsWith(PREFIJO_PAGO) ? clave.slice(PREFIJO_PAGO.length) : null;
}

function porSocio(avisos: readonly AvisoReciente[]): Map<string, AvisoReciente[]> {
  const grupos = new Map<string, AvisoReciente[]>();
  for (const aviso of avisos) {
    const grupo = grupos.get(aviso.socioId);
    if (grupo) grupo.push(aviso);
    else grupos.set(aviso.socioId, [aviso]);
  }
  return grupos;
}

/**
 * Crea como `pendiente` los avisos que tocan hoy en un gimnasio. Devuelve cuántos son
 * nuevos.
 */
export async function generarAvisos(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
  whatsapp: EnvioWhatsapp | null = null,
): Promise<number> {
  const hoy = hoyEnChile(ahora);
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const { diasAviso, diasGracia } = await tx.gimnasio.findUniqueOrThrow({
      where: { id: gimnasioId },
      select: { diasAviso: true, diasGracia: true },
    });
    const disponibles = await refuerzosDisponibles(tx, whatsapp, gimnasioId);
    const recientes = porSocio(await avisosRecientes(tx, ahora));
    const membresias = await tx.membresia.findMany({
      where: { estado: 'activa', socio: { activo: true } },
      select: {
        id: true,
        socioId: true,
        vencimiento: true,
        socio: { select: { aceptaWhatsapp: true, telefono: true } },
        suscripcionesCobro: { where: { estado: 'activa' }, select: { id: true }, take: 1 },
        recordatorios: {
          select: {
            tipo: true,
            numero: true,
            estado: true,
            incierto: true,
            reintentable: true,
            fechaObjetivo: true,
            cicloVencimiento: true,
            enviadoEn: true,
            creadoEn: true,
            actualizadoEn: true,
          },
        },
      },
    });

    const nuevos = membresias.flatMap((membresia) => {
      const vencimiento = dateAFecha(membresia.vencimiento);
      const filas = membresia.recordatorios.filter(
        (fila) => dateAFecha(fila.cicloVencimiento) === vencimiento,
      );
      const ciclo = { membresiaId: membresia.id, vencimiento };
      const deOtrosCiclos = (recientes.get(membresia.socioId) ?? []).filter((reciente) =>
        esDeOtroCiclo(reciente, ciclo),
      );
      const aviso = reservaDeHoy(
        { filas, deOtrosCiclos, vencimiento, diasAviso, diasGracia, ahora },
        {
          cobroAutomatico: membresia.suscripcionesCobro.length > 0,
          refuerzos: celularDeWhatsapp(membresia.socio) === null ? new Set() : disponibles,
        },
      );
      if (aviso === null) return [];
      return [
        {
          gimnasioId,
          membresiaId: membresia.id,
          tipo: aviso.tipo,
          numero: aviso.numero,
          fechaObjetivo: fechaADate(hoy),
          cicloVencimiento: membresia.vencimiento,
          claveIdempotencia: claveCobranza(membresia.id, aviso, vencimiento),
          creadoEn: ahora,
          actualizadoEn: ahora,
        },
      ];
    });

    if (nuevos.length === 0) return 0;
    // ON CONFLICT DO NOTHING: lo ya reservado (por otra ejecución o antes) no se repite.
    const { count } = await tx.recordatorio.createMany({ data: nuevos, skipDuplicates: true });
    return count;
  });
}
