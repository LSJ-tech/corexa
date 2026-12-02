import { randomUUID } from 'node:crypto';
import type { RespuestaSesion } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  cabeceraDeCookies,
  conToken,
  cookieBorrada,
  cookieDe,
  cookieSoporteDe,
  COOKIE,
  COOKIE_SOPORTE,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  postConCookies,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { hashDeToken } from '../../../src/modules/auth/sesion-http.js';

/**
 * Salir del soporte vuelve a la sesión del superadmin (diseño 2026-12-03). La sesión de soporte va
 * en su propia cookie y la del superadmin se conserva en la suya; una cookie de soporte sola
 * nunca da una sesión de superadmin.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let superadmin: { id: string; email: string };

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const creado = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadmin = await migrador.prisma.usuario.update({
    where: { id: creado.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

type Cookies = { normal?: string; soporte?: string };

async function entrarComoSuperadmin() {
  const respuesta = await login(prueba.app, superadmin.email);
  expect(respuesta.statusCode).toBe(200);
  return { cookie: cookieDe(respuesta) ?? '', token: accessTokenDe(respuesta) };
}

async function nuevoGimnasio() {
  const { gimnasio } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  return gimnasio.id;
}

/** Entra a soporte con la sesión del superadmin; las cookies son las que ya tenía el navegador. */
async function entrarASoporte(gimnasioId: string, token: string, cookies: Cookies = {}) {
  const cookie = cabeceraDeCookies(cookies);
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: `/v1/auth/soporte/${gimnasioId}`,
    headers: { ...conToken(token), ...(cookie === undefined ? {} : { cookie }) },
  });
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return {
    respuesta,
    cookie: cookieSoporteDe(respuesta) ?? '',
    token: accessTokenDe(respuesta),
    sesion: respuesta.json<RespuestaSesion>(),
  };
}

const renovar = (cookies: Cookies) => postConCookies(prueba.app, '/v1/auth/refresh', cookies);
const salir = (cookies: Cookies, origen?: string | null) =>
  postConCookies(prueba.app, '/v1/auth/soporte/salir', cookies, origen);
const salirDeTodo = (cookies: Cookies) => postConCookies(prueba.app, '/v1/auth/logout', cookies);
const ver = (token: string) =>
  prueba.app.inject({ method: 'GET', url: '/v1/auth/yo', headers: conToken(token) });

describe('entrar a soporte', () => {
  it('deja la sesión del superadmin como estaba y abre la de soporte en su propia cookie', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);

    expect(soporte.sesion.usuario).toMatchObject({ rol: 'admin', soporte: true });
    expect(soporte.cookie).not.toBe('');
    // No toca la cookie del superadmin: sigue sirviendo.
    expect(cookieDe(soporte.respuesta)).toBeUndefined();
    const vuelta = await renovar({ normal });
    expect(vuelta.statusCode).toBe(200);
    expect(vuelta.json<RespuestaSesion>().usuario).toMatchObject({
      rol: 'superadmin',
      soporte: false,
    });
  });

  it('con las dos cookies, el navegador sigue en soporte', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);
    const respuesta = await renovar({ normal, soporte: soporte.cookie });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<RespuestaSesion>().usuario.soporte).toBe(true);
    // Rota la cookie de soporte y no toca la normal.
    expect(cookieSoporteDe(respuesta)).toBeDefined();
    expect(cookieDe(respuesta)).toBeUndefined();
  });

  it('entrar a otro gimnasio reemplaza la sesión de soporte anterior', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const primera = await entrarASoporte(await nuevoGimnasio(), token);
    const segunda = await entrarASoporte(await nuevoGimnasio(), token, {
      normal,
      soporte: primera.cookie,
    });

    expect((await renovar({ soporte: primera.cookie })).statusCode).toBe(401);
    expect((await renovar({ soporte: segunda.cookie })).statusCode).toBe(200);
  });
});

describe('salir del soporte', () => {
  it('cierra solo la de soporte y deja la del superadmin', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);

    const respuesta = await salir({ normal, soporte: soporte.cookie });
    expect(respuesta.statusCode).toBe(204);
    expect(cookieBorrada(respuesta, COOKIE_SOPORTE)).toBe(true);
    expect(cookieBorrada(respuesta, COOKIE)).toBe(false);

    // La sesión de soporte ya no sirve, ni su cookie ni su access token.
    expect((await renovar({ soporte: soporte.cookie })).statusCode).toBe(401);
    expect((await ver(soporte.token)).statusCode).toBe(401);
    // La del superadmin sigue y es la que se recupera.
    const vuelta = await renovar({ normal });
    expect(vuelta.statusCode).toBe(200);
    expect(vuelta.json<RespuestaSesion>().usuario.rol).toBe('superadmin');
    expect((await ver(token)).statusCode).toBe(200);
  });

  it('con la cookie de soporte sola no se llega a superadmin, ni de ninguna otra forma', async () => {
    const { token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);

    const sola = await renovar({ soporte: soporte.cookie });
    expect(sola.json<RespuestaSesion>().usuario).toMatchObject({ rol: 'admin', soporte: true });

    // Con la cookie que quedó vigente tras renovar (la anterior ya rotó).
    const vigente = cookieSoporteDe(sola) ?? '';
    const respuesta = await salir({ soporte: vigente });
    expect(respuesta.statusCode).toBe(204);
    expect(respuesta.body).toBe('');
    expect(cookieDe(respuesta)).toBeUndefined();
    expect((await renovar({ soporte: vigente })).statusCode).toBe(401);
  });

  it('exige el Origin del panel', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);
    expect((await salir({ normal, soporte: soporte.cookie }, null)).statusCode).toBe(403);
    expect(
      (await salir({ normal, soporte: soporte.cookie }, 'https://otro.example')).statusCode,
    ).toBe(403);
    // Sigue abierta.
    expect((await renovar({ soporte: soporte.cookie })).statusCode).toBe(200);
  });

  it('sin ninguna cookie no falla', async () => {
    expect((await salir({})).statusCode).toBe(204);
  });

  it('cierra también una sesión de soporte que quedó en la cookie normal (abierta antes del cambio)', async () => {
    const { token } = await entrarComoSuperadmin();
    const { sesion } = await entrarASoporte(await nuevoGimnasio(), token);
    const antiguo = `antiguo-${randomUUID()}`;
    await migrador.prisma.sesion.create({
      data: {
        usuarioId: sesion.usuario.id,
        familiaId: randomUUID(),
        refreshTokenHash: hashDeToken(antiguo),
        expiraEn: new Date(Date.now() + 3_600_000),
      },
    });
    expect((await salir({ normal: antiguo })).statusCode).toBe(204);
    expect((await renovar({ normal: antiguo })).statusCode).toBe(401);
  });

  it('no cierra la sesión normal de un usuario que no es de soporte', async () => {
    const { cookie: normal } = await entrarComoSuperadmin();
    expect((await salir({ normal })).statusCode).toBe(204);
    expect((await renovar({ normal })).statusCode).toBe(200);
  });
});

describe('cerrar sesión y volver a ingresar', () => {
  it('cerrar sesión cierra las dos', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);

    const respuesta = await salirDeTodo({ normal, soporte: soporte.cookie });
    expect(respuesta.statusCode).toBe(204);
    expect(cookieBorrada(respuesta, COOKIE)).toBe(true);
    expect(cookieBorrada(respuesta, COOKIE_SOPORTE)).toBe(true);
    expect((await renovar({ normal })).statusCode).toBe(401);
    expect((await renovar({ soporte: soporte.cookie })).statusCode).toBe(401);
  });

  it('ingresar como otro usuario deja sin efecto la sesión de soporte que quedó abierta', async () => {
    const { token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);
    const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      remoteAddress: ipNueva(),
      headers: { cookie: cabeceraDeCookies({ soporte: soporte.cookie }) ?? '' },
      payload: { email: usuario.email, password: PASSWORD_DE_PRUEBA },
    });
    expect(respuesta.statusCode).toBe(200);
    expect(cookieBorrada(respuesta, COOKIE_SOPORTE)).toBe(true);
    expect((await renovar({ soporte: soporte.cookie })).statusCode).toBe(401);
    // Y lo que sigue es la sesión nueva, no la de soporte.
    const nueva = await renovar({ normal: cookieDe(respuesta) ?? '' });
    expect(nueva.json<RespuestaSesion>().usuario.id).toBe(usuario.id);
  });

  it('si la sesión de soporte venció, se sigue con la del superadmin', async () => {
    const { cookie: normal, token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);
    await migrador.prisma.sesion.updateMany({
      where: { usuarioId: soporte.sesion.usuario.id },
      data: { expiraEn: new Date(Date.now() - 1000) },
    });

    const respuesta = await renovar({ normal, soporte: soporte.cookie });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<RespuestaSesion>().usuario.rol).toBe('superadmin');
    expect(cookieBorrada(respuesta, COOKIE_SOPORTE)).toBe(true);
  });

  it('si la de soporte venció y no hay otra sesión, responde 401', async () => {
    const { token } = await entrarComoSuperadmin();
    const soporte = await entrarASoporte(await nuevoGimnasio(), token);
    await migrador.prisma.sesion.updateMany({
      where: { usuarioId: soporte.sesion.usuario.id },
      data: { expiraEn: new Date(Date.now() - 1000) },
    });
    expect((await renovar({ soporte: soporte.cookie })).statusCode).toBe(401);
  });
});
