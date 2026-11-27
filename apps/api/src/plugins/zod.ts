import type { DetalleCampo } from '@corexa/shared';
import type { FastifyInstance, FastifyTypeProvider } from 'fastify';
import type { z } from 'zod';

/**
 * Integración de Zod con Fastify: los esquemas de packages/shared validan la entrada y
 * dan los tipos a los handlers. También se validan las respuestas: lo que no está en el
 * esquema de respuesta no sale (por ejemplo, un hash de contraseña devuelto por error).
 */
export interface ProveedorZod extends FastifyTypeProvider {
  validator: this['schema'] extends z.ZodType ? z.output<this['schema']> : unknown;
  serializer: this['schema'] extends z.ZodType ? z.input<this['schema']> : unknown;
}

/** Error de validación con el detalle por campo, para mostrarlo junto a cada campo del formulario. */
export class ErrorValidacion extends Error {
  override name = 'ErrorValidacion';
  readonly validation: { instancePath: string; message: string }[];

  constructor(readonly detalles: DetalleCampo[]) {
    super('Datos inválidos');
    this.validation = detalles.map((d) => ({ instancePath: d.campo, message: d.mensaje }));
  }
}

function esEsquemaZod(valor: unknown): valor is z.ZodType {
  return typeof valor === 'object' && valor !== null && 'safeParse' in valor;
}

export function configurarZod(app: FastifyInstance): void {
  app.setValidatorCompiler(({ schema }) => {
    if (!esEsquemaZod(schema)) throw new Error('Los esquemas de las rutas deben ser de Zod.');
    return (datos: unknown) => {
      const resultado = schema.safeParse(datos);
      if (resultado.success) return { value: resultado.data };
      const detalles = resultado.error.issues.map((problema) => ({
        campo: problema.path.join('.') || '(cuerpo)',
        mensaje: problema.message,
      }));
      return { error: new ErrorValidacion(detalles) };
    };
  });

  app.setSerializerCompiler(({ schema }) => {
    if (!esEsquemaZod(schema)) throw new Error('Los esquemas de respuesta deben ser de Zod.');
    return (datos: unknown) => JSON.stringify(schema.parse(datos));
  });
}
