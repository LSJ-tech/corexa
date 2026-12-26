import {
  ACCIONES_AUDITORIA,
  fechaADate,
  formatearPesos,
  hoyEnChile,
  TEXTO_PROBLEMA_WHATSAPP_COREXA,
  type ProblemaWhatsapp,
} from '@corexa/shared';
import { z } from 'zod';
import {
  enContexto,
  gimnasiosParaJob,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { codigoDeEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { funcionesDelGimnasio } from '../plataforma/funciones.js';
import { contextoDeCorexa } from '../pago-corexa/contexto.js';
import { NOMBRE_JOB, type FallaTarea } from '../recordatorios/fallas.js';
import { leerAjustesAvisos } from './ajustes.js';
import { correoDeResumen } from './textos.js';

/**
 * Paso de la tarea diaria: un correo al día al superadmin con lo que espera su respuesta y lo que
 * falló desde el último resumen. Solo lleva nombres de gimnasios, montos, cantidades y tipos de
 * error.
 */

const MS_REVISION = 48 * 3_600_000;
/** La falla de este mismo paso: no se cuenta. */
const EVENTO_PROPIO = 'error_resumen_corexa';

/** `ejecuciones_job.resumen` no tiene forma garantizada: las antiguas no traen estos campos. */
const resumenGuardado = z
  .object({
    resumenEnviado: z.boolean().catch(false),
    fallas: z
      .array(
        z.object({
          evento: z.string(),
          gimnasioId: z.string().nullable(),
          error: z.string().nullable(),
        }),
      )
      .catch([]),
  })
  .catch({ resumenEnviado: false, fallas: [] });

/** Así queda la ejecución que se cortó a la mitad. */
const sinResumen = z.strictObject({});

async function ejecucionesAnteriores(prisma: ClienteBD, ejecucionId: string, limite: Date) {
  const filas = await prisma.ejecucionJob.findMany({
    where: { nombre: NOMBRE_JOB, id: { not: ejecucionId }, terminadoEn: { gt: limite } },
    select: { estado: true, resumen: true, terminadoEn: true },
    orderBy: { terminadoEn: 'asc' },
  });
  return filas.flatMap(({ estado, resumen, terminadoEn }) => {
    if (terminadoEn === null) return [];
    const cortada = estado === 'fallida' && sinResumen.safeParse(resumen).success;
    return [{ terminadoEn, cortada, ...resumenGuardado.parse(resumen) }];
  });
}

/**
 * Si el gimnasio perdió la autorización de Mercado Pago después de `desde`. Puede haber más de un
 * rechazo auditado desde que se conectó (si volvieron a encender el cobro): cuenta solo el primero.
 */
async function perdioAutorizacion(tx: ClienteTx, gimnasioId: string, desde: Date) {
  const cuenta = await tx.cuentaCobro.findFirst({
    where: { gimnasioId },
    select: { conectadaEn: true },
  });
  const conectadaEn = cuenta?.conectadaEn ?? null;
  if (conectadaEn === null) return false;
  const primero = await tx.auditoria.findFirst({
    where: {
      gimnasioId,
      accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
      creadoEn: { gt: conectadaEn },
    },
    select: { creadoEn: true },
    orderBy: { creadoEn: 'asc' },
  });
  return primero !== null && primero.creadoEn > desde;
}

/** El problema de su WhatsApp, si lo tiene conectado y su plan lo incluye. */
async function problemaDeWhatsapp(tx: ClienteTx, gimnasioId: string) {
  if (!(await funcionesDelGimnasio(tx)).includes('whatsapp_automatico')) return null;
  const cuenta = await tx.cuentaWhatsapp.findFirst({
    where: { gimnasioId, conectadaEn: { not: null }, desconectadaEn: null },
    select: { problema: true },
  });
  // La base solo guarda esos códigos.
  return (cuenta?.problema ?? null) as ProblemaWhatsapp | null;
}

/** Lo de un gimnasio que entra al resumen: lo pendiente y lo que falló después de `desde`. */
function leerGimnasio(prisma: ClienteBD, gimnasioId: string, desde: Date) {
  return enContexto(prisma, contextoDeCorexa(gimnasioId), async (tx) => {
    const pendiente = { gimnasioId, estado: 'pendiente' };
    const definitivo = {
      gimnasioId,
      estado: 'fallido',
      reintentable: false,
      actualizadoEn: { gt: desde },
    } as const;
    return {
      transferencias: await tx.avisoPagoSuscripcion.findMany({
        where: pendiente,
        select: { monto: true },
        orderBy: { id: 'asc' },
      }),
      solicitudes: await tx.solicitudPlan.findMany({
        where: pendiente,
        select: { planPedido: { select: { nombre: true } } },
      }),
      recordatorios: await tx.recordatorio.count({ where: definitivo }),
      // Uno intentado antes puede cerrarse recién ahora (avisos apagados un tiempo): no es nuevo.
      avisos: await tx.avisoCorexa.count({
        where: { ...definitivo, intentadoEl: { gte: fechaADate(hoyEnChile(desde)) } },
      }),
      sinAutorizacion: await perdioAutorizacion(tx, gimnasioId, desde),
      problemaWhatsapp: await problemaDeWhatsapp(tx, gimnasioId),
    };
  });
}

type Gimnasio = Awaited<ReturnType<typeof leerGimnasio>> & { id: string; nombre: string };

const porNombre = (a: { nombre: string }, b: { nombre: string }) =>
  a.nombre.localeCompare(b.nombre, 'es');

/** Los gimnasios activos, por nombre. */
async function leerGimnasios(prisma: ClienteBD, desde: Date): Promise<Gimnasio[]> {
  const activos = (await gimnasiosParaJob(prisma)).sort(porNombre);
  const leidos: Gimnasio[] = [];
  await cadaUnoEnSerie(activos, async ({ id, nombre }) => {
    leidos.push({ id, nombre, ...(await leerGimnasio(prisma, id, desde)) });
  });
  return leidos;
}

interface PagoPorRevisar {
  nombre: string;
  monto: number;
}

/** Los pagos de COREXA por revisar, también los de un gimnasio suspendido: esa plata ya llegó. */
async function leerPorRevisar(prisma: ClienteBD): Promise<PagoPorRevisar[]> {
  const cobros = await enContexto(prisma, contextoDeCorexa(null), (tx) =>
    tx.cobroCorexa.findMany({
      where: { estado: 'por_revisar' },
      select: { gimnasioId: true, monto: true },
      orderBy: { id: 'asc' },
    }),
  );
  const pagos: PagoPorRevisar[] = [];
  await cadaUnoEnSerie(cobros, async ({ gimnasioId, monto }) => {
    // El nombre de un gimnasio solo se lee en su propio contexto.
    const { nombre } = await enContexto(prisma, contextoDeCorexa(gimnasioId), (tx) =>
      tx.gimnasio.findUniqueOrThrow({ where: { id: gimnasioId }, select: { nombre: true } }),
    );
    pagos.push({ nombre, monto });
  });
  return pagos.sort(porNombre);
}

function lineasDeEspera(gimnasios: Gimnasio[], porRevisar: PagoPorRevisar[]): string[] {
  return [
    ...gimnasios.flatMap(({ nombre, transferencias }) =>
      transferencias.map((t) => `${nombre} avisó que transfirió ${formatearPesos(t.monto)}.`),
    ),
    ...gimnasios.flatMap(({ nombre, solicitudes }) =>
      solicitudes.map((s) => `${nombre} pidió el plan ${s.planPedido.nombre}.`),
    ),
    ...porRevisar.map(
      ({ nombre, monto }) => `${nombre} tiene un pago de ${formatearPesos(monto)} por revisar.`,
    ),
  ];
}

interface Regla {
  cubre: (evento: string) => boolean;
  /** La línea sin el tipo del error; `gimnasio` es nulo si la falla no es de uno activo. */
  frase: (gimnasio: string | null) => string;
}

const conGimnasio = (frase: string, gimnasio: string | null, preposicion = 'de') =>
  gimnasio === null ? frase : `${frase} ${preposicion} ${gimnasio}`;
const unoDe =
  (...eventos: string[]) =>
  (evento: string) =>
    eventos.includes(evento);

const REGLAS: Regla[] = [
  {
    cubre: (evento) => evento.startsWith('error_cobro'),
    frase: (g) => conGimnasio('Falló la revisión de pagos en línea', g),
  },
  {
    cubre: (evento) => evento.startsWith('error_suscripcion'),
    frase: (g) => conGimnasio('Falló la revisión del cobro automático', g),
  },
  {
    cubre: unoDe('error_pago_corexa', 'error_pagos_corexa'),
    frase: (g) => conGimnasio('Falló la revisión del pago de COREXA', g),
  },
  {
    cubre: unoDe('error_aviso_corexa', 'error_avisos_corexa'),
    frase: (g) => conGimnasio('Falló el aviso de vencimiento', g, 'a'),
  },
  {
    cubre: unoDe('error_recordatorio', 'error_gimnasio'),
    frase: (g) => conGimnasio('Fallaron los recordatorios', g),
  },
  {
    cubre: unoDe('error_enlace_pago'),
    frase: (g) =>
      g === null
        ? 'Salieron recordatorios sin el botón de pago'
        : `${g}: salieron recordatorios sin el botón de pago`,
  },
  {
    cubre: unoDe('error_whatsapp'),
    frase: (g) => conGimnasio('Falló el envío por WhatsApp', g),
  },
];
/** Cualquier otro `error_*`. */
const OTRA_FALLA: Regla = { cubre: () => true, frase: () => 'Falló la tarea diaria' };

/** Las líneas de los eventos, en el orden de las reglas y, en cada una, por gimnasio. */
function lineasDeEventos(fallas: readonly FallaTarea[], gimnasios: Gimnasio[]): string[] {
  const reglas = [...REGLAS, OTRA_FALLA];
  const sinGimnasio = gimnasios.length;
  const lineas = fallas
    .filter(({ evento }) => evento.startsWith('error_') && evento !== EVENTO_PROPIO)
    .map(({ evento, gimnasioId, error }) => {
      const orden = reglas.findIndex((regla) => regla.cubre(evento));
      const posicion = gimnasios.findIndex(({ id }) => id === gimnasioId);
      const gimnasio = gimnasios[posicion]?.nombre ?? null;
      const tipo = error === null ? '' : ` (${error})`;
      return {
        orden,
        posicion: gimnasio === null ? sinGimnasio : posicion,
        linea: `${(reglas[orden] ?? OTRA_FALLA).frase(gimnasio)}${tipo}.`,
      };
    })
    .sort((a, b) => a.orden - b.orden || a.posicion - b.posicion)
    .map(({ linea }) => linea);
  if (fallas.some(({ evento }) => evento === 'sin_cupo')) {
    lineas.push('Se agotó el cupo de correos. Lo que faltaba sale después.');
  }
  return lineas;
}

function lineasDeEnvios(gimnasios: Gimnasio[]): string[] {
  return [
    ...gimnasios
      .filter(({ recordatorios }) => recordatorios > 0)
      .map(({ nombre, recordatorios }) =>
        recordatorios === 1
          ? `${nombre}: 1 recordatorio no salió.`
          : `${nombre}: ${String(recordatorios)} recordatorios no salieron.`,
      ),
    ...gimnasios
      .filter(({ avisos }) => avisos > 0)
      .map(({ nombre }) => `El aviso de vencimiento a ${nombre} no salió.`),
  ];
}

/** Sigue saliendo cada día mientras el problema no se resuelva. */
function lineasDeWhatsapp(gimnasios: Gimnasio[]): string[] {
  return gimnasios.flatMap(({ nombre, problemaWhatsapp }) =>
    problemaWhatsapp === null
      ? []
      : [`${nombre}: ${TEXTO_PROBLEMA_WHATSAPP_COREXA[problemaWhatsapp]}`],
  );
}

/** Las autorizaciones de Mercado Pago que se perdieron: las de los gimnasios y la de COREXA. */
async function lineasDeAutorizaciones(prisma: ClienteBD, gimnasios: Gimnasio[], desde: Date) {
  const cuenta = await enContexto(prisma, contextoDeCorexa(null), (tx) =>
    tx.cuentaCorexa.findUnique({ where: { id: 1 }, select: { renovacionFallidaEn: true } }),
  );
  const nombres = gimnasios
    .filter(({ sinAutorizacion }) => sinAutorizacion)
    .map(({ nombre }) => nombre);
  const fallidaEn = cuenta?.renovacionFallidaEn ?? null;
  if (fallidaEn !== null && fallidaEn > desde) nombres.push('COREXA');
  return nombres.map((nombre) => `Mercado Pago retiró la autorización de ${nombre}.`);
}

/** Lanza si había algo que contar y el correo no se pudo enviar. */
export async function enviarResumen(
  deps: { prisma: ClienteBD; canales: Canales; appUrl: string; ahora: Date },
  p: { ejecucionId: string; fallas: readonly FallaTarea[] },
): Promise<'enviado' | 'sin_novedades' | 'ya_enviado' | 'sin_direccion'> {
  const { prisma, canales, appUrl, ahora } = deps;
  const { correoAlertas } = await leerAjustesAvisos(prisma);
  if (correoAlertas === null || !canales.correoPermitido(correoAlertas)) return 'sin_direccion';

  const limite = new Date(ahora.getTime() - MS_REVISION);
  const anteriores = await ejecucionesAnteriores(prisma, p.ejecucionId, limite);
  const enviado = anteriores.findLast((e) => e.resumenEnviado);
  if (enviado && hoyEnChile(enviado.terminadoEn) === hoyEnChile(ahora)) return 'ya_enviado';
  const desde = enviado?.terminadoEn ?? limite;

  const nuevas = anteriores.filter((e) => e.terminadoEn > desde);
  // Lo que falló en Mercado Pago antes y ahora no, se arregló solo.
  const fallas = [
    ...nuevas.flatMap((e) => e.fallas).filter((f) => f.error !== 'ErrorProveedorPagos'),
    ...p.fallas,
  ];
  const gimnasios = await leerGimnasios(prisma, desde);
  const espera = lineasDeEspera(gimnasios, await leerPorRevisar(prisma));
  const fallidas = [
    ...lineasDeEventos(fallas, gimnasios),
    ...lineasDeEnvios(gimnasios),
    ...lineasDeWhatsapp(gimnasios),
    ...(nuevas.some((e) => e.cortada) ? ['Una ejecución de la tarea se cortó a la mitad.'] : []),
    ...(await lineasDeAutorizaciones(prisma, gimnasios, desde)),
  ];
  if (espera.length + fallidas.length === 0) return 'sin_novedades';

  const correo = correoDeResumen(
    { espera: [...new Set(espera)], fallas: [...new Set(fallidas)] },
    appUrl,
  );
  const resultado = await canales.correo.enviarCorreo({
    destino: correoAlertas,
    ...correo,
    claveIdempotencia: `resumen-corexa-${p.ejecucionId}`,
  });
  if (!resultado.ok) {
    const error = new Error('No se pudo enviar el resumen.');
    throw Object.assign(error, { code: codigoDeEnvio(resultado) });
  }
  return 'enviado';
}
