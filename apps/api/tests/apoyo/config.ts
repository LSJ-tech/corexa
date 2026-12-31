/** Variables mínimas para construir la configuración en tests. Ningún valor es real. */
export const CONFIG_MINIMA = {
  DATABASE_URL: 'postgresql://usuario:clave@127.0.0.1:5433/sin_uso',
  JWT_ACCESS_SECRET: 'secreto-de-prueba-con-al-menos-32-caracteres',
  CORS_ORIGINS: 'https://panel.example.com',
} as const;

/** Clave de cifrado de prueba: 32 bytes en base64. No protege nada real. */
export const CLAVE_CIFRADO_PRUEBA = Buffer.alloc(32, 7).toString('base64');

export const ORIGEN_PANEL = CONFIG_MINIMA.CORS_ORIGINS;

/** Con qué arma la tarea los enlaces de sus correos. */
export const ENLACES_PRUEBA = {
  APP_URL: 'https://panel.example.com',
  API_URL: 'https://api.example.com',
} as const;
