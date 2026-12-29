import { randomBytes } from 'node:crypto';
import { ACCIONES_AUDITORIA, MENSAJE_IMAGEN_NO_USABLE } from '@corexa/shared';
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
import { crearUsuario } from '../../apoyo/fabricas.js';
import { parte, pngDeFilas, pngLiso } from '../../apoyo/png.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const URL_LOGO = '/v1/configuracion/logo';

async function sesionDe(gimnasioId: string, rol: 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return accessTokenDe(await login(prueba.app, usuario.email));
}

async function gimnasioConAdmin() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma);
  return { gimnasio, admin, token: accessTokenDe(await login(prueba.app, admin.email)) };
}

const imagenes = (color?: [number, number, number]) => ({
  icono192: pngLiso(192, color).toString('base64'),
  icono512: pngLiso(512, color).toString('base64'),
});

const comoDataUri = (base64: string) => `data:image/png;base64,${base64}`;

const pedir = (method: 'GET' | 'DELETE', token: string) =>
  prueba.app.inject({ method, url: URL_LOGO, headers: conToken(token) });

const subir = (token: string, payload: object) =>
  prueba.app.inject({ method: 'PUT', url: URL_LOGO, headers: conToken(token), payload });

const filaDe = (gimnasioId: string) =>
  migrador.prisma.logoGimnasio.findUnique({ where: { gimnasioId } });

const auditorias = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: ACCIONES_AUDITORIA.CONFIGURACION_LOGO },
    orderBy: { id: 'asc' },
  });

describe('logo del gimnasio', () => {
  it.each(['admin', 'staff'] as const)('%s lo sube, lee, reemplaza y quita', async (rol) => {
    const g = await gimnasioConAdmin();
    const token = rol === 'admin' ? g.token : await sesionDe(g.gimnasio.id, rol);
    expect((await pedir('GET', token)).json()).toEqual({ logo: null });

    const primero = imagenes();
    const subido = await subir(token, primero);
    expect(subido.statusCode).toBe(200);
    expect(subido.json()).toEqual({ logo: comoDataUri(primero.icono192) });
    expect((await pedir('GET', token)).json()).toEqual(subido.json());
    const antes = await filaDe(g.gimnasio.id);
    expect(Buffer.from(antes?.icono512 ?? []).toString('base64')).toBe(primero.icono512);

    const segundo = imagenes([200, 30, 30]);
    expect((await subir(token, segundo)).json()).toEqual({ logo: comoDataUri(segundo.icono192) });
    const despues = await filaDe(g.gimnasio.id);
    expect(despues?.actualizadoEn.getTime()).toBeGreaterThan(antes?.actualizadoEn.getTime() ?? 0);
    expect(despues?.creadoEn).toEqual(antes?.creadoEn);

    const quitado = await pedir('DELETE', token);
    expect(quitado.statusCode).toBe(200);
    expect(quitado.json()).toEqual({ logo: null });
    expect((await pedir('GET', token)).json()).toEqual({ logo: null });
    expect(await filaDe(g.gimnasio.id)).toMatchObject({ icono192: null, icono512: null });
  });

  it('audita subir y quitar sin guardar la imagen, y quitar sin logo no anota', async () => {
    const g = await gimnasioConAdmin();
    await pedir('DELETE', g.token);
    expect(await auditorias(g.gimnasio.id)).toEqual([]);

    const nuevas = imagenes();
    await subir(g.token, nuevas);
    await pedir('DELETE', g.token);
    await pedir('DELETE', g.token);

    const registros = await auditorias(g.gimnasio.id);
    expect(registros.map((r) => r.datos)).toEqual([{ logo: 'subido' }, { logo: 'quitado' }]);
    expect(registros[0]).toMatchObject({
      usuarioId: g.admin.id,
      entidad: 'gimnasio',
      entidadId: g.gimnasio.id,
    });
    expect(JSON.stringify(registros)).not.toContain(nuevas.icono192);
  });

  it('el entrenador no puede verlo ni cambiarlo, y sin sesión tampoco', async () => {
    const g = await gimnasioConAdmin();
    const token = await sesionDe(g.gimnasio.id, 'entrenador');

    for (const [respuesta, estado] of [
      [await pedir('GET', token), 403],
      [await subir(token, imagenes()), 403],
      [await pedir('DELETE', token), 403],
      [await prueba.app.inject({ method: 'GET', url: URL_LOGO }), 401],
      [await prueba.app.inject({ method: 'PUT', url: URL_LOGO, payload: imagenes() }), 401],
      [await prueba.app.inject({ method: 'DELETE', url: URL_LOGO }), 401],
    ] as const) {
      expect(respuesta.statusCode).toBe(estado);
    }
    expect(await filaDe(g.gimnasio.id)).toBeNull();
  });

  it('guarda la imagen sin los datos ocultos', async () => {
    const g = await gimnasioConAdmin();
    const limpia = pngLiso(192);
    // La parte de texto va justo antes de IEND, que ocupa los últimos 12 bytes.
    const sucia = Buffer.concat([
      limpia.subarray(0, -12),
      parte('tEXt', Buffer.from('autor\0dato oculto')),
      limpia.subarray(-12),
    ]);

    const respuesta = await subir(g.token, { ...imagenes(), icono192: sucia.toString('base64') });

    expect(respuesta.json()).toEqual({ logo: comoDataUri(limpia.toString('base64')) });
  });

  const noEsPng = Buffer.from('esto no es un PNG, es un texto cualquiera').toString('base64');
  const enorme = 'A'.repeat(204_804);

  it.each([
    ['una que no es PNG', { icono192: noEsPng }, noEsPng],
    ['los tamaños cruzados', { icono192: imagenes().icono512 }, imagenes().icono512],
    ['un 512 donde va 192 y al revés', { icono512: imagenes().icono192 }, imagenes().icono192],
    ['un texto que no es base64', { icono192: 'no es base64 !!' }, 'no es base64 !!'],
    ['una de más de 150 KB', { icono192: enorme }, enorme],
  ])('rechaza %s, sin devolverla, y conserva el logo', async (_caso, cambio, enviado) => {
    const g = await gimnasioConAdmin();
    const anteriores = imagenes();
    await subir(g.token, anteriores);

    const respuesta = await subir(g.token, { ...imagenes([1, 2, 3]), ...cambio });

    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.body).toContain(MENSAJE_IMAGEN_NO_USABLE);
    expect(respuesta.body).not.toContain(enviado.slice(0, 40));
    expect(prueba.lineasLog.join('')).not.toContain(enviado.slice(0, 40));
    expect((await pedir('GET', g.token)).json()).toEqual({
      logo: comoDataUri(anteriores.icono192),
    });
    expect(await auditorias(g.gimnasio.id)).toHaveLength(1);
  });

  it('una imagen mala responde con su mensaje', async () => {
    const g = await gimnasioConAdmin();
    const respuesta = await subir(g.token, { ...imagenes(), icono192: noEsPng });
    expect(respuesta.json()).toMatchObject({
      error: { codigo: 'VALIDACION', mensaje: MENSAJE_IMAGEN_NO_USABLE },
    });
  });

  it('rechaza campos que no corresponden', async () => {
    const g = await gimnasioConAdmin();
    const otro = await gimnasioConAdmin();
    const respuesta = await subir(g.token, { ...imagenes(), gimnasioId: otro.gimnasio.id });
    expect(respuesta.statusCode).toBe(400);
    expect(await filaDe(otro.gimnasio.id)).toBeNull();
    expect(await filaDe(g.gimnasio.id)).toBeNull();
  });

  it('acepta una imagen pesada dentro del máximo, sobre el límite general del cuerpo', async () => {
    const g = await gimnasioConAdmin();
    // Ruido: no se comprime, así que pesa casi lo que ocupan sus píxeles.
    const ruido = randomBytes(512 * (1 + 512 * 3));
    for (let fila = 0; fila < 512; fila += 1) ruido.writeUInt8(0, fila * (1 + 512 * 3));
    const pesada = pngDeFilas(512, ruido);
    expect(pesada.length).toBeGreaterThan(700_000);

    const respuesta = await subir(g.token, { ...imagenes(), icono512: pesada.toString('base64') });

    expect(respuesta.statusCode).toBe(200);
  });

  it('responde 413 sobre 1,5 MB, y las demás rutas siguen con su límite', async () => {
    const g = await gimnasioConAdmin();
    const demasiado = await subir(g.token, { ...imagenes(), icono512: 'A'.repeat(1_600_000) });
    expect(demasiado.statusCode).toBe(413);

    const otraRuta = await prueba.app.inject({
      method: 'PATCH',
      url: '/v1/configuracion',
      headers: conToken(g.token),
      payload: { diasAviso: 3, diasGracia: 5, relleno: 'A'.repeat(200_000) },
    });
    expect(otraRuta.statusCode).toBe(413);
  });

  it('desde el guardado 61 en 15 minutos responde 429, y se puede seguir viendo y quitando', async () => {
    const g = await gimnasioConAdmin();
    const ip = ipNueva();
    const desde = (method: 'GET' | 'PUT' | 'DELETE', payload?: object) =>
      prueba.app.inject({
        method,
        url: URL_LOGO,
        headers: conToken(g.token),
        remoteAddress: ip,
        ...(payload && { payload }),
      });
    expect((await desde('PUT', imagenes())).statusCode).toBe(200);
    // También cuentan los rechazados.
    const intentos = await Promise.all(Array.from({ length: 59 }, () => desde('PUT', {})));
    expect(intentos.every((r) => r.statusCode === 400)).toBe(true);

    expect((await desde('PUT', imagenes([1, 2, 3]))).statusCode).toBe(429);

    expect((await desde('GET')).statusCode).toBe(200);
    expect((await desde('DELETE')).statusCode).toBe(200);
  });

  it('dos guardados a la vez terminan bien', async () => {
    const g = await gimnasioConAdmin();
    const respuestas = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => subir(g.token, imagenes([n, n, n]))),
    );
    expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
  });
});
