import { enVentanaDeEnvio } from '@corexa/shared';
import { gimnasiosParaJob, type ClienteBD, type LiberarBloqueo } from '../../lib/db/index.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import type { Canales } from '../mensajeria/fabrica.js';
import {
  enviarRecordatorio,
  filasPorEnviar,
  marcarInciertos,
  relojDesde,
  vencerReintentos,
  type Reloj,
} from './enviar.js';
import { generarAvisos } from './generar.js';
import { enSerie } from '../../lib/serie.js';

/** Una ejecución de la tarea de recordatorios (CLAUDE.md §12). */

export const NOMBRE_JOB = 'recordatorios';

export interface ResumenJob {
  gimnasios: number;
  /** Avisos nuevos reservados en esta ejecución. */
  generados: number;
  enviados: number;
  fallidos: number;
  omitidos: number;
  /** Filas que quedaron a medias en una ejecución anterior. */
  inciertos: number;
  /** Fallas internas (base de datos o programa); no son fallas del proveedor. */
  errores: number;
}

export interface ResultadoJob {
  estado: 'completada' | 'fallida' | 'fuera_de_ventana' | 'bloqueada';
  resumen: ResumenJob;
}

/** Registro estructurado: solo identificadores y resultados, nunca datos personales. */
export type Registrar = (evento: { evento: string } & Record<string, unknown>) => void;

export interface OpcionesJob {
  prisma: ClienteBD;
  canales: Canales;
  /** Instante en que parte la ejecución. */
  ahora: Date;
  /** Hora real durante la ejecución; por defecto, `ahora` más lo que va pasando. */
  reloj?: Reloj;
  /** Bloqueo contra ejecuciones simultáneas; null si ya lo tiene otra. */
  bloquear: () => Promise<LiberarBloqueo | null>;
  registrar?: Registrar;
  /** Espera entre un envío y el siguiente, para respetar el límite del proveedor. */
  pausar?: () => Promise<void>;
}

type Contexto = OpcionesJob & { reloj: Reloj; cupo: { agotado: boolean } };

async function procesarGimnasio(
  contexto: Contexto,
  gimnasioId: string,
  resumen: ResumenJob,
): Promise<void> {
  const { prisma, canales, reloj, registrar } = contexto;
  const ahora = reloj();
  resumen.inciertos += await marcarInciertos(prisma, gimnasioId, ahora);
  await vencerReintentos(prisma, gimnasioId, ahora);
  resumen.generados += await generarAvisos(prisma, gimnasioId, ahora);

  await enSerie(await filasPorEnviar(prisma, gimnasioId, ahora), async (fila) => {
    // La ventana se mira en cada aviso: lo que no alcance a salir queda pendiente.
    const momento = reloj();
    if (!enVentanaDeEnvio(momento)) return false;
    try {
      const resultado = await enviarRecordatorio({ prisma, canales, ahora: momento, reloj }, fila);
      if (resultado === 'sin_cambios') return true;
      if (resultado === 'sin_cupo') {
        contexto.cupo.agotado = true;
        registrar?.({ evento: 'sin_cupo', gimnasioId });
        return false;
      }
      resumen[`${resultado}s`] += 1;
      registrar?.({ evento: 'recordatorio', gimnasioId, recordatorioId: fila.id, resultado });
      if (resultado !== 'omitido') await contexto.pausar?.();
    } catch (error) {
      // Un aviso con problemas no detiene a los demás.
      resumen.errores += 1;
      registrar?.({
        evento: 'error_recordatorio',
        gimnasioId,
        recordatorioId: fila.id,
        error: tipoDeError(error),
      });
    }
    return true;
  });
}

async function recorrer(contexto: Contexto, resumen: ResumenJob): Promise<void> {
  const gimnasios = await gimnasiosParaJob(contexto.prisma);
  resumen.gimnasios = gimnasios.length;
  await enSerie(gimnasios, async ({ id }) => {
    if (contexto.cupo.agotado) return false;
    if (!enVentanaDeEnvio(contexto.reloj())) {
      contexto.registrar?.({ evento: 'ventana_cerrada' });
      return false;
    }
    try {
      await procesarGimnasio(contexto, id, resumen);
    } catch (error) {
      resumen.errores += 1;
      contexto.registrar?.({
        evento: 'error_gimnasio',
        gimnasioId: id,
        error: tipoDeError(error),
      });
    }
    return true;
  });
}

/**
 * Registra la ejecución, toma el bloqueo, respeta la ventana horaria de Chile y recorre los
 * gimnasios activos. Repetirla no duplica envíos.
 */
export async function ejecutarRecordatorios(opciones: OpcionesJob): Promise<ResultadoJob> {
  const { prisma, ahora, registrar, reloj = relojDesde(ahora) } = opciones;
  const resumen: ResumenJob = {
    gimnasios: 0,
    generados: 0,
    enviados: 0,
    fallidos: 0,
    omitidos: 0,
    inciertos: 0,
    errores: 0,
  };
  const { id } = await prisma.ejecucionJob.create({
    data: { nombre: NOMBRE_JOB, iniciadoEn: ahora },
    select: { id: true },
  });
  const cerrar = async (estado: ResultadoJob['estado']): Promise<ResultadoJob> => {
    await prisma.ejecucionJob.update({
      where: { id },
      data: {
        estado,
        resumen: { ...resumen },
        terminadoEn: reloj(),
      },
    });
    registrar?.({ evento: 'job_terminado', ejecucionId: id, estado, ...resumen });
    return { estado, resumen };
  };

  const liberar = await opciones.bloquear();
  if (liberar === null) return cerrar('bloqueada');
  try {
    // Con el bloqueo tomado, otra ejecución "en curso" es de un proceso que murió.
    await prisma.ejecucionJob.updateMany({
      where: { nombre: NOMBRE_JOB, estado: 'en_curso', id: { not: id } },
      data: { estado: 'fallida', terminadoEn: reloj() },
    });
    if (!enVentanaDeEnvio(reloj())) return await cerrar('fuera_de_ventana');
    try {
      await recorrer({ ...opciones, reloj, cupo: { agotado: false } }, resumen);
    } catch (error) {
      resumen.errores += 1;
      registrar?.({ evento: 'error_job', error: tipoDeError(error) });
    }
    return await cerrar(resumen.errores === 0 ? 'completada' : 'fallida');
  } finally {
    await liberar();
  }
}
