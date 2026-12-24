import {
  avisoQueCorresponde,
  dateAFecha,
  DIAS_ENTRE_AVISOS_MOROSO,
  diferenciaEnDias,
  fechaADate,
  hoyEnChile,
  type AvisoPendiente,
  type FechaISO,
  type TipoAviso,
} from '@corexa/shared';
import { enContexto, type ClienteBD, type ContextoBD } from '../../lib/db/index.js';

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
 */

/** La tarea no tiene usuario: este identificador solo cumple el formato del contexto. */
export const USUARIO_SISTEMA = '00000000-0000-0000-0000-000000000000';

export function contextoDeSistema(gimnasioId: string): ContextoBD {
  return { usuarioId: USUARIO_SISTEMA, gimnasioId };
}

export function claveCobranza(
  membresiaId: string,
  aviso: AvisoPendiente,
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

interface FilaDelCiclo {
  tipo: TipoAviso;
  numero: number;
  estado: EstadoFila;
  incierto: boolean;
  reintentable: boolean;
  fechaObjetivo: Date;
  enviadoEn: Date | null;
  creadoEn: Date;
}

type EstadoFila = 'pendiente' | 'enviando' | 'enviado' | 'fallido' | 'omitido';

/** Día en que salió (o debía salir) el aviso. */
function diaDe(fila: FilaDelCiclo): FechaISO {
  return fila.enviadoEn ? hoyEnChile(fila.enviadoEn) : dateAFecha(fila.fechaObjetivo);
}

/** ¿Pudo llegarle al socio? Cada fila cuenta una sola vez. */
function cuentaComoEnviado(fila: FilaDelCiclo): boolean {
  return fila.estado === 'enviado' || fila.incierto;
}

function sigueEnCurso(fila: FilaDelCiclo, ahora: Date): boolean {
  if (fila.estado === 'pendiente' || fila.estado === 'enviando') return true;
  return fila.estado === 'fallido' && fila.reintentable && fila.creadoEn > limiteDeReintento(ahora);
}

/**
 * Número del próximo aviso moroso del ciclo, o null si hay que esperar: hay uno en curso o
 * el último es de hace menos de 7 días. El máximo de 3 lo aplica `avisoQueCorresponde`.
 */
function numeroDeMoroso(
  morosos: readonly FilaDelCiclo[],
  hoy: FechaISO,
  ahora: Date,
): number | null {
  const esperar = morosos.some(
    (fila) =>
      sigueEnCurso(fila, ahora) || diferenciaEnDias(hoy, diaDe(fila)) < DIAS_ENTRE_AVISOS_MOROSO,
  );
  return esperar ? null : Math.max(0, ...morosos.map((fila) => fila.numero)) + 1;
}

/** El aviso que hay que reservar hoy para una membresía, según las filas de su ciclo. */
function avisoNuevo(p: {
  filas: readonly FilaDelCiclo[];
  vencimiento: FechaISO;
  diasAviso: number;
  diasGracia: number;
  ahora: Date;
}): AvisoPendiente | null {
  const { filas, ahora, ...datos } = p;
  const hoy = hoyEnChile(ahora);
  const enviados = filas
    // Moroso: para el máximo solo cuentan los que pudieron llegar. Los demás, todos.
    .filter((fila) => fila.tipo !== 'moroso' || cuentaComoEnviado(fila))
    .map((fila) => ({ tipo: fila.tipo, fecha: diaDe(fila) }));
  const aviso = avisoQueCorresponde({ ...datos, hoy, enviados });
  if (aviso?.tipo !== 'moroso') return aviso;

  const morosos = filas.filter((fila) => fila.tipo === 'moroso');
  const numero = numeroDeMoroso(morosos, hoy, ahora);
  return numero === null ? null : { tipo: 'moroso', numero };
}

const PREFIJO_PAGO = 'pago:';

/** Un solo aviso `pago_recibido` por pago. De la clave sale también qué pago informar. */
export function clavePagoRecibido(pagoId: string): string {
  return `${PREFIJO_PAGO}${pagoId}`;
}

export function pagoDeLaClave(clave: string): string | null {
  return clave.startsWith(PREFIJO_PAGO) ? clave.slice(PREFIJO_PAGO.length) : null;
}

/**
 * Crea como `pendiente` los avisos que tocan hoy en un gimnasio. Devuelve cuántos son
 * nuevos.
 */
export async function generarAvisos(
  prisma: ClienteBD,
  gimnasioId: string,
  ahora: Date,
): Promise<number> {
  const hoy = hoyEnChile(ahora);
  return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
    const { diasAviso, diasGracia } = await tx.gimnasio.findUniqueOrThrow({
      where: { id: gimnasioId },
      select: { diasAviso: true, diasGracia: true },
    });
    const membresias = await tx.membresia.findMany({
      where: { estado: 'activa', socio: { activo: true } },
      select: {
        id: true,
        vencimiento: true,
        // Con el cobro automático activo, Mercado Pago cobra solo: no se le avisa que vence.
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
          },
        },
      },
    });

    const nuevos = membresias.flatMap((membresia) => {
      const vencimiento = dateAFecha(membresia.vencimiento);
      const filas = membresia.recordatorios.filter(
        (fila) => dateAFecha(fila.cicloVencimiento) === vencimiento,
      );
      const aviso = avisoNuevo({ filas, vencimiento, diasAviso, diasGracia, ahora });
      if (aviso === null) return [];
      // El vencido y el moroso salen igual: significan que el cargo falló.
      if (aviso.tipo === 'preventivo' && membresia.suscripcionesCobro.length > 0) return [];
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
