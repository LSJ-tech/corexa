import { z } from 'zod';

/**
 * Variables de entorno de la API. Cada etapa agrega solo las que usa.
 * Si falta una obligatoria o tiene un valor inválido, la API no arranca.
 */
const esquemaEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Config = z.infer<typeof esquemaEnv>;

export class ErrorConfiguracion extends Error {
  override name = 'ErrorConfiguracion';
}

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquemaEnv.safeParse(env);
  if (!resultado.success) {
    const problemas = resultado.error.issues
      .map((problema) => `  - ${problema.path.join('.')}: ${problema.message}`)
      .join('\n');
    throw new ErrorConfiguracion(
      `Configuración inválida. Revisa las variables de entorno:\n${problemas}`,
    );
  }
  return resultado.data;
}
