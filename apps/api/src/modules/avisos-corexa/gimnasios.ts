import {
  avisoDeSuscripcion,
  enVentanaDeEnvio,
  fechaADate,
  fechaOpcional,
  hoyEnChile,
  type FechaISO,
} from '@corexa/shared';
import {
  enContexto,
  gimnasiosParaJob,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { enSerie } from '../../lib/serie.js';
import type { CorreoSimple, ResultadoEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { hayPagoAbierto, mensualidadPorCobrar } from '../pago-corexa/cobros.js';
import { contextoDeCorexa } from '../pago-corexa/contexto.js';
import type { Registrar } from '../recordatorios/ejecutar.js';
import type { Reloj } from '../recordatorios/enviar.js';
import { leerAjustesAvisos } from './ajustes.js';
import { correoDeAviso } from './textos.js';

/**
 * Paso de la tarea diaria: el correo a cada administrador antes de que venza la mensualidad de su
 * gimnasio. Reglas contra duplicados, como en los recordatorios:
 * - Una fila por usuario, tipo y fecha, que se toma con un UPDATE atómico antes de enviar.
 * - La llamada va fuera de la transacción. La clave del proveedor es la fila más el día, así que
 *   un reintento del mismo día no sale dos veces; lo que quedó a medias otro día no se repite.
 */

const MAX_INTENTOS = 3;
const PLAZO_ENVIANDO_MIN = 30;
/** Error de una fila cuyo envío quedó a medias: no se sabe si el mensaje salió. */
const ERROR_ABANDONADO = 'resultado incierto';

export interface DependenciasAvisos {
  prisma: ClienteBD;
  canales: Canales;
  appUrl: string;
  reloj: Reloj;
  registrar?: Registrar;
  /** Espera entre un envío y el siguiente, para respetar el límite del proveedor. */
  pausar?: () => Promise<void>;
}

export interface ResultadoAvisos {
  enviados: number;
  fallidos: number;
  /** Fallas internas (base de datos o programa); no son fallas del proveedor. */
  errores: number;
  sinCupo: boolean;
}

type Paso = DependenciasAvisos & { resultado: ResultadoAvisos };

interface Tomado {
  id: string;
  intentos: number;
  correo: CorreoSimple;
}

/** Lo que quedó a medias o por reintentar otro día ya no se envía: la clave sería otra. */
async function cerrarDeOtrosDias(paso: Paso, gimnasioId: string): Promise<void> {
  const ahora = paso.reloj();
  await enContexto(
    paso.prisma,
    contextoDeCorexa(gimnasioId),
    (tx) => tx.$executeRaw`
      UPDATE avisos_corexa
      SET estado = 'fallido', reintentable = false,
          error = COALESCE(error, ${ERROR_ABANDONADO}),
          actualizado_en = ${ahora.toISOString()}::timestamptz
      WHERE gimnasio_id = ${gimnasioId}::uuid
        AND (estado = 'enviando' OR (estado = 'fallido' AND reintentable))
        AND intentado_el <> ${hoyEnChile(ahora)}::date`,
  );
}

/** Los administradores del gimnasio; el soporte de COREXA no recibe avisos. */
const ADMINISTRADOR = { rol: 'admin', activo: true, soporteDeId: null } as const;

function destinatarios(paso: Paso, gimnasioId: string) {
  return enContexto(paso.prisma, contextoDeCorexa(gimnasioId), (tx) =>
    tx.usuario.findMany({
      where: { gimnasioId, ...ADMINISTRADOR },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  );
}

/** Qué aviso corresponde hoy, con el monto que se le cobraría; nulo si ninguno. */
async function avisoDeHoy(tx: ClienteTx, gimnasioId: string, ahora: Date) {
  const hoy = hoyEnChile(ahora);
  const porCobrar = await mensualidadPorCobrar(tx, { gimnasioId, hoy });
  if (porCobrar === null) return null;
  const { suscripcion, cobro } = porCobrar;
  const aviso = avisoDeSuscripcion({
    vigenteHasta: fechaOpcional(suscripcion.vigenteHasta),
    pruebaHasta: fechaOpcional(suscripcion.pruebaHasta),
    suspendida: suscripcion.suspendidaEn !== null,
    cancelada: suscripcion.canceladaEn !== null,
    hoy,
  });
  if (aviso === null) return null;
  // Con un pago a medio confirmar no se avisa: sale en otra ejecución, si no se aplica.
  if (await hayPagoAbierto(tx, { gimnasioId, ahora })) return null;
  return {
    ...aviso,
    plan: suscripcion.plan.nombre,
    monto: cobro.monto,
    cubreHasta: cobro.vigenteHasta,
  };
}

/**
 * Toma la fila si está para enviar: pendiente, o de hoy con intentos y fallida reintentable o
 * abandonada a medias. Es un solo UPDATE: de dos a la vez, el segundo no la ve.
 */
async function tomar(
  tx: ClienteTx,
  fila: { usuarioId: string; tipo: string; fecha: FechaISO },
  ahora: Date,
) {
  const hoy = hoyEnChile(ahora);
  const limite = new Date(ahora.getTime() - PLAZO_ENVIANDO_MIN * 60_000);
  const [tomada] = await tx.$queryRaw<{ id: string; intentos: number }[]>`
    UPDATE avisos_corexa
    SET estado = 'enviando', intentos = intentos + 1, reintentable = false, error = NULL,
        intentado_el = ${hoy}::date, actualizado_en = ${ahora.toISOString()}::timestamptz
    WHERE usuario_id = ${fila.usuarioId}::uuid
      AND tipo = ${fila.tipo}
      AND fecha = ${fila.fecha}::date
      AND (
        estado = 'pendiente'
        OR (
          intentado_el = ${hoy}::date AND intentos < ${MAX_INTENTOS}::int
          AND (
            (estado = 'fallido' AND reintentable)
            OR (estado = 'enviando' AND actualizado_en < ${limite.toISOString()}::timestamptz)
          )
        )
      )
    RETURNING id::text AS "id", intentos::int AS "intentos"`;
  return tomada ?? null;
}

/** En una sola transacción: revalida, reserva la fila, la toma y arma el correo. */
function preparar(paso: Paso, gimnasioId: string, usuarioId: string): Promise<Tomado | null> {
  const ahora = paso.reloj();
  const hoy = hoyEnChile(ahora);
  return enContexto(paso.prisma, contextoDeCorexa(gimnasioId), async (tx) => {
    const gimnasio = await tx.gimnasio.findUnique({
      where: { id: gimnasioId },
      select: { nombre: true, activo: true },
    });
    const usuario = await tx.usuario.findFirst({
      where: { id: usuarioId, gimnasioId, ...ADMINISTRADOR },
      select: { nombre: true, email: true },
    });
    if (!gimnasio?.activo || !usuario || !paso.canales.correoPermitido(usuario.email)) return null;
    const aviso = await avisoDeHoy(tx, gimnasioId, ahora);
    if (aviso === null) return null;

    const { tipo, fecha } = aviso;
    await tx.avisoCorexa.createMany({
      data: { gimnasioId, usuarioId, tipo, fecha: fechaADate(fecha) },
      skipDuplicates: true,
    });
    const tomada = await tomar(tx, { usuarioId, tipo, fecha }, ahora);
    if (tomada === null) return null;

    const { asunto, texto, html } = correoDeAviso(
      { ...aviso, hoy, nombre: usuario.nombre, gimnasio: gimnasio.nombre },
      paso.appUrl,
    );
    const claveIdempotencia = `aviso-corexa-${tomada.id}-${hoy}`;
    return {
      ...tomada,
      correo: { destino: usuario.email, asunto, texto, html, claveIdempotencia },
    };
  });
}

function anotarError(paso: Paso, gimnasioId: string, error: unknown): void {
  paso.resultado.errores += 1;
  // Solo el tipo: el mensaje podría traer datos del destinatario.
  paso.registrar?.({ evento: 'error_aviso_corexa', gimnasioId, error: tipoDeError(error) });
}

async function llamar(
  paso: Paso,
  gimnasioId: string,
  correo: CorreoSimple,
): Promise<ResultadoEnvio> {
  try {
    return await paso.canales.correo.enviarCorreo(correo);
  } catch (error) {
    // El canal promete no lanzar: es una falla del programa. No se sabe hasta dónde llegó.
    anotarError(paso, gimnasioId, error);
    return { ok: false, error: 'Error inesperado al enviar', reintentable: false, incierto: true };
  }
}

/** Cómo queda la fila según lo que respondió el proveedor. */
function cierreDe(tomado: Tomado, resultado: ResultadoEnvio, ahora: Date) {
  if (resultado.ok) {
    return {
      estado: 'enviado',
      proveedorMensajeId: resultado.proveedorId.slice(0, 200),
      error: null,
      enviadoEn: ahora,
    };
  }
  const error = resultado.error.slice(0, 300);
  // Sin cupo y sin duda de que algo haya salido (ni ahora ni antes): como si no se hubiera
  // intentado, para que salga cuando haya cupo.
  if (resultado.sinCupo === true && resultado.incierto !== true && tomado.intentos === 1) {
    return { estado: 'pendiente', intentos: 0, error };
  }
  return {
    estado: 'fallido',
    reintentable: resultado.reintentable && tomado.intentos < MAX_INTENTOS,
    error,
  };
}

/** Envía y anota. La anotación solo vale mientras la fila siga siendo de este intento. */
async function despachar(paso: Paso, gimnasioId: string, tomado: Tomado): Promise<void> {
  const { resultado, registrar } = paso;
  const respuesta = await llamar(paso, gimnasioId, tomado.correo);
  const sinCupo = !respuesta.ok && respuesta.sinCupo === true;
  // Se marca antes de anotar: aunque la base falle, no se sigue enviando sin cupo.
  if (sinCupo) {
    resultado.sinCupo = true;
    registrar?.({ evento: 'sin_cupo', gimnasioId });
  }

  const ahora = paso.reloj();
  const data = cierreDe(tomado, respuesta, ahora);
  await enContexto(paso.prisma, contextoDeCorexa(gimnasioId), (tx) =>
    tx.avisoCorexa.updateMany({
      where: { id: tomado.id, intentos: tomado.intentos },
      data: { ...data, actualizadoEn: ahora },
    }),
  );
  if (data.estado === 'pendiente') return;
  if (respuesta.ok) resultado.enviados += 1;
  else resultado.fallidos += 1;
  registrar?.({
    evento: 'aviso_corexa',
    gimnasioId,
    avisoId: tomado.id,
    resultado: data.estado,
  });
}

/** Se sigue enviando mientras haya cupo y la hora esté dentro de la ventana. */
const puedeSeguir = (paso: Paso) => !paso.resultado.sinCupo && enVentanaDeEnvio(paso.reloj());

async function avisarGimnasio(paso: Paso, gimnasioId: string): Promise<void> {
  await cerrarDeOtrosDias(paso, gimnasioId);
  await enSerie(await destinatarios(paso, gimnasioId), async ({ id }) => {
    if (!puedeSeguir(paso)) return false;
    try {
      const tomado = await preparar(paso, gimnasioId, id);
      if (tomado === null) return true;
      await despachar(paso, gimnasioId, tomado);
      if (!paso.resultado.sinCupo) await paso.pausar?.();
    } catch (error) {
      // La falla con un administrador no impide avisar al otro.
      anotarError(paso, gimnasioId, error);
    }
    return true;
  });
}

/**
 * Avisa a los gimnasios activos, uno a la vez. No hace nada con los avisos apagados. No lanza por
 * fallas del proveedor ni de un gimnasio.
 */
export async function avisarGimnasios(deps: DependenciasAvisos): Promise<ResultadoAvisos> {
  const resultado = { enviados: 0, fallidos: 0, errores: 0, sinCupo: false };
  const paso: Paso = { ...deps, resultado };
  const { avisosVencimiento } = await leerAjustesAvisos(paso.prisma);
  const gimnasios = avisosVencimiento ? await gimnasiosParaJob(paso.prisma) : [];
  await enSerie(gimnasios, async ({ id }) => {
    if (!puedeSeguir(paso)) return false;
    try {
      await avisarGimnasio(paso, id);
    } catch (error) {
      anotarError(paso, id, error);
    }
    return true;
  });
  return resultado;
}
