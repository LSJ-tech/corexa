import { z } from 'zod';
import { SEXOS } from '../sexo.js';

/**
 * Esquemas de la importación de socios desde Excel (Sprint 2). La entrada es un
 * archivo (multipart), que la API lee y valida; el panel solo muestra el resultado.
 */

export const ESTADOS_FILA_IMPORTACION = ['valida', 'error', 'existente'] as const;

const datosFila = z.object({
  /** Nulo: la celda venía vacía y el socio quedará con RUT pendiente. */
  rut: z.string().nullable(),
  nombre: z.string(),
  /** Vacío si la celda venía vacía. */
  apellido: z.string(),
  telefono: z.string().nullable(),
  email: z.string().nullable(),
  /** Nulos en un socio importado sin plan. */
  planId: z.string().nullable(),
  plan: z.string().nullable(),
  vencimiento: z.string().nullable(),
  activo: z.boolean(),
  fechaIngreso: z.string().nullable(),
  sexo: z.enum(SEXOS).nullable(),
  aceptaWhatsapp: z.boolean(),
  aceptaCorreo: z.boolean(),
});

export const esquemaFilaRevisada = z.object({
  /** Número de fila en la planilla (la 1 son los encabezados). */
  fila: z.number(),
  estado: z.enum(ESTADOS_FILA_IMPORTACION),
  datos: datosFila.nullable(),
  errores: z.array(z.object({ columna: z.string(), mensaje: z.string() })),
});

export const esquemaVistaPreviaImportacion = z.object({
  archivo: z.string(),
  /** Problema de estructura que impide importar el archivo completo. */
  errorArchivo: z.string().nullable(),
  resumen: z.object({ validas: z.number(), errores: z.number(), existentes: z.number() }),
  filas: z.array(esquemaFilaRevisada),
});

const conteo = z
  .string()
  .regex(/^\d{1,4}$/, { error: 'Vuelve a revisar el archivo antes de importar.' })
  .transform(Number);

/**
 * Consulta al confirmar: los conteos que se mostraron en la vista previa. Si al volver
 * a validar no coinciden, no se guarda nada. Van en la URL porque el cuerpo es el archivo.
 */
export const esquemaConfirmarImportacion = z.strictObject({
  validas: conteo,
  errores: conteo,
  existentes: conteo,
});

export const esquemaImportacionRealizada = z.object({
  importados: z.number(),
  conError: z.number(),
  omitidos: z.number(),
});

export type DatosFilaImportacion = z.infer<typeof datosFila>;
export type FilaRevisada = z.infer<typeof esquemaFilaRevisada>;
export type VistaPreviaImportacion = z.infer<typeof esquemaVistaPreviaImportacion>;
export type ImportacionRealizada = z.infer<typeof esquemaImportacionRealizada>;
