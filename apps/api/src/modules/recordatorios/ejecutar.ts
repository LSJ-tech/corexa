import { enVentanaDeEnvio } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { gimnasiosParaJob, type ClienteBD, type LiberarBloqueo } from '../../lib/db/index.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { avisarGimnasios } from '../avisos-corexa/gimnasios.js';
import { enviarResumen } from '../avisos-corexa/resumen.js';
import { revisarSuscripciones } from '../cobro-automatico/alinear.js';
import { revisarCobrosPendientes } from '../cobro-en-linea/confirmar.js';
import { ErrorProveedorPagos, type ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { revisarCobrosCorexa } from '../pago-corexa/confirmar.js';
import type { EnvioWhatsapp } from '../whatsapp/canal-gimnasio.js';
import { cerrarNoEntregados } from '../whatsapp/entregas.js';
import {
  enviarRecordatorio,
  filasPorEnviar,
  marcarInciertos,
  relojDesde,
  vencerReintentos,
  type Reloj,
} from './enviar.js';
import { conFallas, NOMBRE_JOB, type FallaTarea } from './fallas.js';
import { generarAvisos } from './generar.js';
import { enSerie } from '../../lib/serie.js';

/** Una ejecución de la tarea de recordatorios (CLAUDE.md §12). */

export interface ResumenJob {
  gimnasios: number;
  /** Avisos nuevos reservados en esta ejecución. */
  generados: number;
  enviados: number;
  fallidos: number;
  omitidos: number;
  /** Avisos que quedaron pendientes porque WhatsApp no puede enviarlos ahora. */
  enEspera: number;
  /** Filas que quedaron a medias en una ejecución anterior. */
  inciertos: number;
  /** Cobros en línea sin confirmar que se consultaron al proveedor de pagos. */
  cobrosRevisados: number;
  /** Pagos de la mensualidad de COREXA que se consultaron al proveedor de pagos. */
  pagosCorexaRevisados: number;
  /** Suscripciones de cobro automático que quedaron iguales que en Mercado Pago. */
  suscripcionesAlineadas: number;
  /** Cargos de cobro automático que la tarea encontró sin aplicar y aplicó. */
  cargosAplicados: number;
  /** Correos a gimnasios antes de que venza su mensualidad de COREXA. */
  avisosCorexa: number;
  avisosCorexaFallidos: number;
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
  /** El WhatsApp de cada gimnasio; sin esto (apagado o sin clave) no hay refuerzos. */
  whatsapp?: EnvioWhatsapp | null;
  /** Para el enlace de cada correo con que el socio deja de recibirlos. */
  enlaces: Pick<Config, 'APP_URL' | 'API_URL'>;
  /** Instante en que parte la ejecución. */
  ahora: Date;
  /** Hora real durante la ejecución; por defecto, `ahora` más lo que va pasando. */
  reloj?: Reloj;
  /** Bloqueo contra ejecuciones simultáneas; null si ya lo tiene otra. */
  bloquear: () => Promise<LiberarBloqueo | null>;
  registrar?: Registrar;
  /** Espera entre un envío y el siguiente, para respetar el límite del proveedor. */
  pausar?: () => Promise<void>;
  /**
   * Con qué revisar los cobros en línea pendientes y poner el botón de pago en los avisos; sin
   * esto (cobro apagado) se omiten las dos cosas.
   */
  pagos?: {
    proveedor: ProveedorPagos;
    config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
  } | null;
  /**
   * Con qué enlazar el panel en los avisos a los gimnasios y en el resumen al superadmin; sin
   * esto, los dos pasos se omiten.
   */
  avisosCorexa?: { appUrl: string } | null;
}

type Contexto = OpcionesJob & { reloj: Reloj; cupo: { agotado: boolean } };

async function procesarGimnasio(
  contexto: Contexto,
  gimnasioId: string,
  resumen: ResumenJob,
): Promise<void> {
  const { prisma, canales, reloj, registrar, pagos } = contexto;
  const ahora = reloj();
  resumen.inciertos += await marcarInciertos(prisma, gimnasioId, ahora);
  await vencerReintentos(prisma, gimnasioId, ahora);
  await cerrarNoEntregados(prisma, gimnasioId, ahora);
  resumen.generados += await generarAvisos(prisma, gimnasioId, ahora, contexto.whatsapp ?? null);

  await enSerie(await filasPorEnviar(prisma, gimnasioId, ahora), async (fila) => {
    // La ventana se mira en cada aviso: lo que no alcance a salir queda pendiente.
    const momento = reloj();
    if (!enVentanaDeEnvio(momento)) return false;
    try {
      const cobro = pagos && {
        config: pagos.config,
        alFallar: (error: unknown) => {
          // Solo el tipo: el aviso sale igual, sin botón.
          registrar?.({
            evento: 'error_enlace_pago',
            gimnasioId,
            recordatorioId: fila.id,
            error: tipoDeError(error),
          });
        },
      };
      const alFallarWhatsapp = (error: unknown) => {
        registrar?.({ evento: 'error_whatsapp', gimnasioId, error: tipoDeError(error) });
      };
      const resultado = await enviarRecordatorio(
        {
          prisma,
          canales,
          whatsapp: contexto.whatsapp ?? null,
          enlaces: contexto.enlaces,
          alFallarWhatsapp,
          ahora: momento,
          reloj,
          cobro,
        },
        fila,
      );
      if (resultado === 'sin_cambios') return true;
      if (resultado === 'sin_cupo') {
        contexto.cupo.agotado = true;
        registrar?.({ evento: 'sin_cupo', gimnasioId });
        return false;
      }
      if (resultado === 'espera_whatsapp') resumen.enEspera += 1;
      else resumen[`${resultado}s`] += 1;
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
 * Los cobros en línea cuyo aviso no llegó y las suscripciones de cobro automático por sincronizar,
 * un gimnasio a la vez. Corre a cualquier hora: confirmar y sincronizar no envían nada. Los correos
 * del cobro automático al socio (subida de monto, reinscripción) que haya pendientes sí salen, pero
 * solo si la hora está dentro de la ventana de envío (los demás avisos, además, esperan a la
 * ventana más abajo). Una falla del proveedor no cuenta como error interno ni detiene a los demás.
 */
async function revisarCobros(contexto: Contexto, resumen: ResumenJob): Promise<void> {
  const { prisma, canales, reloj, registrar, pagos } = contexto;
  if (!pagos) return;
  await enSerie(await gimnasiosParaJob(prisma), async ({ id }) => {
    const anotar = (evento: string, error: unknown, cobroId?: string) => {
      if (!(error instanceof ErrorProveedorPagos)) resumen.errores += 1;
      registrar?.({ evento, gimnasioId: id, cobroId, error: tipoDeError(error) });
    };
    try {
      resumen.cobrosRevisados += await revisarCobrosPendientes(
        { prisma, ...pagos, ahora: reloj() },
        id,
        (error, cobroId) => {
          anotar('error_cobro', error, cobroId);
        },
      );
    } catch (error) {
      anotar('error_cobros_gimnasio', error);
    }
    // Las suscripciones de cobro automático: las inscripciones sin terminar y lo que quedó
    // desalineado (cancelaciones, montos). Una falla de un gimnasio no detiene a los demás.
    const inicio = performance.now();
    try {
      const { pendientes, alineadas, cargos } = await revisarSuscripciones(
        {
          prisma,
          ...pagos,
          ahora: reloj(),
          // Los correos al socio solo salen dentro de la ventana horaria.
          canales: enVentanaDeEnvio(reloj()) ? canales : undefined,
          alFallar: (error) => {
            anotar('error_suscripcion', error);
          },
        },
        id,
      );
      resumen.suscripcionesAlineadas += alineadas;
      resumen.cargosAplicados += cargos;
      // Cuánto tarda cada gimnasio: con muchas suscripciones la revisión es lo que más demora.
      registrar?.({
        evento: 'suscripciones_revisadas',
        gimnasioId: id,
        duracionMs: Math.round(performance.now() - inicio),
        pendientes,
        alineadas,
        cargos,
      });
    } catch (error) {
      anotar('error_suscripciones_gimnasio', error);
    }
    return true;
  });
}

/**
 * Los pagos de la mensualidad de COREXA cuyo aviso no llegó, de todos los gimnasios a la vez (no
 * envía nada, así que corre a cualquier hora). Se registran solo ids y el tipo de error.
 */
async function revisarPagosCorexa(contexto: Contexto, resumen: ResumenJob): Promise<void> {
  const { prisma, reloj, registrar, pagos } = contexto;
  if (!pagos) return;
  const anotar = (evento: string, error: unknown, ids: Record<string, string> = {}) => {
    if (!(error instanceof ErrorProveedorPagos)) resumen.errores += 1;
    registrar?.({ evento, ...ids, error: tipoDeError(error) });
  };
  try {
    resumen.pagosCorexaRevisados = await revisarCobrosCorexa(
      { prisma, ...pagos, ahora: reloj() },
      (error, cobroId, gimnasioId) => {
        anotar('error_pago_corexa', error, { gimnasioId, cobroId });
      },
    );
  } catch (error) {
    anotar('error_pagos_corexa', error);
  }
}

/**
 * Los avisos a los gimnasios antes de que venza su mensualidad. Van antes que los recordatorios:
 * si se acaba el cupo del proveedor aquí, ya no se intentan. Una falla no los detiene.
 */
async function avisarAGimnasios(contexto: Contexto, resumen: ResumenJob): Promise<void> {
  const { prisma, canales, reloj, registrar, pausar, avisosCorexa } = contexto;
  if (!avisosCorexa) return;
  try {
    const { enviados, fallidos, errores, sinCupo } = await avisarGimnasios({
      prisma,
      canales,
      appUrl: avisosCorexa.appUrl,
      reloj,
      registrar,
      pausar,
    });
    resumen.avisosCorexa = enviados;
    resumen.avisosCorexaFallidos = fallidos;
    resumen.errores += errores;
    contexto.cupo.agotado ||= sinCupo;
  } catch (error) {
    resumen.errores += 1;
    registrar?.({ evento: 'error_avisos_corexa', error: tipoDeError(error) });
  }
}

/**
 * El resumen de la mañana al superadmin. Es el último paso: cuenta lo que pasó en los demás.
 * Devuelve si salió. Si había algo que contar y no salió, la ejecución queda fallida y la
 * siguiente lo intenta de nuevo.
 */
async function resumirAlSuperadmin(
  contexto: Contexto,
  resumen: ResumenJob,
  p: { ejecucionId: string; fallas: readonly FallaTarea[] },
): Promise<boolean> {
  const { prisma, canales, reloj, registrar, avisosCorexa } = contexto;
  const ahora = reloj();
  // Se mira otra vez la ventana: el recorrido pudo terminar después de la hora de cierre.
  if (!avisosCorexa || !enVentanaDeEnvio(ahora)) return false;
  try {
    const deps = { prisma, canales, appUrl: avisosCorexa.appUrl, ahora };
    return (await enviarResumen(deps, p)) === 'enviado';
  } catch (error) {
    resumen.errores += 1;
    registrar?.({ evento: 'error_resumen_corexa', error: tipoDeError(error) });
    return false;
  }
}

/**
 * Registra la ejecución, toma el bloqueo, revisa los cobros en línea y los pagos de COREXA
 * pendientes y, dentro de la ventana horaria de Chile, avisa a los gimnasios por vencer, recorre
 * los gimnasios activos y manda el resumen al superadmin. Repetirla no duplica envíos.
 */
export async function ejecutarRecordatorios(opciones: OpcionesJob): Promise<ResultadoJob> {
  const { prisma, ahora, reloj = relojDesde(ahora) } = opciones;
  const { registrar, fallas } = conFallas(opciones.registrar);
  const resumen: ResumenJob = {
    gimnasios: 0,
    generados: 0,
    enviados: 0,
    fallidos: 0,
    omitidos: 0,
    enEspera: 0,
    inciertos: 0,
    cobrosRevisados: 0,
    pagosCorexaRevisados: 0,
    suscripcionesAlineadas: 0,
    cargosAplicados: 0,
    avisosCorexa: 0,
    avisosCorexaFallidos: 0,
    errores: 0,
  };
  const { id } = await prisma.ejecucionJob.create({
    data: { nombre: NOMBRE_JOB, iniciadoEn: ahora },
    select: { id: true },
  });
  const cerrar = async (
    estado: ResultadoJob['estado'],
    resumenEnviado = false,
  ): Promise<ResultadoJob> => {
    await prisma.ejecucionJob.update({
      where: { id },
      data: {
        estado,
        resumen: { ...resumen, fallas: fallas.map((falla) => ({ ...falla })), resumenEnviado },
        terminadoEn: reloj(),
      },
    });
    registrar({
      evento: 'job_terminado',
      ejecucionId: id,
      estado,
      ...resumen,
      fallas: fallas.length,
      resumenEnviado,
    });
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
    const contexto: Contexto = { ...opciones, registrar, reloj, cupo: { agotado: false } };
    // Antes de la ventana: confirmar un pago no envía mensajes y no debe esperar a la mañana.
    try {
      await revisarCobros(contexto, resumen);
    } catch (error) {
      resumen.errores += 1;
      registrar({ evento: 'error_cobros', error: tipoDeError(error) });
    }
    await revisarPagosCorexa(contexto, resumen);
    if (!enVentanaDeEnvio(reloj())) {
      return await cerrar(resumen.errores === 0 ? 'fuera_de_ventana' : 'fallida');
    }
    await avisarAGimnasios(contexto, resumen);
    try {
      await recorrer(contexto, resumen);
    } catch (error) {
      resumen.errores += 1;
      registrar({ evento: 'error_job', error: tipoDeError(error) });
    }
    const enviado = await resumirAlSuperadmin(contexto, resumen, { ejecucionId: id, fallas });
    return await cerrar(resumen.errores === 0 ? 'completada' : 'fallida', enviado);
  } finally {
    await liberar();
  }
}
