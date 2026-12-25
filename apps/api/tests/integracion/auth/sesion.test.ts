import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, CODIGOS_ERROR } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { CONFIG_MINIMA, ORIGEN_PANEL } from '../../apoyo/config.js';
import {
  accessTokenDe,
  conToken,
  COOKIE,
  cookieBorrada,
  cookieDe,
  crearAppDePrueba,
  crearUsuarioConPassword,
  firmarJwtManual,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  refresh,
  type AppDePrueba,
} from '../../apoyo/app.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba((app) => {
    // Ruta de prueba protegida que NO admite contraseña temporal.
    app.get('/v1/prueba/protegida', () => ({ ok: true }));
  });
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const yo = (token: string) =>
  prueba.app.inject({ method: 'GET', url: '/v1/auth/yo', headers: conToken(token) });

describe('login', () => {
  it('entrega access token, cookie segura y los datos del usuario', async () => {
    const { usuario, gimnasio } = await crearUsuarioConPassword(migrador.prisma);
    const respuesta = await login(prueba.app, usuario.email);

    expect(respuesta.statusCode).toBe(200);
    const cuerpo = respuesta.json<Record<string, unknown>>();
    expect(cuerpo).toMatchObject({
      accessToken: expect.any(String) as string,
      expiraEn: expect.any(String) as string,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        rol: 'admin',
        debeCambiarPassword: false,
        gimnasio: { id: gimnasio.id, nombre: gimnasio.nombre },
      },
    });
    expect(Object.keys(cuerpo).sort()).toEqual(['accessToken', 'expiraEn', 'usuario']);
    expect(respuesta.body).not.toContain('argon2');

    const cookie = respuesta.cookies.find((c) => c.name === 'corexa_rt');
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Strict',
      path: '/v1/auth',
      maxAge: prueba.config.REFRESH_TOKEN_TTL,
    });
  });

  it.each([
    { campo: 'listaRescate', funcion: 'la lista de rescate' },
    { campo: 'actualizarDatos', funcion: '"Actualiza tus datos"' },
  ] as const)(
    'la sesión dice si el gimnasio tiene $funcion, al entrar y al renovar',
    async ({ campo }) => {
      const { usuario, gimnasio } = await crearUsuarioConPassword(migrador.prisma);
      const entrada = await login(prueba.app, usuario.email);
      expect(entrada.json()).toMatchObject({ usuario: { gimnasio: { [campo]: false } } });

      await migrador.prisma.gimnasio.update({
        where: { id: gimnasio.id },
        data: { [campo]: true },
      });

      const renovada = await refresh(prueba.app, cookieDe(entrada));
      expect(renovada.json()).toMatchObject({ usuario: { gimnasio: { [campo]: true } } });
      const otraEntrada = await login(prueba.app, usuario.email);
      expect(otraEntrada.json()).toMatchObject({ usuario: { gimnasio: { [campo]: true } } });
    },
  );

  it('acepta el correo con mayúsculas y espacios', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const respuesta = await login(prueba.app, `  ${usuario.email.toUpperCase()}  `);
    expect(respuesta.statusCode).toBe(200);
  });

  it('responde exactamente igual con contraseña incorrecta y con un correo inexistente', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const malaClave = await login(prueba.app, usuario.email, 'otra-clave-cualquiera');
    const sinCuenta = await login(prueba.app, 'nadie@example.com', 'otra-clave-cualquiera');

    expect(malaClave.statusCode).toBe(401);
    expect(sinCuenta.statusCode).toBe(401);
    expect(malaClave.json()).toEqual(sinCuenta.json());
    expect(malaClave.json()).toEqual({
      error: { codigo: CODIGOS_ERROR.NO_AUTENTICADO, mensaje: 'Correo o contraseña incorrectos.' },
    });
  });

  it('un usuario desactivado o de un gimnasio desactivado no puede entrar', async () => {
    const inactivo = await crearUsuarioConPassword(migrador.prisma);
    await migrador.prisma.usuario.update({
      where: { id: inactivo.usuario.id },
      data: { activo: false },
    });
    const gimnasioInactivo = await crearUsuarioConPassword(migrador.prisma);
    await migrador.prisma.gimnasio.update({
      where: { id: gimnasioInactivo.gimnasio.id },
      data: { activo: false },
    });

    for (const { usuario } of [inactivo, gimnasioInactivo]) {
      const respuesta = await login(prueba.app, usuario.email);
      expect(respuesta.statusCode).toBe(401);
      expect(respuesta.json()).toMatchObject({
        error: { mensaje: 'Correo o contraseña incorrectos.' },
      });
    }
  });

  it('rechaza campos que no corresponden, como un gimnasio', async () => {
    const { usuario, gimnasio } = await crearUsuarioConPassword(migrador.prisma);
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      remoteAddress: ipNueva(),
      payload: { email: usuario.email, password: PASSWORD_DE_PRUEBA, gimnasioId: gimnasio.id },
    });
    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.VALIDACION } });
  });

  it('bloquea la cuenta 15 minutos tras 5 fallos, lo audita y la libera al vencer el bloqueo', async () => {
    const { usuario, gimnasio } = await crearUsuarioConPassword(migrador.prisma);
    for (let i = 0; i < 5; i++) {
      expect((await login(prueba.app, usuario.email, 'clave-equivocada')).statusCode).toBe(401);
    }

    // Bloqueada: ni con la contraseña correcta, y con el mismo mensaje.
    const bloqueada = await login(prueba.app, usuario.email);
    expect(bloqueada.statusCode).toBe(401);
    expect(bloqueada.json()).toMatchObject({
      error: { mensaje: 'Correo o contraseña incorrectos.' },
    });

    const enBase = await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } });
    expect(enBase.bloqueadoHasta?.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { usuarioId: usuario.id, accion: ACCIONES_AUDITORIA.LOGIN_FALLIDO_REPETIDO },
    });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]?.gimnasioId).toBe(gimnasio.id);

    // Al vencer el bloqueo vuelve a poder entrar.
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: { bloqueadoHasta: new Date(Date.now() - 1000) },
    });
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(200);
  });

  it('un login correcto reinicia el contador de intentos fallidos', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    for (let i = 0; i < 3; i++) await login(prueba.app, usuario.email, 'clave-equivocada');
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(200);
    const enBase = await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } });
    expect(enBase).toMatchObject({ intentosFallidos: 0, bloqueadoHasta: null });
    expect(enBase.ultimoLogin).not.toBeNull();
  });

  it('limita los intentos de login por IP (429)', async () => {
    const otra = await crearAppDePrueba();
    try {
      const ip = '10.99.0.1';
      for (let i = 0; i < 10; i++) {
        expect((await login(otra.app, `nadie${i}@example.com`, 'x', ip)).statusCode).toBe(401);
      }
      const limitada = await login(otra.app, 'nadie@example.com', 'x', ip);
      expect(limitada.statusCode).toBe(429);
      expect(limitada.headers['x-ratelimit-limit']).toBe('10');
      expect(limitada.json()).toMatchObject({
        error: { codigo: CODIGOS_ERROR.DEMASIADAS_SOLICITUDES },
      });
    } finally {
      await otra.cerrar();
    }
  });
});

describe('access token', () => {
  it('permite usar las rutas protegidas', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = accessTokenDe(await login(prueba.app, usuario.email));
    const respuesta = await yo(token);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toMatchObject({ usuario: { id: usuario.id } });
  });

  it('rechaza requests sin token, con token alterado, sin algoritmo, expirado o de otra audiencia', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const valido = accessTokenDe(await login(prueba.app, usuario.email));
    const [, cuerpo = ''] = valido.split('.');
    const claims = JSON.parse(Buffer.from(cuerpo, 'base64url').toString()) as Record<
      string,
      unknown
    >;
    const ahora = Math.floor(Date.now() / 1000);
    const secreto = CONFIG_MINIMA.JWT_ACCESS_SECRET;

    const invalidos = [
      'no-es-un-jwt',
      `${valido}x`,
      firmarJwtManual(
        { ...claims, rol: 'superadmin', gid: null },
        'otro-secreto-cualquiera-de-32-chars',
      ),
      firmarJwtManual(claims, secreto, 'none'),
      firmarJwtManual({ ...claims, iat: ahora - 7200, exp: ahora - 3600 }, secreto),
      firmarJwtManual({ ...claims, aud: 'otra-aplicacion', exp: ahora + 600 }, secreto),
      firmarJwtManual({ ...claims, gid: randomUUID(), exp: ahora + 600 }, secreto),
    ];

    expect((await prueba.app.inject({ method: 'GET', url: '/v1/auth/yo' })).statusCode).toBe(401);
    for (const token of invalidos) {
      const respuesta = await yo(token);
      expect(respuesta.statusCode, token.slice(0, 40)).toBe(401);
      expect(respuesta.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.NO_AUTENTICADO } });
    }
  });

  it('deja de servir de inmediato al cerrar sesión', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const respuesta = await login(prueba.app, usuario.email);
    const token = accessTokenDe(respuesta);
    expect((await yo(token)).statusCode).toBe(200);

    await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { origin: ORIGEN_PANEL, cookie: `corexa_rt=${cookieDe(respuesta) ?? ''}` },
    });
    expect((await yo(token)).statusCode).toBe(401);
  });

  it('deja de servir de inmediato si el usuario se desactiva', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = accessTokenDe(await login(prueba.app, usuario.email));
    await migrador.prisma.usuario.update({ where: { id: usuario.id }, data: { activo: false } });
    expect((await yo(token)).statusCode).toBe(401);
  });

  it('con contraseña temporal solo permite ver el perfil y cambiarla', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma, {
      debeCambiarPassword: true,
    });
    const respuesta = await login(prueba.app, usuario.email);
    expect(respuesta.json()).toMatchObject({ usuario: { debeCambiarPassword: true } });
    const token = accessTokenDe(respuesta);

    expect((await yo(token)).statusCode).toBe(200);
    const protegida = await prueba.app.inject({
      method: 'GET',
      url: '/v1/prueba/protegida',
      headers: conToken(token),
    });
    expect(protegida.statusCode).toBe(403);
    expect(protegida.json()).toMatchObject({
      error: { codigo: CODIGOS_ERROR.CAMBIO_PASSWORD_REQUERIDO },
    });
  });
});

describe('refresh', () => {
  it('rota el token: entrega uno nuevo y marca el anterior como reemplazado', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const primera = cookieDe(await login(prueba.app, usuario.email));
    const respuesta = await refresh(prueba.app, primera);

    expect(respuesta.statusCode).toBe(200);
    const segunda = cookieDe(respuesta);
    expect(segunda).toBeDefined();
    expect(segunda).not.toBe(primera);
    expect((await yo(accessTokenDe(respuesta))).statusCode).toBe(200);

    const sesiones = await migrador.prisma.sesion.findMany({
      where: { usuarioId: usuario.id },
      orderBy: { creadoEn: 'asc' },
    });
    expect(sesiones).toHaveLength(2);
    expect(sesiones[0]).toMatchObject({
      motivoRevocacion: 'rotacion',
      reemplazadaPorId: sesiones[1]?.id,
    });
    expect(sesiones[1]?.revocadaEn).toBeNull();
    expect(new Set(sesiones.map((s) => s.familiaId)).size).toBe(1);
  });

  it('reutilizar un token ya rotado revoca toda la familia y queda auditado', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const vieja = cookieDe(await login(prueba.app, usuario.email));
    const rotada = await refresh(prueba.app, vieja);
    const nueva = cookieDe(rotada);

    const reuso = await refresh(prueba.app, vieja);
    expect(reuso.statusCode).toBe(401);
    // La sesión legítima también queda revocada: el atacante y la víctima deben volver a entrar.
    expect((await refresh(prueba.app, nueva)).statusCode).toBe(401);
    expect((await yo(accessTokenDe(rotada))).statusCode).toBe(401);

    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { usuarioId: usuario.id, accion: ACCIONES_AUDITORIA.REUSO_REFRESH },
    });
    expect(auditoria).toHaveLength(1);
  });

  it('con dos renovaciones simultáneas del mismo token, solo una gana y la familia se revoca', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = cookieDe(await login(prueba.app, usuario.email));
    const respuestas = await Promise.all([refresh(prueba.app, token), refresh(prueba.app, token)]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 401]);
    const ganadora = respuestas.find((r) => r.statusCode === 200);
    expect((await refresh(prueba.app, ganadora ? cookieDe(ganadora) : undefined)).statusCode).toBe(
      401,
    );
  });

  it('exige un Origin permitido', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = cookieDe(await login(prueba.app, usuario.email));
    expect((await refresh(prueba.app, token, null)).statusCode).toBe(403);
    expect(
      (await refresh(prueba.app, token, 'https://sitio-malicioso.example.com')).statusCode,
    ).toBe(403);
    expect((await refresh(prueba.app, token)).statusCode).toBe(200);
  });

  it('sin cookie, con una cookie desconocida o con la sesión expirada responde 401', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    expect((await refresh(prueba.app, undefined)).statusCode).toBe(401);
    expect((await refresh(prueba.app, 'token-que-no-existe')).statusCode).toBe(401);

    const token = cookieDe(await login(prueba.app, usuario.email));
    await migrador.prisma.sesion.updateMany({
      where: { usuarioId: usuario.id },
      data: { expiraEn: new Date(Date.now() - 1000) },
    });
    expect((await refresh(prueba.app, token)).statusCode).toBe(401);
  });

  it('un usuario desactivado no puede renovar y su familia queda revocada', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = cookieDe(await login(prueba.app, usuario.email));
    await migrador.prisma.usuario.update({ where: { id: usuario.id }, data: { activo: false } });
    expect((await refresh(prueba.app, token)).statusCode).toBe(401);
    const vigentes = await migrador.prisma.sesion.count({
      where: { usuarioId: usuario.id, revocadaEn: null },
    });
    expect(vigentes).toBe(0);
  });

  it('limita las renovaciones por IP: 60 por minuto, y más solo en los tests', async () => {
    const limite = async ({ app }: AppDePrueba) =>
      (await refresh(app, undefined)).headers['x-ratelimit-limit'];
    expect(await limite(prueba)).toBe('60');

    // Los E2E recargan muchas páginas desde una sola IP: su factor también cubre esto.
    const conFactor = await crearAppDePrueba(undefined, { FACTOR_LIMITES_AUTH: '2' });
    try {
      expect(await limite(conFactor)).toBe('120');
    } finally {
      await conFactor.cerrar();
    }
  });
});

describe('logout', () => {
  it('revoca la sesión y borra la cookie; el token ya no sirve', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = cookieDe(await login(prueba.app, usuario.email));
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { origin: ORIGEN_PANEL, cookie: `corexa_rt=${token ?? ''}` },
    });

    expect(respuesta.statusCode).toBe(204);
    expect(respuesta.cookies.find((c) => c.name === 'corexa_rt')).toMatchObject({
      value: '',
      maxAge: 0,
    });
    expect((await refresh(prueba.app, token)).statusCode).toBe(401);
    // Un token de una sesión cerrada no es una reutilización: no genera alerta.
    const alertas = await migrador.prisma.auditoria.count({
      where: { usuarioId: usuario.id, accion: ACCIONES_AUDITORIA.REUSO_REFRESH },
    });
    expect(alertas).toBe(0);
  });

  it('sin cookie también responde 204', async () => {
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { origin: ORIGEN_PANEL },
    });
    expect(respuesta.statusCode).toBe(204);
  });
});

describe('cambiar contraseña', () => {
  const cambiar = (token: string, payload: Record<string, string>) =>
    prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/cambiar-password',
      headers: conToken(token),
      payload,
    });

  it('valida la contraseña actual y la nueva', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const token = accessTokenDe(await login(prueba.app, usuario.email));

    const malaActual = await cambiar(token, {
      passwordActual: 'no-es-esta',
      passwordNueva: 'clave-nueva-larga',
    });
    expect(malaActual.statusCode).toBe(400);
    expect(malaActual.json()).toMatchObject({ error: { detalles: [{ campo: 'passwordActual' }] } });

    const igual = await cambiar(token, {
      passwordActual: PASSWORD_DE_PRUEBA,
      passwordNueva: PASSWORD_DE_PRUEBA,
    });
    expect(igual.json()).toMatchObject({ error: { detalles: [{ campo: 'passwordNueva' }] } });

    const corta = await cambiar(token, {
      passwordActual: PASSWORD_DE_PRUEBA,
      passwordNueva: 'corta',
    });
    expect(corta.statusCode).toBe(400);
  });

  it('cambia la contraseña, quita la temporal, cierra las otras sesiones y mantiene la actual', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma, {
      debeCambiarPassword: true,
    });
    const actual = await login(prueba.app, usuario.email);
    const otroDispositivo = cookieDe(await login(prueba.app, usuario.email));
    const token = accessTokenDe(actual);

    const respuesta = await cambiar(token, {
      passwordActual: PASSWORD_DE_PRUEBA,
      passwordNueva: 'mi-clave-nueva-segura',
    });
    expect(respuesta.statusCode).toBe(204);

    expect((await yo(token)).json()).toMatchObject({ usuario: { debeCambiarPassword: false } });
    expect((await refresh(prueba.app, otroDispositivo)).statusCode).toBe(401);
    expect((await refresh(prueba.app, cookieDe(actual))).statusCode).toBe(200);
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(401);
    expect((await login(prueba.app, usuario.email, 'mi-clave-nueva-segura')).statusCode).toBe(200);

    const auditoria = await migrador.prisma.auditoria.count({
      where: { usuarioId: usuario.id, accion: ACCIONES_AUDITORIA.CAMBIO_PASSWORD },
    });
    expect(auditoria).toBe(1);
  });
});

describe('la cookie cuando falla la renovación', () => {
  it('un error interno no la borra, y la misma sirve después', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const cookie = cookieDe(await login(prueba.app, usuario.email));
    // La rotación va en una transacción: falla como si la base se hubiera caído.
    const falla = vi
      .spyOn(prueba.prisma, '$transaction')
      .mockRejectedValueOnce(new Error('sin conexión'));

    const respuesta = await refresh(prueba.app, cookie);
    falla.mockRestore();

    expect(respuesta.statusCode).toBe(500);
    expect(respuesta.cookies).toEqual([]);
    expect((await refresh(prueba.app, cookie)).statusCode).toBe(200);
  });

  it('una sesión que no sirve responde 401 y la borra', async () => {
    const respuesta = await refresh(prueba.app, 'token-que-no-existe');

    expect(respuesta.statusCode).toBe(401);
    expect(cookieBorrada(respuesta, COOKIE)).toBe(true);
  });
});

describe('capa HTTP', () => {
  it('/salud/lista confirma que la base de datos responde', async () => {
    const respuesta = await prueba.app.inject({ method: 'GET', url: '/salud/lista' });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ estado: 'ok' });
  });

  it('CORS solo autoriza los orígenes configurados', async () => {
    const preflight = (origen: string) =>
      prueba.app.inject({
        method: 'OPTIONS',
        url: '/v1/auth/login',
        headers: { origin: origen, 'access-control-request-method': 'POST' },
      });
    const permitido = await preflight(ORIGEN_PANEL);
    expect(permitido.headers['access-control-allow-origin']).toBe(ORIGEN_PANEL);
    expect(permitido.headers['access-control-allow-credentials']).toBe('true');
    const ajeno = await preflight('https://sitio-malicioso.example.com');
    expect(ajeno.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('responde con cabeceras de seguridad', async () => {
    const respuesta = await prueba.app.inject({ method: 'GET', url: '/salud' });
    expect(respuesta.headers['x-content-type-options']).toBe('nosniff');
    expect(respuesta.headers['strict-transport-security']).toBeDefined();
  });

  it('los logs no contienen contraseñas, tokens ni cookies', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    prueba.lineasLog.length = 0;
    const respuesta = await login(prueba.app, usuario.email);
    const cookie = cookieDe(respuesta);
    const renovada = await refresh(prueba.app, cookie);

    const logs = prueba.lineasLog.join('\n');
    expect(logs).toContain('/v1/auth/login');
    for (const secreto of [
      PASSWORD_DE_PRUEBA,
      accessTokenDe(respuesta),
      cookie,
      cookieDe(renovada),
    ]) {
      expect(secreto).toBeDefined();
      expect(logs).not.toContain(secreto);
    }
  });
});
