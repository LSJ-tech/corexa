import { describe, expect, it } from 'vitest';
import {
  cargarConfig,
  ErrorConfiguracion,
  limpiarSecretosDeArranque,
} from '../../src/config/env.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';

describe('cargarConfig', () => {
  it('exige la base de datos y el secreto del JWT, y nombra lo que falta', () => {
    expect(() => cargarConfig({})).toThrow(ErrorConfiguracion);
    expect(() => cargarConfig({})).toThrow(/DATABASE_URL/);
    expect(() => cargarConfig({})).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('usa valores por defecto seguros para el resto', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, CORS_ORIGINS: undefined })).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      LOG_LEVEL: 'info',
      ACCESS_TOKEN_TTL: 900,
      REFRESH_TOKEN_TTL: 604_800,
      CORS_ORIGINS: ['http://localhost:3000'],
      TRUST_PROXY: 0,
    });
  });

  it('convierte PORT a número', () => {
    expect(cargarConfig({ ...CONFIG_MINIMA, PORT: '8080' }).PORT).toBe(8080);
  });

  it.each([['0'], ['70000'], ['abc'], ['']])(
    'rechaza PORT=%j con un mensaje que nombra la variable',
    (valor) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, PORT: valor })).toThrow(/PORT/);
    },
  );

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'produccion' })).toThrow(/NODE_ENV/);
  });

  it('rechaza un secreto de JWT corto', () => {
    expect(() => cargarConfig({ ...CONFIG_MINIMA, JWT_ACCESS_SECRET: 'corto' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rechaza una DATABASE_URL que no es de PostgreSQL', () => {
    expect(() =>
      cargarConfig({ ...CONFIG_MINIMA, DATABASE_URL: 'mysql://u:c@localhost/base' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('lee varios orígenes CORS separados por coma', () => {
    expect(
      cargarConfig({
        ...CONFIG_MINIMA,
        CORS_ORIGINS: 'https://app.example.com, https://otro.example.com',
      }).CORS_ORIGINS,
    ).toEqual(['https://app.example.com', 'https://otro.example.com']);
  });

  it.each([['https://app.example.com/'], ['https://app.example.com/panel'], ['no-es-url']])(
    'rechaza el origen %j',
    (origen) => {
      expect(() => cargarConfig({ ...CONFIG_MINIMA, CORS_ORIGINS: origen })).toThrow(
        /CORS_ORIGINS/,
      );
    },
  );

  it('en producción exige orígenes https', () => {
    expect(() =>
      cargarConfig({
        ...CONFIG_MINIMA,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'http://app.example.com',
      }),
    ).toThrow(/https/);
    expect(cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'production' }).CORS_ORIGINS).toEqual([
      'https://panel.example.com',
    ]);
  });
});

describe('DATABASE_URL derivada (Render)', () => {
  const RENDER = {
    JWT_ACCESS_SECRET: CONFIG_MINIMA.JWT_ACCESS_SECRET,
    DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa',
    DATABASE_APP_PASSWORD: 'clave',
  };

  it('deriva DATABASE_URL desde la URL de migraciones con el rol de la aplicación', () => {
    expect(cargarConfig(RENDER).DATABASE_URL).toBe(
      'postgresql://corexa_app:clave@db.interno:5432/corexa',
    );
  });

  it('codifica la clave derivada para que pg la lea tal cual', () => {
    const clave = 'a+b/c=@:%?#';
    const url = new URL(cargarConfig({ ...RENDER, DATABASE_APP_PASSWORD: clave }).DATABASE_URL);
    // pg-connection-string lee la clave así.
    expect(decodeURIComponent(url.password)).toBe(clave);
    expect(url.hostname).toBe('db.interno');
  });

  it('DATABASE_URL explícita tiene prioridad', () => {
    expect(cargarConfig({ ...RENDER, DATABASE_URL: CONFIG_MINIMA.DATABASE_URL }).DATABASE_URL).toBe(
      CONFIG_MINIMA.DATABASE_URL,
    );
  });

  it('sin DATABASE_URL ni las dos variables de Render, nombra DATABASE_URL', () => {
    expect(() =>
      cargarConfig({ JWT_ACCESS_SECRET: RENDER.JWT_ACCESS_SECRET, DATABASE_APP_PASSWORD: 'clave' }),
    ).toThrow(/DATABASE_URL/);
  });
});

describe('limpiarSecretosDeArranque', () => {
  it('borra del entorno la URL del dueño y las claves de arranque, y deja lo demás', () => {
    const entorno: NodeJS.ProcessEnv = {
      DATABASE_MIGRATION_URL: 'postgresql://duenio:secreto@db.interno:5432/corexa',
      DATABASE_APP_PASSWORD: 'clave',
      SUPERADMIN_EMAIL: 'admin@example.com',
      SUPERADMIN_PASSWORD_INICIAL: 'clave-inicial',
      SUPERADMIN_NOMBRE: 'Superadmin',
      DATABASE_URL: CONFIG_MINIMA.DATABASE_URL,
      JWT_ACCESS_SECRET: CONFIG_MINIMA.JWT_ACCESS_SECRET,
    };
    limpiarSecretosDeArranque(entorno);
    expect(Object.keys(entorno).sort()).toEqual(['DATABASE_URL', 'JWT_ACCESS_SECRET']);
  });
});
