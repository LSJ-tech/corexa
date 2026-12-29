import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  contenidoQr,
  formatearCodigoActivacion,
  MINUTOS_ACTIVACION,
  normalizarCodigoActivacion,
  type CodigoActivacion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const COOKIE_TABLET = 'corexa_tablet';
const NO_SIRVE = {
  error: {
    codigo: CODIGOS_ERROR.CODIGO_TABLET_INVALIDO,
    mensaje: 'Ese código no sirve o ya venció. Crea otro en Asistencia → Tablets y códigos.',
  },
};

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const conPassword = async (rol: 'staff' | 'entrenador') => {
    const usuario = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol });
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    return { ...usuario, token: accessTokenDe(await login(prueba.app, usuario.email)) };
  };
  return {
    id: gimnasio.id,
    nombre: gimnasio.nombre,
    admin,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    staff: await conPassword('staff'),
    entrenador: await conPassword('entrenador'),
  };
}

const pedirCodigo = (token: string, nombre = 'Tablet entrada') =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/dispositivos/codigo',
    headers: conToken(token),
    payload: { nombre },
  });

async function codigoDe(token: string, nombre?: string): Promise<CodigoActivacion> {
  const respuesta = await pedirCodigo(token, nombre);
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<CodigoActivacion>();
}

/** Activa como lo hace la tablet: sin sesión, con su Origin. Cada llamada, desde otra IP. */
function activar(
  codigo: string,
  { ip = ipNueva(), conOrigen }: { ip?: string; conOrigen?: string | null } = {},
) {
  const cabecera = conOrigen === undefined ? origen : conOrigen;
  return prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/tablet/activar',
    remoteAddress: ip,
    headers: cabecera === null ? {} : { origin: cabecera },
    payload: { codigo },
  });
}

type Respuesta = Awaited<ReturnType<typeof activar>>;
const cookieDeTablet = (respuesta: Respuesta) =>
  respuesta.cookies.find((c) => c.name === COOKIE_TABLET);

function esperarRechazo(respuesta: Respuesta) {
  expect(respuesta.statusCode).toBe(400);
  expect(respuesta.json()).toEqual(NO_SIRVE);
  expect(cookieDeTablet(respuesta)).toBeUndefined();
}

const estado = (valor: string, ip = ipNueva()) =>
  prueba.app.inject({
    method: 'GET',
    url: '/v1/asistencia/tablet/estado',
    remoteAddress: ip,
    headers: { origin: origen },
    cookies: { [COOKIE_TABLET]: valor },
  });

const leer = (valor: string, codigo: string) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/tablet/ingresos',
    headers: { origin: origen },
    cookies: { [COOKIE_TABLET]: valor },
    payload: { codigo },
  });

const tablets = (gimnasioId: string) =>
  migrador.prisma.dispositivoAsistencia.findMany({ where: { gimnasioId } });

const auditorias = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_TABLET },
  });

describe('crear el código para activar una tablet', () => {
  it('lo crean el admin y el staff; el entrenador no', async () => {
    const g = await gimnasio();
    for (const token of [g.token, g.staff.token]) {
      const antes = Date.now();
      const { codigo, venceEn } = await codigoDe(token);
      expect(normalizarCodigoActivacion(codigo)).toBe(codigo);
      const dura = new Date(venceEn).getTime() - antes;
      expect(dura).toBeGreaterThanOrEqual(MINUTOS_ACTIVACION * 60_000);
      expect(dura).toBeLessThan(MINUTOS_ACTIVACION * 60_000 + 30_000);
    }
    expect((await pedirCodigo(g.entrenador.token)).statusCode).toBe(403);
  });

  it('en la base queda solo el hash, y crear el código no se audita', async () => {
    const g = await gimnasio();
    const { codigo } = await codigoDe(g.token);
    const fila = await migrador.prisma.activacionTablet.findUniqueOrThrow({
      where: { gimnasioId: g.id },
    });
    expect(JSON.stringify(fila)).not.toContain(codigo);
    expect(await auditorias(g.id)).toEqual([]);
  });
});

describe('activar la tablet con el código', () => {
  it('escrito con guion y en minúsculas entrega la cookie, y con ella registra ingresos', async () => {
    const g = await gimnasio();
    const { codigo } = await codigoDe(g.staff.token, 'Puerta principal');

    const respuesta = await activar(formatearCodigoActivacion(codigo).toLowerCase());

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ gimnasio: g.nombre });
    const cookie = cookieDeTablet(respuesta);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Strict',
      path: '/v1/asistencia/tablet',
    });
    const valor = cookie?.value ?? '';
    expect(respuesta.body).not.toContain(valor);
    expect((await estado(valor)).json()).toEqual({ gimnasio: g.nombre });
    const socio = await crearSocio(migrador.prisma, g.id);
    const ingreso = await leer(valor, contenidoQr(socio.codigoAcceso));
    expect(ingreso.json()).toMatchObject({ resultado: 'registrado' });

    const [dispositivo] = await tablets(g.id);
    expect(dispositivo).toMatchObject({ nombre: 'Puerta principal', creadoPorId: g.staff.id });
    const [auditoria, ...otras] = await auditorias(g.id);
    expect(otras).toEqual([]);
    expect(auditoria).toMatchObject({
      usuarioId: g.staff.id,
      entidadId: dispositivo?.id,
      datos: { nombre: 'Puerta principal', conCodigo: true },
    });
    expect(JSON.stringify(auditoria)).not.toContain(codigo);
    expect(JSON.stringify(auditoria)).not.toContain(valor);
    const registros = prueba.lineasLog.join('').toUpperCase();
    expect(registros).not.toContain(codigo);
    expect(registros).not.toContain(formatearCodigoActivacion(codigo));
  });

  it('activa la tablet del gimnasio que lo creó y de ningún otro', async () => {
    const [a, b] = [await gimnasio(), await gimnasio()];
    await codigoDe(b.token);
    const { codigo } = await codigoDe(a.token);

    const respuesta = await activar(codigo);

    expect(respuesta.json()).toEqual({ gimnasio: a.nombre });
    const ajeno = await crearSocio(migrador.prisma, b.id);
    const lectura = await leer(
      cookieDeTablet(respuesta)?.value ?? '',
      contenidoQr(ajeno.codigoAcceso),
    );
    expect(lectura.json()).toMatchObject({ resultado: 'no_registrado' });
    expect(await tablets(a.id)).toHaveLength(1);
    expect(await tablets(b.id)).toEqual([]);
    expect(await migrador.prisma.asistencia.count({ where: { gimnasioId: b.id } })).toBe(0);
  });

  it.each([
    {
      caso: 'usado',
      preparar: async (_g: Gimnasio, codigo: string) => {
        expect((await activar(codigo)).statusCode).toBe(200);
        return codigo;
      },
    },
    {
      caso: 'vencido',
      preparar: async (g: Gimnasio, codigo: string) => {
        await migrador.prisma.$executeRaw`
          UPDATE activaciones_tablet SET vence_en = '2020-01-01T00:00:00Z'
          WHERE gimnasio_id = ${g.id}::uuid`;
        return codigo;
      },
    },
    {
      caso: 'reemplazado por otro',
      preparar: async (g: Gimnasio, codigo: string) => {
        await codigoDe(g.token);
        return codigo;
      },
    },
    { caso: 'inventado', preparar: () => Promise.resolve('ZZZZ-ZZZZ') },
    { caso: 'con un formato que no es', preparar: () => Promise.resolve('CXA1:nada') },
    {
      caso: 'de un autor desactivado',
      preparar: async (g: Gimnasio, codigo: string) => {
        await migrador.prisma.usuario.update({
          where: { id: g.admin.id },
          data: { activo: false },
        });
        return codigo;
      },
    },
    {
      caso: 'de un gimnasio inactivo',
      preparar: async (g: Gimnasio, codigo: string) => {
        await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } });
        return codigo;
      },
    },
  ])('un código $caso no sirve: mismo error, sin cookie ni tablet', async ({ preparar }) => {
    const g = await gimnasio();
    const { codigo } = await codigoDe(g.token);
    const probado = await preparar(g, codigo);
    const antes = (await tablets(g.id)).length;

    esperarRechazo(await activar(probado));

    expect(await tablets(g.id)).toHaveLength(antes);
    expect(await auditorias(g.id)).toHaveLength(antes);
  });

  it('al crear otro después de usarlo, el nuevo sirve', async () => {
    const g = await gimnasio();
    await activar((await codigoDe(g.token)).codigo);
    const respuesta = await activar((await codigoDe(g.token, 'Segunda')).codigo);
    expect(respuesta.statusCode).toBe(200);
    expect((await tablets(g.id)).map((t) => t.nombre).sort()).toEqual([
      'Segunda',
      'Tablet entrada',
    ]);
  });

  it('dos activaciones a la vez dejan una sola tablet', async () => {
    const g = await gimnasio();
    const { codigo } = await codigoDe(g.token);

    const respuestas = await Promise.all([activar(codigo), activar(codigo)]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    expect(await tablets(g.id)).toHaveLength(1);
    expect(await auditorias(g.id)).toHaveLength(1);
  });

  it('sin un Origin permitido no activa ni gasta el código', async () => {
    const g = await gimnasio();
    const { codigo } = await codigoDe(g.token);

    for (const conOrigen of [null, 'https://otro.example']) {
      const respuesta = await activar(codigo, { conOrigen });
      expect(respuesta.statusCode).toBe(403);
      expect(cookieDeTablet(respuesta)).toBeUndefined();
    }
    expect(await tablets(g.id)).toEqual([]);
    expect((await activar(codigo)).statusCode).toBe(200);
  });

  it('el intento 11 desde la misma conexión responde 429, sin frenar las otras rutas', async () => {
    const ip = ipNueva();
    for (let intento = 1; intento <= 10; intento += 1) {
      // Uno tras otro: cuenta los intentos en orden.
      expect((await activar('ZZZZ-ZZZZ', { ip })).statusCode).toBe(400);
    }
    const limitado = await activar('ZZZZ-ZZZZ', { ip });
    expect(limitado.statusCode).toBe(429);
    expect(limitado.json()).toEqual({
      error: {
        codigo: CODIGOS_ERROR.DEMASIADAS_SOLICITUDES,
        mensaje: 'Demasiados intentos. Espera un momento y vuelve a intentarlo.',
      },
    });
    expect((await estado('', ip)).statusCode).toBe(401);
    expect((await activar('ZZZZ-ZZZZ')).statusCode).toBe(400);
  });

  it('las otras rutas de la tablet no gastan el límite de activar', async () => {
    const ip = ipNueva();
    for (let vez = 1; vez <= 11; vez += 1) await estado('', ip);
    expect((await activar('ZZZZ-ZZZZ', { ip })).statusCode).toBe(400);
  });
});

describe('activar en este equipo', () => {
  it('sigue igual, y la auditoría dice que fue sin código', async () => {
    const g = await gimnasio();
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/asistencia/dispositivos',
      headers: conToken(g.token),
      payload: { nombre: 'Este equipo' },
    });
    expect(respuesta.statusCode).toBe(201);
    expect(cookieDeTablet(respuesta)?.value).toBeTruthy();
    const [auditoria] = await auditorias(g.id);
    expect(auditoria?.datos).toEqual({ nombre: 'Este equipo', conCodigo: false });
  });
});

type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;
