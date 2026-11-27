/** Variables mínimas para construir la configuración en tests. Ningún valor es real. */
export const CONFIG_MINIMA = {
  DATABASE_URL: 'postgresql://usuario:clave@127.0.0.1:5433/sin_uso',
  JWT_ACCESS_SECRET: 'secreto-de-prueba-con-al-menos-32-caracteres',
  CORS_ORIGINS: 'https://panel.example.com',
} as const;

export const ORIGEN_PANEL = CONFIG_MINIMA.CORS_ORIGINS;
