import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  rigeDesdeSubida,
  type FechaISO,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { enSerie } from '../../lib/serie.js';
import { bajaDeCorreo } from '../avisos-correo/enlace.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { gimnasioPuedeCobrarAutomatico } from '../cobro-en-linea/cuenta.js';
import { urlPagoParaAviso } from '../cobro-en-linea/enlace-de-aviso.js';
import type { CorreoSimple } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { activadasAlgunaVez, SIN_AVISO_DE_SUBIDA } from './cancelacion.js';
import { correoReinscripcion, correoSubidaDeMonto } from './correos.js';

/**
 * Los avisos del cobro automático al socio:
 *
 * - la subida de monto, que va a `correo_pagador` (lo que dio al inscribirse, solo para avisarle
 *   cambios de monto; inscribirse es su consentimiento para ese aviso): nunca se cobra más sin que el correo haya salido. Los 7 días de aviso se
 *   cuentan desde el día en que el correo sale, así que `rige_desde` se recalcula en la misma
 *   escritura que lo reserva, y `aviso_subida_en` (que el cambio de monto promueve solo si no es
 *   nulo) se anota al enviarlo;
 * - la reinscripción: cuando una suscripción que llegó a estar activa se canceló porque cambió la
 *   fecha del plan (o al congelarlo y reactivarlo), una sola vez por suscripción cancelada. Va al
 *   correo del propio socio y solo si aceptó recibir correos (consentimiento registrado): el correo
 *   del pagador no se usa para esto. Sin consentimiento o sin correo no se envía nada, y el
 *   gimnasio ve la cancelación en la ficha.
 *
 * Cada correo se reserva antes de enviarlo con una escritura protegida (quien no la gana no
 * envía), sale con una clave de idempotencia para el proveedor y se anota como enviado después. Un
 * intento que falla deja la reserva: la tarea lo reintenta pasado `MINUTOS_RESERVA`. Nunca bloquean
 * el cambio que los causó, y no se registra nada personal.
 */

export interface DependenciasAvisos {
  prisma: ClienteBD;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
  ahora: Date;
  /**
   * La hora real tras llamar al proveedor de correo; por defecto, `ahora` más lo que lleva el lote (o el envío, si es uno solo). Sirve
   * para no anotar un envío que cruzó la medianoche (ver `enviarAvisoSubida`).
   */
  reloj?: () => Date;
  /** Para anotar el tipo de una falla (nunca su contenido). */
  alFallar?: (error: unknown) => void;
}

/** Una reserva más vieja que esto se da por perdida: el intento falló o el proceso murió. */
export const MINUTOS_RESERVA = 30;
const MS_POR_MINUTO = 60_000;
/** Lo más que revisa la tarea de una vez por gimnasio (una ruta revisa todo lo que tocó). */
const MAXIMO_REVISADOS_POR_VUELTA = 300;
/** Una cancelación que nunca se intentó avisar se recupera en la tarea hasta este plazo. */
const DIAS_RECUPERABLE = 7;
const MS_POR_DIA = 86_400_000;

export type ResultadoAviso = 'enviado' | 'cancelado' | 'omitido' | 'fallido';

/** Los motivos de cancelación que piden volver a inscribirse (ver `debeReinscribir`). */
const MOTIVOS_REINSCRIPCION = ['congelar', 'reinscribir'];

const limiteDeReserva = (ahora: Date): Date =>
  new Date(ahora.getTime() - MINUTOS_RESERVA * MS_POR_MINUTO);

async function auditar(
  tx: ClienteTx,
  gimnasioId: string,
  suscripcionId: string,
  datos: Record<string, string>,
): Promise<void> {
  await registrarAuditoria(tx, {
    gimnasioId,
    usuarioId: null,
    accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_AVISO,
    entidad: 'suscripcion_cobro',
    entidadId: suscripcionId,
    datos,
  });
}

interface Reserva {
  correo: CorreoSimple;
  /** Para anotar el envío: lo que se reservó tiene que seguir igual. */
  rigeDesde: FechaISO | null;
  montoNuevo: number | null;
}

type Reservado = { resultado: ResultadoAviso } | { reserva: Reserva };

/** El correo del pagador, o `null` si no hay (eliminaron sus datos) o este ambiente no lo permite. */
function destinoDe(deps: DependenciasAvisos, correoPagador: string): string | null {
  const destino = correoPagador.trim();
  return destino === '' || !deps.canales.correoPermitido(destino) ? null : destino;
}

/** Reserva el correo de la subida de la suscripción, o dice por qué no hay nada que enviar. */
async function reservarSubida(
  deps: DependenciasAvisos,
  tx: ClienteTx,
  gimnasioId: string,
  id: string,
): Promise<Reservado> {
  const s = await tx.suscripcionCobro.findFirst({
    where: {
      id,
      estado: { not: 'cancelada' },
      montoNuevo: { not: null },
      avisoSubidaEn: null,
      OR: [
        { avisoSubidaReservadoEn: null },
        { avisoSubidaReservadoEn: { lt: limiteDeReserva(deps.ahora) } },
      ],
    },
    include: {
      membresia: {
        select: { vencimiento: true, diaPago: true, socio: { select: { id: true, nombre: true } } },
      },
    },
  });
  if (s === null || s.montoNuevo === null) return { resultado: 'omitido' };

  if (s.correoPagador.trim() === '') {
    // Sin a quién avisarle no se le puede subir: el monto de siempre sigue rigiendo.
    const { count } = await tx.suscripcionCobro.updateMany({
      where: { id, montoNuevo: s.montoNuevo, avisoSubidaEn: null },
      data: { montoNuevo: null, rigeDesde: null, ...SIN_AVISO_DE_SUBIDA },
    });
    if (count === 1) await auditar(tx, gimnasioId, id, { tipo: 'subida', resultado: 'cancelada' });
    return { resultado: 'cancelado' };
  }
  const destino = destinoDe(deps, s.correoPagador);
  if (destino === null) return { resultado: 'omitido' };
  const enlace = await urlPagoParaAviso(tx, deps, { gimnasioId, socioId: s.membresia.socio.id });
  if (enlace === undefined) return { resultado: 'omitido' };

  const proximoCargo = dateAFecha(s.proximoCargo ?? s.membresia.vencimiento);
  const rigeDesde = rigeDesdeSubida({
    aviso: hoyEnChile(deps.ahora),
    proximoCargo,
    periodoMeses: s.periodoMeses,
    diaPago: s.membresia.diaPago ?? diaDe(proximoCargo),
  });
  const { count } = await tx.suscripcionCobro.updateMany({
    where: {
      id,
      estado: { not: 'cancelada' },
      montoNuevo: s.montoNuevo,
      avisoSubidaEn: null,
      avisoSubidaReservadoEn: s.avisoSubidaReservadoEn,
    },
    data: { rigeDesde: fechaADate(rigeDesde), avisoSubidaReservadoEn: deps.ahora },
  });
  if (count !== 1) return { resultado: 'omitido' };
  const gimnasio = await tx.gimnasio.findUniqueOrThrow({
    where: { id: gimnasioId },
    select: { nombre: true },
  });
  return {
    reserva: {
      rigeDesde,
      montoNuevo: s.montoNuevo,
      correo: correoSubidaDeMonto({
        destino,
        nombre: s.membresia.socio.nombre,
        gimnasio: gimnasio.nombre,
        enlace,
        monto: s.monto,
        montoNuevo: s.montoNuevo,
        rigeDesde,
        // Una subida con otro monto o desde otra fecha es otro aviso.
        claveIdempotencia: `cobro-automatico-subida:${id}:${s.montoNuevo}:${rigeDesde}`,
      }),
    },
  };
}

/**
 * Envía el correo de la subida anotada en la suscripción (a lo más uno por monto y fecha). Si el
 * correo sale, el monto nuevo queda autorizado a regir desde la fecha recalculada. `cancelado`:
 * no había a quién avisarle y la subida se deshizo.
 */
export async function enviarAvisoSubida(
  deps: DependenciasAvisos,
  gimnasioId: string,
  id: string,
): Promise<ResultadoAviso> {
  const contexto = contextoDeSistema(gimnasioId);
  const reservado = await enContexto(deps.prisma, contexto, (tx) =>
    reservarSubida(deps, tx, gimnasioId, id),
  );
  if ('resultado' in reservado) return reservado.resultado;
  const { correo, rigeDesde, montoNuevo } = reservado.reserva;

  const inicio = Date.now();
  const envio = await deps.canales.correo.enviarCorreo(correo);
  if (!envio.ok) return 'fallido';
  // Los 7 días se contaron desde el día de la reserva: si el envío cruzó la medianoche, no se anota
  // (la reserva vence y el reintento vuelve a calcular la fecha desde el día en que sale).
  const despues = deps.reloj?.() ?? new Date(deps.ahora.getTime() + (Date.now() - inicio));
  if (hoyEnChile(despues) !== hoyEnChile(deps.ahora)) return 'fallido';
  await enContexto(deps.prisma, contexto, async (tx) => {
    // Si el monto o la fecha cambiaron mientras tanto, ese cambio tiene su propio aviso.
    const { count } = await tx.suscripcionCobro.updateMany({
      where: {
        id,
        montoNuevo,
        rigeDesde: rigeDesde === null ? null : fechaADate(rigeDesde),
        avisoSubidaEn: null,
      },
      data: { avisoSubidaEn: deps.ahora },
    });
    if (count === 1) {
      await auditar(tx, gimnasioId, id, {
        tipo: 'subida',
        resultado: 'enviado',
        rigeDesde: rigeDesde ?? '',
      });
    }
  });
  return 'enviado';
}

/** Reserva la invitación a volver a inscribirse, o dice por qué no corresponde enviarla. */
async function reservarReinscripcion(
  deps: DependenciasAvisos,
  tx: ClienteTx,
  gimnasioId: string,
  id: string,
): Promise<Reservado> {
  const s = await tx.suscripcionCobro.findFirst({
    where: {
      id,
      estado: 'cancelada',
      motivoCancelacion: { in: MOTIVOS_REINSCRIPCION },
      avisoReinscripcionEn: null,
      OR: [
        { avisoReinscripcionReservadoEn: null },
        { avisoReinscripcionReservadoEn: { lt: limiteDeReserva(deps.ahora) } },
      ],
    },
    include: {
      membresia: {
        select: {
          id: true,
          estado: true,
          socio: {
            select: {
              id: true,
              nombre: true,
              email: true,
              aceptaCorreo: true,
              codigoAvisos: true,
              activo: true,
              eliminadoEn: true,
            },
          },
        },
      },
    },
  });
  if (s === null) return { resultado: 'omitido' };
  const { membresia } = s;
  // Congelado todavía: el aviso es al reactivar. Y solo a quien sigue siendo socio.
  if (
    membresia.estado !== 'activa' ||
    !membresia.socio.activo ||
    membresia.socio.eliminadoEn !== null
  )
    return { resultado: 'omitido' };
  // Al correo del propio socio y solo con su consentimiento (Ley 21.719): nunca al del pagador.
  const destino = membresia.socio.aceptaCorreo
    ? destinoDe(deps, membresia.socio.email ?? '')
    : null;
  if (destino === null) return { resultado: 'omitido' };
  // Una inscripción que nunca llegó a activarse no tuvo cobro automático que reanudar.
  if (!(await activadasAlgunaVez(tx, [id])).has(id)) return { resultado: 'omitido' };

  // Solo la última cancelada, y solo si no se inscribió de nuevo: ese es el único caso en que
  // `debeReinscribir` sigue siendo cierto.
  const vigentes = await tx.suscripcionCobro.count({
    where: { membresiaId: membresia.id, estado: { not: 'cancelada' } },
  });
  const ultima = await tx.suscripcionCobro.findFirst({
    where: { membresiaId: membresia.id, estado: 'cancelada' },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
  if (vigentes > 0 || ultima?.id !== id) return { resultado: 'omitido' };
  // El gimnasio ya no lo ofrece: no se invita a algo que la página no deja hacer.
  if (!(await gimnasioPuedeCobrarAutomatico(tx, gimnasioId))) return { resultado: 'omitido' };
  const enlace = await urlPagoParaAviso(tx, deps, { gimnasioId, socioId: membresia.socio.id });
  if (enlace === undefined) return { resultado: 'omitido' };

  const { count } = await tx.suscripcionCobro.updateMany({
    where: {
      id,
      estado: 'cancelada',
      avisoReinscripcionEn: null,
      avisoReinscripcionReservadoEn: s.avisoReinscripcionReservadoEn,
    },
    data: { avisoReinscripcionReservadoEn: deps.ahora },
  });
  if (count !== 1) return { resultado: 'omitido' };
  const gimnasio = await tx.gimnasio.findUniqueOrThrow({
    where: { id: gimnasioId },
    select: { nombre: true },
  });
  return {
    reserva: {
      rigeDesde: null,
      montoNuevo: null,
      correo: correoReinscripcion({
        destino,
        nombre: membresia.socio.nombre,
        gimnasio: gimnasio.nombre,
        enlace,
        porCongelar: s.motivoCancelacion === 'congelar',
        baja: bajaDeCorreo(deps.config, {
          gimnasio: gimnasio.nombre,
          codigoAvisos: membresia.socio.codigoAvisos,
        }),
        claveIdempotencia: `cobro-automatico-reinscribir:${id}`,
      }),
    },
  };
}

/**
 * Invita a volver a inscribirse al socio cuya suscripción se canceló por un cambio de fechas. Una
 * sola vez por suscripción cancelada: reactivar o volver a pedirlo no lo repite.
 */
export async function enviarAvisoReinscripcion(
  deps: DependenciasAvisos,
  gimnasioId: string,
  id: string,
): Promise<ResultadoAviso> {
  const contexto = contextoDeSistema(gimnasioId);
  const reservado = await enContexto(deps.prisma, contexto, (tx) =>
    reservarReinscripcion(deps, tx, gimnasioId, id),
  );
  if ('resultado' in reservado) return reservado.resultado;

  const envio = await deps.canales.correo.enviarCorreo(reservado.reserva.correo);
  if (!envio.ok) return 'fallido';
  await enContexto(deps.prisma, contexto, async (tx) => {
    const { count } = await tx.suscripcionCobro.updateMany({
      where: { id, avisoReinscripcionEn: null },
      data: { avisoReinscripcionEn: deps.ahora },
    });
    if (count === 1)
      await auditar(tx, gimnasioId, id, { tipo: 'reinscripcion', resultado: 'enviado' });
  });
  return 'enviado';
}

/**
 * Los avisos que corresponden a unas suscripciones (las que acaba de tocar una ruta: `ids`, todas,
 * sin tope: enviar un correo no llama a Mercado Pago) o, sin `ids`, los que la tarea tiene que
 * reintentar:
 * - subidas sin correo enviado (con o sin reserva: de ellas depende que el monto nuevo rija);
 * - invitaciones a reinscribirse que se intentaron y no salieron, y las que nunca se intentaron
 *   (el proceso murió entre confirmar y enviar, o la ruta tocó más de las que alcanzó) si la
 *   suscripción se canceló hace menos de `DIAS_RECUPERABLE` días. Solo entran las que tienen a
 *   quién escribirle: así las que no tienen consentimiento no ocupan el cupo de la vuelta.
 * Una falla de una no detiene a las demás: se anota con `alFallar`. Devuelve cuántos correos salieron.
 */
export async function enviarAvisos(
  deps: DependenciasAvisos,
  gimnasioId: string,
  ids?: readonly string[],
): Promise<number> {
  const inicio = Date.now();
  const limite = limiteDeReserva(deps.ahora);
  const recuperables = new Date(deps.ahora.getTime() - DIAS_RECUPERABLE * MS_POR_DIA);
  const reintento = ids === undefined;
  const filas = await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.suscripcionCobro.findMany({
      where: {
        ...(reintento ? {} : { id: { in: [...ids] } }),
        OR: [
          {
            estado: { not: 'cancelada' },
            montoNuevo: { not: null },
            avisoSubidaEn: null,
            OR: [{ avisoSubidaReservadoEn: null }, { avisoSubidaReservadoEn: { lt: limite } }],
          },
          {
            estado: 'cancelada',
            motivoCancelacion: { in: MOTIVOS_REINSCRIPCION },
            avisoReinscripcionEn: null,
            membresia: {
              estado: 'activa',
              socio: { activo: true, aceptaCorreo: true, eliminadoEn: null },
            },
            OR: [
              { avisoReinscripcionReservadoEn: { lt: limite } },
              reintento
                ? { avisoReinscripcionReservadoEn: null, canceladaEn: { gte: recuperables } }
                : { avisoReinscripcionReservadoEn: null },
            ],
          },
        ],
      },
      select: { id: true, estado: true },
      orderBy: { id: 'asc' },
      ...(reintento ? { take: MAXIMO_REVISADOS_POR_VUELTA } : {}),
    }),
  );
  // Lo que tardan los envíos anteriores cuenta para el siguiente: el reloj se mide desde que
  // empieza el lote y no desde cada correo.
  const delLote: DependenciasAvisos = {
    ...deps,
    reloj: deps.reloj ?? (() => new Date(deps.ahora.getTime() + (Date.now() - inicio))),
  };
  let enviados = 0;
  await enSerie(filas, async ({ id, estado }) => {
    try {
      const enviar = estado === 'cancelada' ? enviarAvisoReinscripcion : enviarAvisoSubida;
      if ((await enviar(delLote, gimnasioId, id)) === 'enviado') enviados += 1;
    } catch (error) {
      deps.alFallar?.(error);
    }
    return true;
  });
  return enviados;
}
