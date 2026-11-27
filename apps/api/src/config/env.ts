import { z } from 'zod';

/** Lista de orígenes separados por coma: "https://app.ejemplo.cl,https://otro.cl". */
const esquemaOrigenes = z
  .string()
  .transform((valor) =>
    valor
      .split(',')
      .map((origen) => origen.trim())
      .filter((origen) => origen !== ''),
  )
  .pipe(
    z
      .array(
        z.url().refine((origen) => URL.canParse(origen) && new URL(origen).origin === origen, {
          error: 'cada origen debe ser solo esquema, dominio y puerto (sin ruta ni "/" final)',
        }),
      )
      .min(1, { error: 'debe tener al menos un origen' }),
  );

/**
 * Variables de entorno de la API. Si falta una obligatoria o tiene un valor inválido,
 * la API no arranca y dice cuál es.
 */
const esquemaEnv = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    /** Rol de la aplicación, sujeto a RLS (nunca el de migraciones). */
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'debe ser una URL postgresql://' }),

    JWT_ACCESS_SECRET: z.string().min(32, { error: 'debe tener al menos 32 caracteres' }),
    /** Duración del access token, en segundos (1 a 60 minutos). */
    ACCESS_TOKEN_TTL: z.coerce.number().int().min(60).max(3600).default(900),
    /** Duración del refresh token sin uso, en segundos (1 hora a 90 días). */
    REFRESH_TOKEN_TTL: z.coerce.number().int().min(3600).max(7_776_000).default(604_800),

    /** Orígenes del panel autorizados para CORS y para usar la cookie de sesión. */
    CORS_ORIGINS: esquemaOrigenes.default(['http://localhost:3000']),
    /** Cantidad de proxies de confianza delante de la API (Render: 1). 0 en desarrollo. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  })
  .superRefine((env, contexto) => {
    if (env.NODE_ENV !== 'production') return;
    if (env.CORS_ORIGINS.some((origen) => !origen.startsWith('https://'))) {
      contexto.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'en producción todos los orígenes deben usar https://',
      });
    }
  });

export type Config = z.infer<typeof esquemaEnv>;

export class ErrorConfiguracion extends Error {
  override name = 'ErrorConfiguracion';
}

/** Rol de la aplicación (sujeto a RLS) que crea el arranque en Render. */
export const USUARIO_APLICACION_RENDER = 'corexa_app';

/**
 * En Render solo existe la URL del dueño de la base (DATABASE_MIGRATION_URL). La de la aplicación
 * es la misma con el rol `corexa_app` y la clave de DATABASE_APP_PASSWORD.
 */
export function urlAplicacionDesde(env: NodeJS.ProcessEnv): string | undefined {
  const { DATABASE_MIGRATION_URL: migraciones, DATABASE_APP_PASSWORD: clave } = env;
  if (!migraciones || !clave || !URL.canParse(migraciones)) return undefined;
  const url = new URL(migraciones);
  url.username = USUARIO_APLICACION_RENDER;
  // El setter de URL deja "%" sin codificar; pg decodifica la clave con decodeURIComponent.
  url.password = encodeURIComponent(clave);
  return url.toString();
}

/** Variables que solo sirven para arrancar (rol dueño y primera cuenta), nunca para atender. */
export const SECRETOS_DE_ARRANQUE = [
  'DATABASE_MIGRATION_URL',
  'DATABASE_APP_PASSWORD',
  'SUPERADMIN_EMAIL',
  'SUPERADMIN_PASSWORD_INICIAL',
  'SUPERADMIN_NOMBRE',
] as const;

/**
 * Se llama apenas se lee la configuración: así una fuga de `process.env` (un log, un error
 * serializado) no entrega la credencial del dueño de la base, que puede saltarse RLS.
 */
export function limpiarSecretosDeArranque(env: NodeJS.ProcessEnv = process.env): void {
  for (const variable of SECRETOS_DE_ARRANQUE) Reflect.deleteProperty(env, variable);
}

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquemaEnv.safeParse({
    ...env,
    DATABASE_URL: env.DATABASE_URL ?? urlAplicacionDesde(env),
  });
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
