import { createHash, randomBytes } from 'node:crypto';
import { ACCIONES_AUDITORIA, CODIGOS_ERROR, MENSAJE_ENLACE_ENVIADO } from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ResultadoEnvio } from '../../../src/modules/mensajeria/canal.js';
import {
  accessTokenDe,
  conToken,
  cookieDe,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  refresh,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { ORIGEN_PANEL } from '../../apoyo/config.js';
import { SIN_PERMISO } from '../../apoyo/errores.js';
import { crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/** Recuperación de contraseña contra PostgreSQL real y correo simulado. */
const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;

const NUEVA = 'otra-clave-bien-larga';
const IP_RESTABLECER = '10.99.0.1';
const GENERICO = {
  error: {
    codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA,
    mensaje: 'El enlace no es válido o ya venció',
  },
};

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterEach(async () => {
  await prueba.esperarSegundoPlano();
  vi.restoreAllMocks();
  prueba.canales.correo.correos.length = 0;
  prueba.canales.correoPermitido = () => true;
  prueba.lineasLog.length = 0;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

const olvide = (email: string, ip = ipNueva()) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/auth/olvide-password',
    remoteAddress: ip,
    payload: { email },
  });

const restablecer = (token: string, passwordNueva = NUEVA, ip = ipNueva()) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/auth/restablecer-password',
    remoteAddress: ip,
    payload: { token, passwordNueva },
  });

const sha256 = (valor: string) => createHash('sha256').update(valor).digest('hex');

const tokenDelTexto = (texto: string) => /#token=([A-Za-z0-9_-]+)/.exec(texto)?.[1];

const tokensDe = (usuarioId: string) =>
  migrador.prisma.tokenRecuperacion.findMany({ where: { usuarioId }, orderBy: { id: 'asc' } });

/** Pide el enlace y devuelve el token del último correo. */
async function pedirToken(email: string): Promise<string> {
  expect((await olvide(email)).statusCode).toBe(200);
  await prueba.esperarSegundoPlano();
  const token = tokenDelTexto(prueba.canales.correo.correos.at(-1)?.texto ?? '');
  if (token === undefined) throw new Error('No salió ningún enlace.');
  return token;
}

const usuarioNuevo = () => crearUsuarioConPassword(migrador.prisma);

describe('olvidé mi contraseña', () => {
  it('envía un enlace con el token en el fragmento y guarda solo su hash por 30 minutos', async () => {
    const { usuario } = await usuarioNuevo();

    const token = await pedirToken(usuario.email.toUpperCase());

    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const [correo] = prueba.canales.correo.correos;
    expect(correo?.destino).toBe(usuario.email);
    expect(correo?.texto).toContain(`${ORIGEN_PANEL}/restablecer#token=${token}`);
    expect(correo?.claveIdempotencia).not.toContain(token);
    const [guardado, ...otros] = await tokensDe(usuario.id);
    expect(otros).toEqual([]);
    expect(guardado).toMatchObject({ tokenHash: sha256(token), usadoEn: null });
    expect(Number(guardado?.expiraEn) - Number(guardado?.creadoEn)).toBe(30 * 60_000);
    expect(prueba.lineasLog.join('')).not.toContain(token);
  });

  it('responde igual exista o no la cuenta, y solo la activa recibe enlace', async () => {
    const activo = await usuarioNuevo();
    const inactivo = await usuarioNuevo();
    await migrador.prisma.usuario.update({
      where: { id: inactivo.usuario.id },
      data: { activo: false },
    });
    const sinGimnasio = await usuarioNuevo();
    await migrador.prisma.gimnasio.update({
      where: { id: sinGimnasio.gimnasio.id },
      data: { activo: false },
    });

    const respuestas = [];
    for (const email of [
      activo.usuario.email,
      'nadie@example.com',
      inactivo.usuario.email,
      sinGimnasio.usuario.email,
    ]) {
      const respuesta = await olvide(email);
      respuestas.push([respuesta.statusCode, respuesta.body]);
    }
    await prueba.esperarSegundoPlano();

    const esperada = [200, JSON.stringify({ mensaje: MENSAJE_ENLACE_ENVIADO })];
    expect(respuestas).toEqual([esperada, esperada, esperada, esperada]);
    expect(prueba.canales.correo.correos.map((c) => c.destino)).toEqual([activo.usuario.email]);
    expect(await tokensDe(inactivo.usuario.id)).toEqual([]);
    expect(await tokensDe(sinGimnasio.usuario.id)).toEqual([]);
  });

  it('también sirve para el superadmin, que no tiene gimnasio', async () => {
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });

    const token = await pedirToken(superadmin.email);

    expect((await restablecer(token)).statusCode).toBe(204);
    expect((await login(prueba.app, superadmin.email, NUEVA)).statusCode).toBe(200);
  });

  it('responde sin esperar el envío', async () => {
    const { usuario } = await usuarioNuevo();
    let soltar: (resultado: ResultadoEnvio) => void = () => undefined;
    const enviar = vi.spyOn(prueba.canales.correo, 'enviarCorreo').mockImplementation(
      () =>
        new Promise((resolver) => {
          soltar = resolver;
        }),
    );

    expect((await olvide(usuario.email)).statusCode).toBe(200);
    await vi.waitFor(() => {
      expect(enviar).toHaveBeenCalled();
    });
    soltar({ ok: true, proveedorId: 'lento' });
  });

  it.each(['falla', 'lanza'])(
    'si el correo %s, responde igual y no registra el token ni el enlace',
    async (modo) => {
      const { usuario } = await usuarioNuevo();
      let texto = '';
      vi.spyOn(prueba.canales.correo, 'enviarCorreo').mockImplementation((correo) => {
        texto = correo.texto;
        return modo === 'lanza'
          ? Promise.reject(new Error(`falló ${correo.texto}`))
          : Promise.resolve({ ok: false, error: 'caído', reintentable: true });
      });

      expect((await olvide(usuario.email)).statusCode).toBe(200);
      await prueba.esperarSegundoPlano();

      const token = tokenDelTexto(texto);
      expect(token).toBeDefined();
      const registros = prueba.lineasLog.join('');
      expect(registros).toContain('recuperación');
      expect(registros).not.toContain(token);
      expect(registros).not.toContain(usuario.email);
    },
  );

  it('respeta CORREO_SOLO_A: no crea token ni envía', async () => {
    const { usuario } = await usuarioNuevo();
    prueba.canales.correoPermitido = () => false;

    expect((await olvide(usuario.email)).json()).toEqual({ mensaje: MENSAJE_ENLACE_ENVIADO });
    await prueba.esperarSegundoPlano();

    expect(prueba.canales.correo.correos).toEqual([]);
    expect(await tokensDe(usuario.id)).toEqual([]);
  });

  it('limita a 3 por hora por IP', async () => {
    const ip = ipNueva();
    for (let i = 0; i < 3; i += 1) {
      expect((await olvide(`ip-${i}@example.com`, ip)).statusCode).toBe(200);
    }
    const cuarta = await olvide('ip-3@example.com', ip);
    expect(cuarta.statusCode).toBe(429);
    expect(cuarta.headers['x-ratelimit-limit']).toBe('3');
    expect(cuarta.json()).toMatchObject({
      error: { codigo: CODIGOS_ERROR.DEMASIADAS_SOLICITUDES },
    });
  });

  it('limita a 3 por hora por correo, exista o no, aunque cambie la IP', async () => {
    const { usuario } = await usuarioNuevo();
    for (const email of [usuario.email, 'inventado@example.com']) {
      for (let i = 0; i < 3; i += 1) expect((await olvide(email)).statusCode).toBe(200);
      expect((await olvide(` ${email.toUpperCase()} `)).statusCode).toBe(429);
    }
    await prueba.esperarSegundoPlano();
    expect(prueba.canales.correo.correos).toHaveLength(3);
  });
});

describe('restablecer la contraseña', () => {
  it('cambia la contraseña, cierra las sesiones, quita el bloqueo y audita', async () => {
    const { usuario, gimnasio } = await usuarioNuevo();
    const sesiones = [
      await login(prueba.app, usuario.email),
      await login(prueba.app, usuario.email),
    ];
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: {
        debeCambiarPassword: true,
        intentosFallidos: 3,
        bloqueadoHasta: new Date(Date.now() + 600_000),
      },
    });
    const token = await pedirToken(usuario.email);

    expect((await restablecer(token, NUEVA, IP_RESTABLECER)).statusCode).toBe(204);

    expect(
      await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } }),
    ).toMatchObject({ intentosFallidos: 0, bloqueadoHasta: null, debeCambiarPassword: false });
    expect(
      await migrador.prisma.sesion.count({ where: { usuarioId: usuario.id, revocadaEn: null } }),
    ).toBe(0);
    for (const anterior of sesiones) {
      expect((await refresh(prueba.app, cookieDe(anterior))).statusCode).toBe(401);
      const yo = await prueba.app.inject({
        method: 'GET',
        url: '/v1/auth/yo',
        headers: conToken(accessTokenDe(anterior)),
      });
      expect(yo.statusCode).toBe(401);
    }
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(401);
    expect((await login(prueba.app, usuario.email, NUEVA)).statusCode).toBe(200);
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { usuarioId: usuario.id, accion: ACCIONES_AUDITORIA.RESTABLECER_PASSWORD },
    });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ gimnasioId: gimnasio.id, entidadId: usuario.id });
    expect(auditoria[0]?.datos).toEqual({ ip: IP_RESTABLECER });
    expect(JSON.stringify(auditoria)).not.toContain(token);
    expect(prueba.lineasLog.join('')).not.toContain(token);
  });

  it('el token sirve una sola vez, también con dos solicitudes a la vez', async () => {
    const { usuario } = await usuarioNuevo();
    const token = await pedirToken(usuario.email);

    const [una, dos] = await Promise.all([restablecer(token), restablecer(token)]);

    expect([una.statusCode, dos.statusCode].sort()).toEqual([204, 400]);
    const tercera = await restablecer(token, 'una-tercera-clave-larga');
    expect(tercera.statusCode).toBe(400);
    expect(tercera.json()).toEqual(GENERICO);
    expect((await login(prueba.app, usuario.email, NUEVA)).statusCode).toBe(200);
  });

  it('un enlace nuevo invalida los anteriores', async () => {
    const { usuario } = await usuarioNuevo();
    const primero = await pedirToken(usuario.email);
    const segundo = await pedirToken(usuario.email);

    expect((await restablecer(primero)).json()).toEqual(GENERICO);
    expect((await restablecer(segundo)).statusCode).toBe(204);
  });

  it('rechaza un token vencido o inventado con el mismo error', async () => {
    const { usuario } = await usuarioNuevo();
    const token = await pedirToken(usuario.email);
    await migrador.prisma.tokenRecuperacion.updateMany({
      where: { usuarioId: usuario.id },
      data: { expiraEn: new Date(Date.now() - 1_000) },
    });

    for (const usado of [token, randomBytes(32).toString('base64url'), 'x']) {
      const respuesta = await restablecer(usado);
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json()).toEqual(GENERICO);
    }
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(200);
  });

  it.each(['usuario', 'gimnasio'])('rechaza el token si el %s se desactivó', async (que) => {
    const { usuario, gimnasio } = await usuarioNuevo();
    const token = await pedirToken(usuario.email);
    const data = { activo: false };
    await (que === 'usuario'
      ? migrador.prisma.usuario.update({ where: { id: usuario.id }, data })
      : migrador.prisma.gimnasio.update({ where: { id: gimnasio.id }, data }));

    expect((await restablecer(token)).json()).toEqual(GENERICO);
  });

  it('una contraseña corta no gasta el token', async () => {
    const { usuario } = await usuarioNuevo();
    const token = await pedirToken(usuario.email);

    const corta = await restablecer(token, 'corta');

    expect(corta.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.VALIDACION } });
    expect((await restablecer(token)).statusCode).toBe(204);
  });

  it('limita los intentos por IP', async () => {
    const ip = ipNueva();
    for (let i = 0; i < 10; i += 1) {
      expect((await restablecer('inventado', NUEVA, ip)).statusCode).toBe(400);
    }
    const limitado = await restablecer('inventado', NUEVA, ip);
    expect(limitado.statusCode).toBe(429);
    expect(limitado.headers['x-ratelimit-limit']).toBe('10');
  });
});

describe('un enlace emitido deja de servir si la cuenta cambia', () => {
  type Metodo = 'PATCH' | 'POST';
  const enviar = (method: Metodo, url: string, token: string, payload: Record<string, unknown>) =>
    prueba.app.inject({ method, url, headers: conToken(token), payload });

  const sesionDe = async (email: string) => accessTokenDe(await login(prueba.app, email));

  async function noSirve(token: string) {
    const respuesta = await restablecer(token);
    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toEqual(GENERICO);
  }

  /** Un gimnasio con admin y un usuario staff con enlace pedido. */
  async function staffConEnlace() {
    const { usuario: admin, gimnasio } = await usuarioNuevo();
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    return {
      gimnasio,
      staff,
      tokenAdmin: await sesionDe(admin.email),
      enlace: await pedirToken(staff.email),
    };
  }

  it('al cambiar la contraseña desde la sesión', async () => {
    const { usuario } = await usuarioNuevo();
    const sesion = await sesionDe(usuario.email);
    const enlace = await pedirToken(usuario.email);

    const cambio = await enviar('POST', '/v1/auth/cambiar-password', sesion, {
      passwordActual: PASSWORD_DE_PRUEBA,
      passwordNueva: 'clave-cambiada-desde-sesion',
    });
    expect(cambio.statusCode).toBe(204);

    await noSirve(enlace);
  });

  it('al cambiar el correo un admin', async () => {
    const { staff, tokenAdmin, enlace } = await staffConEnlace();

    const cambio = await enviar('PATCH', `/v1/usuarios/${staff.id}`, tokenAdmin, {
      email: `corregido-${staff.id}@example.com`,
    });
    expect(cambio.statusCode).toBe(200);

    await noSirve(enlace);
  });

  it('al desactivar y reactivar el usuario', async () => {
    const { staff, tokenAdmin, enlace } = await staffConEnlace();

    for (const activo of [false, true]) {
      const cambio = await enviar('PATCH', `/v1/usuarios/${staff.id}`, tokenAdmin, { activo });
      expect(cambio.statusCode).toBe(200);
    }

    await noSirve(enlace);
  });

  it('al desactivar y reactivar el gimnasio', async () => {
    const { gimnasio, enlace } = await staffConEnlace();
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    await migrador.prisma.usuario.update({
      where: { id: superadmin.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    const token = await sesionDe(superadmin.email);

    for (const activo of [false, true]) {
      const url = `/v1/gimnasios/${gimnasio.id}/estado`;
      expect((await enviar('PATCH', url, token, { activo })).statusCode).toBe(200);
    }

    await noSirve(enlace);
  });

  it('un cambio que no toca la contraseña, el correo ni el estado lo conserva', async () => {
    const { staff, tokenAdmin, enlace } = await staffConEnlace();

    const cambio = await enviar('PATCH', `/v1/usuarios/${staff.id}`, tokenAdmin, {
      nombre: 'Otro Nombre',
      activo: true,
    });
    expect(cambio.statusCode).toBe(200);

    expect((await restablecer(enlace)).statusCode).toBe(204);
  });
});

describe('tokens_recuperacion en la base', () => {
  it('la aplicación no puede leer ni escribir la tabla', async () => {
    for (const sql of [
      'SELECT * FROM tokens_recuperacion',
      'UPDATE tokens_recuperacion SET usado_en = NULL',
      'DELETE FROM tokens_recuperacion',
    ]) {
      await expect(bdApp.prisma.$executeRawUnsafe(sql)).rejects.toThrow(SIN_PERMISO);
    }
  });

  it('sin el contexto del dueño del token no se puede consumir', async () => {
    const { usuario } = await usuarioNuevo();
    const token = await pedirToken(usuario.email);

    const [fila] = await bdApp.prisma.$queryRaw<{ consumido: boolean }[]>`
      SELECT recuperacion_consumir_token(${sha256(token)}) AS "consumido"`;

    expect(fila?.consumido).toBe(false);
    expect((await tokensDe(usuario.id))[0]?.usadoEn).toBeNull();
  });

  it('las funciones tienen search_path fijo y no son públicas', async () => {
    const funciones = await migrador.prisma.$queryRaw<
      { definer: boolean; config: string[]; publica: boolean }[]
    >`
      SELECT p.prosecdef AS definer, p.proconfig AS config,
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS publica
      FROM pg_proc p WHERE starts_with(p.proname::text, 'recuperacion_')`;
    expect(funciones).toHaveLength(3);
    for (const fn of funciones) {
      expect(fn).toMatchObject({ definer: true, publica: false });
      expect(fn.config).toContain('search_path=pg_catalog, public');
    }
  });
});
