import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CanalPushApagado } from '../../../src/modules/avisos/push-fake.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearUsuario } from '../../apoyo/fabricas.js';
import { PASSWORD_DE_PRUEBA } from '../../apoyo/app.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Registrar y dar de baja un aparato para los avisos al celular (diseño 2026-12-05, etapa 2).
 * Solo quien resuelve solicitudes (administrador y staff) activa avisos; la baja es de cualquiera,
 * pero solo de lo suyo. Ninguna respuesta devuelve el endpoint ni las claves de un aparato.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let contador = 0;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const llamar = (metodo: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

function suscripcion(extra: object = {}) {
  contador += 1;
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/aparato-${String(contador)}-${String(Date.now())}`,
    claves: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
    ...extra,
  };
}

async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const passwordHash = await hashearPassword(PASSWORD_DE_PRUEBA);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.updateMany({
    where: { id: { in: [staff.id, entrenador.id] } },
    data: { passwordHash },
  });
  const token = async (email: string) => accessTokenDe(await login(prueba.app, email));
  return {
    gimnasio,
    admin,
    staff,
    entrenador,
    tokenAdmin: await token(admin.email),
    tokenStaff: await token(staff.email),
    tokenEntrenador: await token(entrenador.email),
  };
}

const filas = (gimnasioId: string, endpoint?: string) =>
  migrador.prisma.suscripcionPush.findMany({
    where: { gimnasioId, ...(endpoint ? { endpoint } : {}) },
  });

describe('registrar un aparato', () => {
  it('el administrador y el staff lo registran y queda activo', async () => {
    const e = await escenario();
    for (const [token, usuario] of [
      [e.tokenAdmin, e.admin],
      [e.tokenStaff, e.staff],
    ] as const) {
      const datos = suscripcion({ aparato: 'iPhone de prueba' });
      const respuesta = await llamar('POST', '/v1/avisos/suscripcion', token, datos);
      expect(respuesta.statusCode).toBe(204);
      expect(respuesta.body).toBe('');
      const [fila] = await filas(e.gimnasio.id, datos.endpoint);
      expect(fila).toMatchObject({
        usuarioId: usuario.id,
        activa: true,
        aparato: 'iPhone de prueba',
      });
    }
  });

  it('el entrenador no puede registrar un aparato ni pedir la clave', async () => {
    const e = await escenario();
    const datos = suscripcion();
    const registro = await llamar('POST', '/v1/avisos/suscripcion', e.tokenEntrenador, datos);
    expect(registro.statusCode).toBe(403);
    expect(await filas(e.gimnasio.id)).toHaveLength(0);
    const clave = await llamar('GET', '/v1/avisos/clave', e.tokenEntrenador);
    expect(clave.statusCode).toBe(403);
  });

  it('registrar dos veces el mismo aparato deja una sola fila', async () => {
    const e = await escenario();
    const datos = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos);
    const otra = await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, {
      ...datos,
      claves: { p256dh: 'C'.repeat(87), auth: 'b'.repeat(22) },
    });
    expect(otra.statusCode).toBe(204);
    const guardadas = await filas(e.gimnasio.id, datos.endpoint);
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0]?.p256dh).toBe('C'.repeat(87));
  });

  it('otro usuario del gimnasio con el mismo aparato se lo lleva, y reactiva uno dado de baja', async () => {
    const e = await escenario();
    const datos = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos);
    await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenAdmin, { endpoint: datos.endpoint });
    expect((await filas(e.gimnasio.id, datos.endpoint))[0]?.activa).toBe(false);

    await llamar('POST', '/v1/avisos/suscripcion', e.tokenStaff, datos);
    const guardadas = await filas(e.gimnasio.id, datos.endpoint);
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0]).toMatchObject({ usuarioId: e.staff.id, activa: true });
  });

  it('un servicio que no es de push da 400 y no guarda nada', async () => {
    const e = await escenario();
    for (const endpoint of [
      'https://169.254.169.254/latest/meta-data',
      'https://fcm.googleapis.com.malo.com/x',
      'http://fcm.googleapis.com/x',
    ]) {
      const respuesta = await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, {
        ...suscripcion(),
        endpoint,
      });
      expect(respuesta.statusCode).toBe(400);
    }
    expect(await filas(e.gimnasio.id)).toHaveLength(0);
  });

  it('con los avisos apagados responde 409 y no guarda nada', async () => {
    const e = await escenario();
    const original = prueba.canales.push;
    Object.assign(prueba.canales, { push: new CanalPushApagado() });
    try {
      const respuesta = await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, suscripcion());
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'Los avisos no están disponibles.',
      );
      expect(await filas(e.gimnasio.id)).toHaveLength(0);
    } finally {
      Object.assign(prueba.canales, { push: original });
    }
  });
});

describe('dar de baja un aparato', () => {
  it('quien lo registró lo da de baja, aunque sea entrenador (cierre de sesión)', async () => {
    const e = await escenario();
    const datos = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos);
    const baja = await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenAdmin, {
      endpoint: datos.endpoint,
    });
    expect(baja.statusCode).toBe(204);
    expect((await filas(e.gimnasio.id, datos.endpoint))[0]?.activa).toBe(false);

    const entrenador = await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenEntrenador, {
      endpoint: datos.endpoint,
    });
    expect(entrenador.statusCode).toBe(204);
  });

  it('el aparato de otro usuario no se toca y la respuesta no delata que existe', async () => {
    const e = await escenario();
    const datos = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos);
    const ajena = await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenStaff, {
      endpoint: datos.endpoint,
    });
    const inexistente = await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenStaff, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/no-existe',
    });
    expect(ajena.statusCode).toBe(204);
    expect(inexistente.statusCode).toBe(204);
    expect((await filas(e.gimnasio.id, datos.endpoint))[0]?.activa).toBe(true);
  });

  it('el administrador de otro gimnasio no puede dar de baja aparatos ajenos', async () => {
    const e = await escenario();
    const otro = await escenario();
    const datos = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos);
    const respuesta = await llamar('POST', '/v1/avisos/suscripcion/baja', otro.tokenAdmin, {
      endpoint: datos.endpoint,
    });
    expect(respuesta.statusCode).toBe(204);
    expect((await filas(e.gimnasio.id, datos.endpoint))[0]?.activa).toBe(true);
  });

  it('desactivar al usuario deja inactivos sus aparatos', async () => {
    const e = await escenario();
    const propio = suscripcion();
    const delStaff = suscripcion();
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, propio);
    await llamar('POST', '/v1/avisos/suscripcion', e.tokenStaff, delStaff);

    const respuesta = await llamar('PATCH', `/v1/usuarios/${e.staff.id}`, e.tokenAdmin, {
      activo: false,
    });
    expect(respuesta.statusCode).toBe(200);
    expect((await filas(e.gimnasio.id, delStaff.endpoint))[0]?.activa).toBe(false);
    expect((await filas(e.gimnasio.id, propio.endpoint))[0]?.activa).toBe(true);
  });
});

describe('la clave pública', () => {
  it('con el modo simulado entrega la clave de prueba', async () => {
    const e = await escenario();
    const respuesta = await llamar('GET', '/v1/avisos/clave', e.tokenAdmin);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ disponible: true, clave: prueba.canales.push.clavePublica });
  });

  it('con los avisos apagados dice que no está disponible', async () => {
    const e = await escenario();
    const original = prueba.canales.push;
    Object.assign(prueba.canales, { push: new CanalPushApagado() });
    try {
      const respuesta = await llamar('GET', '/v1/avisos/clave', e.tokenStaff);
      expect(respuesta.json()).toEqual({ disponible: false, clave: null });
    } finally {
      Object.assign(prueba.canales, { push: original });
    }
  });

  it('sin sesión no se entrega', async () => {
    const respuesta = await prueba.app.inject({ method: 'GET', url: '/v1/avisos/clave' });
    expect(respuesta.statusCode).toBe(401);
  });
});

describe('lo que nunca sale', () => {
  it('ninguna respuesta incluye el endpoint ni las claves del aparato', async () => {
    const e = await escenario();
    const datos = suscripcion();
    const respuestas = [
      await llamar('POST', '/v1/avisos/suscripcion', e.tokenAdmin, datos),
      await llamar('GET', '/v1/avisos/clave', e.tokenAdmin),
      await llamar('POST', '/v1/avisos/suscripcion/baja', e.tokenAdmin, {
        endpoint: datos.endpoint,
      }),
    ];
    for (const respuesta of respuestas) {
      expect(respuesta.body).not.toContain(datos.endpoint);
      expect(respuesta.body).not.toContain(datos.claves.auth);
      expect(respuesta.body).not.toContain(datos.claves.p256dh);
    }
    expect(prueba.lineasLog.join('\n')).not.toContain(datos.endpoint);
  });
});
