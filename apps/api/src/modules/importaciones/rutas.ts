import multipart from '@fastify/multipart';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  esquemaConfirmarImportacion,
  esquemaImportacionRealizada,
  esquemaVistaPreviaImportacion,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  type DatosFilaImportacion,
  type VistaPreviaImportacion,
  diaDe,
  sumarMesesConDia,
  type DuracionPlan,
  type FechaISO,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import { conflicto, ErrorApp, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe, type Identidad } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { ErrorLecturaExcel, ErrorLecturaOcupada, leerExcel, plantillaExcel } from './excel.js';
import {
  claveDeSocio,
  MAX_BYTES_IMPORTACION,
  problemaDeTamano,
  validarImportacion,
} from './validar.js';

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MENSAJE_ADJUNTA = 'Adjunta un solo archivo Excel (.xlsx).';
const MENSAJE_MUY_GRANDE = 'El archivo es demasiado grande. El máximo es 2 MB.';
const MENSAJE_RUT_CREADO =
  'Mientras revisabas, alguien registró uno de estos socios. Vuelve a cargar el archivo';
const MENSAJE_REVISION_CAMBIO =
  'La revisión cambió; vuelve a revisar el archivo. No se guardó nada.';
/** Largo de la columna `importaciones.archivo`. */
const LARGO_NOMBRE_ARCHIVO = 255;

const solicitudInvalida = (mensaje: string, estado = 400) =>
  new ErrorApp(estado, CODIGOS_ERROR.SOLICITUD_INVALIDA, mensaje);

/** Traduce una falla de lectura a la respuesta, dejando su causa en el log. */
function errorDeLectura(request: FastifyRequest, error: ErrorLecturaExcel): ErrorApp {
  if (error instanceof ErrorLecturaOcupada) {
    return new ErrorApp(429, CODIGOS_ERROR.DEMASIADAS_SOLICITUDES, error.message);
  }
  if (error.cause !== undefined) {
    request.log.warn({ causa: error.cause }, 'no se pudo leer la planilla');
  }
  return solicitudInvalida(error.message);
}

/** Recibe el archivo del campo `archivo`, dentro del límite de tamaño. */
async function recibirArchivo(request: FastifyRequest) {
  if (!request.isMultipart()) throw solicitudInvalida(MENSAJE_ADJUNTA);
  try {
    const parte = await request.file();
    if (parte?.fieldname !== 'archivo') throw solicitudInvalida(MENSAJE_ADJUNTA);
    return { nombre: parte.filename, contenido: await parte.toBuffer() };
  } catch (error) {
    if (error instanceof ErrorApp) throw error;
    if (error instanceof Error && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE') {
      throw solicitudInvalida(MENSAJE_MUY_GRANDE, 413);
    }
    // Demasiados archivos o campos, o un cuerpo mal formado o cortado.
    request.log.info({ err: error }, 'archivo no recibido');
    throw solicitudInvalida(MENSAJE_ADJUNTA);
  }
}

/** Recibe y lee la planilla. Lo que no es una planilla con socios responde 400. */
async function leerPlanilla(request: FastifyRequest) {
  const { nombre, contenido } = await recibirArchivo(request);
  if (!nombre.toLowerCase().endsWith('.xlsx')) {
    throw solicitudInvalida('Solo se aceptan archivos Excel con extensión .xlsx.');
  }
  let filas: unknown[][];
  try {
    filas = await leerExcel(contenido);
  } catch (error) {
    if (error instanceof ErrorLecturaExcel) throw errorDeLectura(request, error);
    throw error;
  }
  const problema = problemaDeTamano(filas);
  if (problema !== null) throw solicitudInvalida(problema);

  const limpio = nombre.replaceAll(/\p{Cc}/gu, '');
  return { archivo: Array.from(limpio).slice(0, LARGO_NOMBRE_ARCHIVO).join(''), filas };
}

/** Valida las filas contra los planes y socios del gimnasio de la transacción (RLS). */
async function revisar(tx: ClienteTx, filas: unknown[][]) {
  const planesActivos = await tx.plan.findMany({
    where: { activo: true },
    select: { id: true, nombre: true, duracionDias: true, duracionMeses: true },
  });
  const socios = await tx.socio.findMany({
    select: {
      rut: true,
      nombre: true,
      apellido: true,
      telefono: true,
      rutPendiente: true,
      eliminadoEn: true,
    },
  });
  const resultado = validarImportacion(filas, {
    planesActivos,
    rutsExistentes: new Set(socios.map((socio) => socio.rut)),
    // Los eliminados ya no son nadie: su nombre de reemplazo no debe frenar una fila.
    sociosExistentes: socios
      .filter((socio) => socio.eliminadoEn === null)
      .map((socio) => ({
        clave: claveDeSocio(socio.nombre, socio.apellido, socio.telefono ?? ''),
        rutPendiente: socio.rutPendiente,
      })),
  });
  const deEstado = (estado: 'valida' | 'error' | 'existente') =>
    resultado.filas.filter((fila) => fila.estado === estado);
  return {
    ...resultado,
    planesActivos,
    validas: deEstado('valida').flatMap((fila) => (fila.datos === null ? [] : [fila.datos])),
    conError: deEstado('error'),
    existentes: deEstado('existente'),
  };
}

type Resumen = VistaPreviaImportacion['resumen'];

const resumenDe = (revision: Awaited<ReturnType<typeof revisar>>): Resumen => ({
  validas: revision.validas.length,
  errores: revision.conError.length,
  existentes: revision.existentes.length,
});

/** Cuándo partió el período que termina en `vencimiento`. */
function inicioDe(vencimiento: FechaISO, plan: DuracionPlan): FechaISO {
  return plan.duracionMeses
    ? sumarMesesConDia(vencimiento, -plan.duracionMeses, diaDe(vencimiento))
    : sumarDias(vencimiento, -plan.duracionDias);
}

/** Un RUT provisorio de la base por cada fila que venía sin RUT. */
async function ponerRutProvisorio(tx: ClienteTx, filas: DatosFilaImportacion[]) {
  const faltan = filas.filter((fila) => fila.rut === null).length;
  const provisorios =
    faltan === 0
      ? []
      : await tx.$queryRaw<{ rut: string }[]>`
          SELECT unnest(generar_ruts_pendientes(${faltan}::int)) AS rut`;
  let siguiente = 0;
  return filas.map((fila) => {
    if (fila.rut !== null) return { ...fila, rut: fila.rut, rutPendiente: false };
    const rut = provisorios[siguiente++]?.rut;
    if (rut === undefined) throw new Error('Faltan RUT provisorios.');
    return { ...fila, rut, rutPendiente: true };
  });
}

/**
 * Crea los socios y sus membresías, y devuelve los ids de los socios. No crea pagos:
 * el historial parte en la plataforma.
 */
async function crearSocios(
  tx: ClienteTx,
  datos: {
    gimnasioId: string;
    usuarioId: string;
    filas: DatosFilaImportacion[];
    planes: Map<string, DuracionPlan>;
  },
): Promise<string[]> {
  const { gimnasioId, usuarioId, planes } = datos;
  const filas = await ponerRutProvisorio(tx, datos.filas);
  const ahora = new Date();
  const creados = await tx.socio.createManyAndReturn({
    data: filas.map((fila) => ({
      gimnasioId,
      rut: fila.rut,
      rutPendiente: fila.rutPendiente,
      nombre: fila.nombre,
      apellido: fila.apellido,
      telefono: fila.telefono,
      email: fila.email,
      aceptaWhatsapp: fila.aceptaWhatsapp,
      aceptaWhatsappEn: fila.aceptaWhatsapp ? ahora : null,
      aceptaCorreo: fila.aceptaCorreo,
      aceptaCorreoEn: fila.aceptaCorreo ? ahora : null,
      activo: fila.activo,
      sexo: fila.sexo,
      fechaIngreso: fila.fechaIngreso === null ? null : new Date(fila.fechaIngreso),
    })),
    select: { id: true, rut: true },
  });
  const idPorRut = new Map(creados.map((socio) => [socio.rut, socio.id]));

  await tx.membresia.createMany({
    // Un inactivo sin plan queda solo como socio.
    data: filas.flatMap((fila) => {
      const { planId } = fila;
      if (planId === null) return [];
      const socioId = idPorRut.get(fila.rut);
      const plan = planes.get(planId);
      const vencimiento = fila.vencimiento === null ? null : parsearFechaISO(fila.vencimiento);
      if (socioId === undefined || plan === undefined || vencimiento === null) {
        throw new Error('La fila validada no calza con lo guardado.');
      }
      return {
        gimnasioId,
        socioId,
        planId,
        creadoPorId: usuarioId,
        inicio: fechaADate(inicioDe(vencimiento, plan)),
        vencimiento: fechaADate(vencimiento),
        diaPago: diaDe(vencimiento),
      };
    }),
  });
  return creados.map((socio) => socio.id);
}

/** Todo en una transacción: socios, membresías, registro de la importación y auditoría. */
function guardarImportacion(
  prisma: ClienteBD,
  identidad: Identidad & { gimnasioId: string },
  { archivo, filas }: { archivo: string; filas: unknown[][] },
  mostrado: Resumen,
) {
  const { gimnasioId, usuarioId } = identidad;
  return enContexto(prisma, contextoDe(identidad), async (tx) => {
    // Dos importaciones del mismo gimnasio se turnan: sin RUT no hay unicidad que las frene.
    const turno = `importacion:${gimnasioId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${turno}, 0))`;
    // Se vuelve a validar: la vista previa pudo quedar desactualizada.
    const revision = await revisar(tx, filas);
    if (revision.errorArchivo !== null) throw solicitudInvalida(revision.errorArchivo);
    // No se guarda algo distinto de lo que se confirmó.
    const actual = resumenDe(revision);
    if (
      actual.validas !== mostrado.validas ||
      actual.errores !== mostrado.errores ||
      actual.existentes !== mostrado.existentes
    ) {
      throw conflicto(MENSAJE_REVISION_CAMBIO);
    }
    if (revision.validas.length === 0) {
      throw solicitudInvalida(
        'No hay socios para importar: todas las filas tienen errores o ya existen.',
      );
    }

    const socios = await crearSocios(tx, {
      gimnasioId,
      usuarioId,
      filas: revision.validas,
      planes: new Map(revision.planesActivos.map((plan) => [plan.id, plan])),
    });

    const conteos = {
      importados: revision.validas.length,
      conError: revision.conError.length,
      omitidos: revision.existentes.length,
    };
    const registro = await tx.importacion.create({
      data: {
        gimnasioId,
        archivo,
        filasOk: conteos.importados,
        filasError: conteos.conError,
        filasOmitidas: conteos.omitidos,
        detalleErrores: revision.conError.map(({ fila, errores }) => ({ fila, errores })),
        creadoPorId: usuarioId,
      },
    });
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId,
      accion: ACCIONES_AUDITORIA.IMPORTACION_EJECUTAR,
      entidad: 'importacion',
      entidadId: registro.id,
      // Los socios creados van solo por id: la auditoría no guarda datos personales.
      datos: { archivo, ...conteos, socios },
    });
    return conteos;
  });
}

/**
 * Importación de socios desde Excel (solo admin): plantilla, vista previa y
 * confirmación. El archivo se lee en la API, que es la única que decide qué es válido.
 */
export function rutasImportaciones(prisma: ClienteBD) {
  return async (instancia: FastifyInstance): Promise<void> => {
    // Solo estas rutas aceptan archivos.
    await instancia.register(multipart, {
      limits: { fileSize: MAX_BYTES_IMPORTACION, files: 1, fields: 0 },
    });
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('importaciones.ejecutar');

    app.get('/plantilla', { preHandler: permiso }, async (_request, reply) =>
      reply
        .type(TIPO_XLSX)
        .header('content-disposition', 'attachment; filename="plantilla-socios.xlsx"')
        .send(await plantillaExcel()),
    );

    app.post(
      '/vista-previa',
      { preHandler: permiso, schema: { response: { 200: esquemaVistaPreviaImportacion } } },
      async (request) => {
        const identidad = identidadDe(request);
        if (identidad.gimnasioId === null) throw prohibido();
        const { archivo, filas } = await leerPlanilla(request);
        const revision = await enContexto(prisma, contextoDe(identidad), (tx) =>
          revisar(tx, filas),
        );
        return {
          archivo,
          errorArchivo: revision.errorArchivo,
          resumen: resumenDe(revision),
          filas: revision.filas,
        };
      },
    );

    app.post(
      '/',
      {
        preHandler: permiso,
        schema: {
          querystring: esquemaConfirmarImportacion,
          response: { 201: esquemaImportacionRealizada },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const planilla = await leerPlanilla(request);
        try {
          const conteos = await guardarImportacion(
            prisma,
            { ...identidad, gimnasioId },
            planilla,
            request.query,
          );
          return await reply.status(201).send(conteos);
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_CREADO);
          throw error;
        }
      },
    );
  };
}
