import { createHmac } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse as RespuestaInject } from 'fastify';
import { construirApp } from '../../src/app.js';
import { crearSegundoPlano } from '../../src/lib/segundo-plano.js';
import { cargarConfig, type Config } from '../../src/config/env.js';
import { hashearPassword } from '../../src/lib/password.js';
import { AUDIENCIA_TOKEN, EMISOR_TOKEN } from '../../src/plugins/autenticacion.js';
import { conectarComoApp } from './bd.js';
import { canalesFake, type CanalesFake } from './canales.js';
import { CONFIG_MINIMA, ORIGEN_PANEL } from './config.js';
import { crearGimnasio, crearUsuario } from './fabricas.js';

export const PASSWORD_DE_PRUEBA = 'clave-de-prueba-larga';
export const COOKIE = 'corexa_rt';

export interface AppDePrueba {
  app: FastifyInstance;
  config: Config;
  lineasLog: string[];
  /** Canales simulados que usa la aplicación: aquí queda lo "enviado". */
  canales: CanalesFake;
  /** Espera lo que la aplicación dejó haciendo después de responder. */
  esperarSegundoPlano(): Promise<void>;
  cerrar(): Promise<void>;
}

/**
 * La aplicación completa contra la base de tests, con el rol de la aplicación (RLS).
 * `antesDeIniciar` permite registrar rutas de prueba antes de que la app arranque.
 */
export async function crearAppDePrueba(
  antesDeIniciar?: (app: FastifyInstance) => void,
): Promise<AppDePrueba> {
  const bd = conectarComoApp();
  const config = cargarConfig({
    ...CONFIG_MINIMA,
    NODE_ENV: 'test',
    LOG_LEVEL: 'info',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  const lineasLog: string[] = [];
  const canales = canalesFake();
  const segundoPlano = crearSegundoPlano();
  const app = await construirApp({
    config,
    prisma: bd.prisma,
    canales,
    segundoPlano,
    destinoLogs: { write: (linea) => lineasLog.push(linea) },
  });
  antesDeIniciar?.(app);
  await app.ready();
  return {
    app,
    config,
    lineasLog,
    canales,
    esperarSegundoPlano: () => segundoPlano.esperar(),
    async cerrar() {
      await app.close();
      await bd.cerrar();
    },
  };
}

let ultimaIp = 0;
/** IP distinta por llamada, para que el límite por IP no mezcle tests. */
export function ipNueva(): string {
  ultimaIp += 1;
  return `10.20.${Math.floor(ultimaIp / 250)}.${(ultimaIp % 250) + 1}`;
}

type ClientePrisma = Parameters<typeof crearGimnasio>[0];

/** Crea un usuario con contraseña real (Argon2id) en un gimnasio nuevo. */
export async function crearUsuarioConPassword(
  prisma: ClientePrisma,
  opciones: { rol?: 'admin' | 'staff'; debeCambiarPassword?: boolean } = {},
) {
  const gimnasio = await crearGimnasio(prisma);
  const usuario = await crearUsuario(prisma, {
    gimnasioId: gimnasio.id,
    rol: opciones.rol ?? 'admin',
  });
  await prisma.usuario.update({
    where: { id: usuario.id },
    data: {
      passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA),
      debeCambiarPassword: opciones.debeCambiarPassword ?? false,
    },
  });
  return { gimnasio, usuario };
}

export function login(
  app: FastifyInstance,
  email: string,
  password = PASSWORD_DE_PRUEBA,
  ip = ipNueva(),
) {
  return app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    remoteAddress: ip,
    payload: { email, password },
  });
}

export function cookieDe(respuesta: RespuestaInject): string | undefined {
  return respuesta.cookies.find((c) => c.name === COOKIE)?.value;
}

export function refresh(
  app: FastifyInstance,
  cookie: string | undefined,
  origen: string | null = ORIGEN_PANEL,
) {
  return app.inject({
    method: 'POST',
    url: '/v1/auth/refresh',
    remoteAddress: ipNueva(),
    headers: {
      ...(origen === null ? {} : { origin: origen }),
      ...(cookie === undefined ? {} : { cookie: `${COOKIE}=${cookie}` }),
    },
  });
}

export function conToken(token: string) {
  return { authorization: `Bearer ${token}` };
}

export function accessTokenDe(respuesta: RespuestaInject): string {
  const cuerpo = respuesta.json<{ accessToken?: unknown }>();
  if (typeof cuerpo.accessToken !== 'string') throw new Error('La respuesta no trae accessToken.');
  return cuerpo.accessToken;
}

/** Firma un JWT a mano, para probar tokens alterados, sin algoritmo o expirados. */
export function firmarJwtManual(
  claims: Record<string, unknown>,
  secreto: string,
  algoritmo: 'HS256' | 'none' = 'HS256',
): string {
  const codificar = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');
  const encabezado = codificar({ alg: algoritmo, typ: 'JWT' });
  const cuerpo = codificar({ iss: EMISOR_TOKEN, aud: AUDIENCIA_TOKEN, ...claims });
  if (algoritmo === 'none') return `${encabezado}.${cuerpo}.`;
  const firma = createHmac('sha256', secreto).update(`${encabezado}.${cuerpo}`).digest('base64url');
  return `${encabezado}.${cuerpo}.${firma}`;
}
