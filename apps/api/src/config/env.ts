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

/** Direcciones separadas por coma, en minúsculas. */
const esquemaCorreos = z
  .string()
  .transform((valor) =>
    valor
      .split(',')
      .map((correo) => correo.trim().toLowerCase())
      .filter((correo) => correo !== ''),
  )
  .pipe(
    z
      .array(z.email({ error: 'cada elemento debe ser una dirección de correo' }))
      .min(1, { error: 'debe tener al menos una dirección' }),
  );

function esUrlDelPanel(valor: string): boolean {
  if (!URL.canParse(valor)) return false;
  const url = new URL(valor);
  return ['http:', 'https:'].includes(url.protocol) && url.search === '' && url.hash === '';
}

/** Dirección pública del panel, sin "/" final: con ella se arman los enlaces de los correos. */
const esquemaUrlPanel = z
  .string()
  .refine(esUrlDelPanel, { error: 'debe ser una URL http(s) sin "?" ni "#"', abort: true })
  .transform((valor) => new URL(valor).href.replace(/\/$/, ''));

function esOrigenWeb(valor: string): boolean {
  if (!URL.canParse(valor)) return false;
  const url = new URL(valor);
  return ['http:', 'https:'].includes(url.protocol) && url.origin === valor;
}

/** Qué exige cada canal en modo `real`. */
const VARIABLES_REALES = {
  CORREO_MODO: ['RESEND_API_KEY', 'CORREO_REMITENTE'],
  WHATSAPP_MODO: [
    'WHATSAPP_API_VERSION',
    'META_APP_ID',
    'META_APP_SECRET',
    'WHATSAPP_AVISOS_CLAVE',
    'WHATSAPP_CLAVE_CIFRADO',
  ],
  PUSH_MODO: ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_CONTACTO'],
  PAGOS_MODO: ['MP_CLIENT_ID', 'MP_CLIENT_SECRET', 'MP_CLAVE_CIFRADO'],
} as const;

/** Variables de mensajería y de cobro en línea: un valor vacío equivale a no definirlas. */
const VARIABLES_OPCIONALES = [
  ...Object.keys(VARIABLES_REALES),
  ...Object.values(VARIABLES_REALES).flat(),
  'CORREO_SOLO_A',
  'APP_URL',
  'API_URL',
  'MP_WEBHOOK_SECRET',
  'CONECTAR_URL',
];

/** Un canal en modo `real` exige todas sus variables, y en tests nunca se permite. */
function validarModosReales(
  env: Record<string, unknown>,
  problema: (variable: string, mensaje: string) => void,
): void {
  for (const modo of ['CORREO_MODO', 'WHATSAPP_MODO', 'PUSH_MODO', 'PAGOS_MODO'] as const) {
    if (env[modo] !== 'real') continue;
    if (env.NODE_ENV === 'test') problema(modo, 'en tests nunca se usan servicios reales');
    for (const variable of VARIABLES_REALES[modo]) {
      if (env[variable] === undefined) problema(variable, `es obligatoria con ${modo}=real`);
    }
  }
}

/** Clave de 32 bytes en base64 (AES-256). El mensaje nunca repite el valor. */
const esquemaClaveCifrado = z.string().refine(
  (valor) => {
    const bytes = Buffer.from(valor, 'base64');
    return bytes.length === 32 && bytes.toString('base64') === valor;
  },
  { error: 'debe ser una clave de 32 bytes en base64' },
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
    /**
     * Cabecera en que el borde de la red entrega la IP real del cliente; por ella se cuentan
     * los límites. Solo se define si todo el tráfico pasa por ese borde (Render:
     * cf-connecting-ip), porque de otro modo cualquiera podría inventarla.
     */
    IP_CLIENTE_CABECERA: z
      .string()
      .regex(/^[a-z0-9-]+$/, { error: 'nombre de cabecera en minúsculas' })
      .optional(),
    /** Multiplica los límites por IP, para los E2E. Solo con NODE_ENV=test. */
    FACTOR_LIMITES_AUTH: z.coerce.number().int().min(1).max(100).default(1),

    /** Si falta, es el primer origen de CORS_ORIGINS (el panel). */
    APP_URL: esquemaUrlPanel.optional(),
    /**
     * Dirección pública de esta API, sin "/" final: con ella se arma la URL a la que Mercado Pago
     * avisa los pagos. Si falta, es la local (`http://localhost:<PORT>`); con PAGOS_MODO=real en
     * producción es obligatoria.
     */
    API_URL: esquemaUrlPanel.optional(),

    /** `fake` (por defecto) no envía nada; `real` solo si se pide. */
    CORREO_MODO: z.enum(['fake', 'real']).optional(),
    RESEND_API_KEY: z.string().optional(),
    CORREO_REMITENTE: z
      .string()
      .includes('@', { error: 'debe ser "Nombre <correo@dominio>" o una dirección' })
      .optional(),
    /** Si está definida, solo salen correos a estas direcciones. */
    CORREO_SOLO_A: esquemaCorreos.optional(),

    /** Por defecto `fake`, y `apagado` en producción. */
    WHATSAPP_MODO: z.enum(['fake', 'real', 'apagado']).optional(),
    WHATSAPP_API_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/, { error: 'debe tener la forma "v23.0"' })
      .optional(),
    /** Aplicación de Meta de Corexa. El secreto vive solo en la API y la tarea diaria. */
    META_APP_ID: z.string().regex(/^\d+$/, { error: 'solo dígitos' }).optional(),
    META_APP_SECRET: z.string().optional(),
    /** La que Meta repite al verificar la dirección de sus avisos. */
    WHATSAPP_AVISOS_CLAVE: z.string().optional(),
    /** Cifra la clave de WhatsApp de cada gimnasio: 32 bytes aleatorios en base64. */
    WHATSAPP_CLAVE_CIFRADO: esquemaClaveCifrado.optional(),

    /** La página aparte que abre la ventana de Meta para conectar el WhatsApp de un gimnasio. */
    CONECTAR_URL: z
      .string()
      .refine(esOrigenWeb, { error: 'debe ser solo el origen (https://dominio), sin ruta ni "/"' })
      .default('https://conectar.corexa.cl'),

    /** Avisos al celular (Web Push). Por defecto `fake`, y `apagado` en producción. */
    PUSH_MODO: z.enum(['fake', 'real', 'apagado']).optional(),
    VAPID_PUBLIC_KEY: z.string().optional(),
    /** Secreto: solo vive en el entorno de la API; nunca en el repositorio, los logs ni el panel. */
    VAPID_PRIVATE_KEY: z.string().optional(),
    /** A quién contactan los servicios de push si algo falla: "mailto:..." o "https://...". */
    VAPID_CONTACTO: z
      .string()
      .regex(/^(mailto:|https:\/\/)\S+$/, { error: 'debe empezar con "mailto:" o "https://"' })
      .optional(),

    /** Cobro en línea con Mercado Pago. Por defecto `fake`, y `apagado` en producción. */
    PAGOS_MODO: z.enum(['fake', 'real', 'apagado']).optional(),
    /** Datos de la aplicación de Mercado Pago de Corexa (OAuth). El secreto vive solo en la API. */
    MP_CLIENT_ID: z.string().optional(),
    MP_CLIENT_SECRET: z.string().optional(),
    /** Cifra los tokens de cada gimnasio en la base. Genérala con 32 bytes aleatorios en base64. */
    MP_CLAVE_CIFRADO: esquemaClaveCifrado.optional(),
    /** Firma de los avisos de Mercado Pago. Opcional: sin ella igual se consulta cada pago. */
    MP_WEBHOOK_SECRET: z.string().optional(),
  })
  .superRefine((env, contexto) => {
    const problema = (variable: string, message: string) => {
      contexto.addIssue({ code: 'custom', path: [variable], message });
    };

    validarModosReales(env, problema);

    if (env.FACTOR_LIMITES_AUTH !== 1 && env.NODE_ENV !== 'test') {
      problema('FACTOR_LIMITES_AUTH', 'solo se permite con NODE_ENV=test');
    }

    if (env.NODE_ENV !== 'production') return;
    // Un WhatsApp simulado daría por enviados avisos que nadie recibe.
    if (env.WHATSAPP_MODO === 'fake') {
      problema('WHATSAPP_MODO', 'en producción no se simula WhatsApp: usa "apagado" o "real"');
    }
    // Un cobro simulado daría por pagadas mensualidades que nadie pagó.
    if (env.PAGOS_MODO === 'fake') {
      problema('PAGOS_MODO', 'en producción no se simulan cobros: usa "apagado" o "real"');
    }
    if (env.PAGOS_MODO === 'real' && env.API_URL === undefined) {
      problema('API_URL', 'es obligatoria con PAGOS_MODO=real: Mercado Pago avisa los pagos ahí');
    }
    if (env.API_URL !== undefined && !env.API_URL.startsWith('https://')) {
      problema('API_URL', 'en producción debe usar https://');
    }
    if (env.APP_URL !== undefined && !env.APP_URL.startsWith('https://')) {
      problema('APP_URL', 'en producción debe usar https://');
    }
    if (!env.CONECTAR_URL.startsWith('https://')) {
      problema('CONECTAR_URL', 'en producción debe usar https://');
    }
    if (env.CORS_ORIGINS.some((origen) => !origen.startsWith('https://'))) {
      problema('CORS_ORIGINS', 'en producción todos los orígenes deben usar https://');
    }
  })
  .transform((env) => ({
    ...env,
    CORREO_MODO: env.CORREO_MODO ?? 'fake',
    // En producción el simulado no se permite: sin configurar, queda apagado.
    WHATSAPP_MODO: env.WHATSAPP_MODO ?? (env.NODE_ENV === 'production' ? 'apagado' : 'fake'),
    // Un push simulado en producción no llegaría a nadie: se apaga hasta que se configure.
    PUSH_MODO: env.PUSH_MODO ?? (env.NODE_ENV === 'production' ? 'apagado' : 'fake'),
    // Un cobro simulado en producción no movería plata de verdad: se apaga hasta que se configure.
    PAGOS_MODO: env.PAGOS_MODO ?? (env.NODE_ENV === 'production' ? 'apagado' : 'fake'),
    // CORS_ORIGINS tiene al menos un origen, y en producción todos son https.
    APP_URL: env.APP_URL ?? env.CORS_ORIGINS[0] ?? 'http://localhost:3000',
    API_URL: env.API_URL ?? `http://localhost:${String(env.PORT)}`,
  }));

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

/**
 * Configuraciones de correo que arrancan igual pero conviene ver en el log. Sin direcciones:
 * los logs no guardan datos personales.
 */
export function advertenciasDeMensajeria(config: Config): string[] {
  if (config.NODE_ENV === 'production' && config.CORREO_MODO === 'fake') {
    return [
      'CORREO_MODO=fake en producción: no sale ningún correo (ni el de recuperación de ' +
        'contraseña) y los avisos quedan registrados como enviados.',
    ];
  }
  if (config.CORREO_MODO === 'real' && config.CORREO_SOLO_A === undefined) {
    return [
      'CORREO_MODO=real sin CORREO_SOLO_A: se envía correo a cualquier dirección registrada.',
    ];
  }
  return [];
}

function sinOpcionalesVacias(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copia = { ...env };
  for (const variable of VARIABLES_OPCIONALES) {
    if (copia[variable]?.trim() === '') Reflect.deleteProperty(copia, variable);
  }
  return copia;
}

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquemaEnv.safeParse({
    ...sinOpcionalesVacias(env),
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
