import { createHmac } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse as RespuestaInject } from 'fastify';
import { construirApp } from '../../src/app.js';
import type { ClienteBD } from '../../src/lib/db/index.js';
import { crearSegundoPlano } from '../../src/lib/segundo-plano.js';
import { cargarConfig, type Config } from '../../src/config/env.js';
import { hashearPassword } from '../../src/lib/password.js';
import { AUDIENCIA_TOKEN, EMISOR_TOKEN } from '../../src/plugins/autenticacion.js';
import { ProveedorWhatsappSimulado } from '../../src/modules/whatsapp/simulado.js';
import { conectarComoApp } from './bd.js';
import { canalesFake, type CanalesFake } from './canales.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA, ORIGEN_PANEL } from './config.js';
import { crearGimnasio, crearUsuario } from './fabricas.js';
import { PagosFake } from './pagos-fake.js';

export const PASSWORD_DE_PRUEBA = 'clave-de-prueba-larga';
export const COOKIE = 'corexa_rt';
export const COOKIE_SOPORTE = 'corexa_rt_soporte';

export interface AppDePrueba {
  app: FastifyInstance;
  config: Config;
  /** El cliente de la base que usa la aplicación: sirve para provocar fallas. */
  prisma: ClienteBD;
  lineasLog: string[];
  /** Canales simulados que usa la aplicación: aquí queda lo "enviado". */
  canales: CanalesFake;
  /** Proveedor de pagos simulado que usa la aplicación: nunca sale a internet. */
  pagos: PagosFake;
  /** Meta simulado que usa la aplicación: aquí queda lo "enviado" por WhatsApp. */
  whatsapp: ProveedorWhatsappSimulado;
  /** Espera lo que la aplicación dejó haciendo después de responder. */
  esperarSegundoPlano(): Promise<void>;
  cerrar(): Promise<void>;
}

/**
 * La aplicación completa contra la base de tests, con el rol de la aplicación (RLS).
 * `antesDeIniciar` permite registrar rutas de prueba antes de que la app arranque, y `variables`
 * agregar variables de entorno a las de prueba.
 */
export async function crearAppDePrueba(
  antesDeIniciar?: (app: FastifyInstance) => void,
  variables: Record<string, string> = {},
): Promise<AppDePrueba> {
  const bd = conectarComoApp();
  const config = cargarConfig({
    ...CONFIG_MINIMA,
    NODE_ENV: 'test',
    LOG_LEVEL: 'info',
    MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
    WHATSAPP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    ...variables,
  });
  const lineasLog: string[] = [];
  const canales = canalesFake();
  const pagos = new PagosFake();
  const whatsapp = new ProveedorWhatsappSimulado();
  const segundoPlano = crearSegundoPlano();
  const app = await construirApp({
    config,
    prisma: bd.prisma,
    canales,
    // Como la fábrica real: apagado, no hay proveedor.
    proveedorPagos: config.PAGOS_MODO === 'apagado' ? null : pagos,
    proveedorWhatsapp: config.WHATSAPP_MODO === 'apagado' ? null : whatsapp,
    segundoPlano,
    destinoLogs: { write: (linea) => lineasLog.push(linea) },
  });
  antesDeIniciar?.(app);
  await app.ready();
  return {
    app,
    config,
    prisma: bd.prisma,
    lineasLog,
    canales,
    pagos,
    whatsapp,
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
  opciones: { rol?: 'admin' | 'staff' | 'entrenador'; debeCambiarPassword?: boolean } = {},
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

export function cookieSoporteDe(respuesta: RespuestaInject): string | undefined {
  return respuesta.cookies.find((c) => c.name === COOKIE_SOPORTE)?.value;
}

/** Una cookie vaciada por el servidor (borrada): el navegador la quita. */
export function cookieBorrada(respuesta: RespuestaInject, nombre: string): boolean {
  const cookie = respuesta.cookies.find((c) => c.name === nombre);
  return cookie !== undefined && cookie.value === '' && cookie.maxAge === 0;
}

/** El navegador con la cookie normal, la de soporte, ninguna o las dos. */
export function cabeceraDeCookies(cookies: {
  normal?: string;
  soporte?: string;
}): string | undefined {
  const partes = [
    ...(cookies.normal === undefined ? [] : [`${COOKIE}=${cookies.normal}`]),
    ...(cookies.soporte === undefined ? [] : [`${COOKIE_SOPORTE}=${cookies.soporte}`]),
  ];
  return partes.length === 0 ? undefined : partes.join('; ');
}

/** Un POST a una ruta de sesión con las cookies indicadas (y el Origin del panel). */
export function postConCookies(
  app: FastifyInstance,
  url: string,
  cookies: { normal?: string; soporte?: string },
  origen: string | null = ORIGEN_PANEL,
) {
  const cookie = cabeceraDeCookies(cookies);
  return app.inject({
    method: 'POST',
    url,
    remoteAddress: ipNueva(),
    headers: {
      ...(origen === null ? {} : { origin: origen }),
      ...(cookie === undefined ? {} : { cookie }),
    },
  });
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
