import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  hoyEnChile,
  type HistorialPagos,
  type RespuestaSesion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  cookieDe,
  cookieSoporteDe,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  postConCookies,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { envejecerRotacion } from '../../apoyo/sesiones.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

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

/** Una sesión nueva del superadmin. */
const tokenSuperadmin = async () => accessTokenDe(await login(prueba.app, superadmin.email));

async function gimnasio() {
  const { gimnasio, usuario: dueno } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const token = accessTokenDe(await login(prueba.app, dueno.email));
  return { id: gimnasio.id, nombre: gimnasio.nombre, dueno, token };
}

const entrar = async (gimnasioId: string, token?: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/auth/soporte/${gimnasioId}`,
    headers: conToken(token ?? (await tokenSuperadmin())),
  });

async function sesionDeSoporte(gimnasioId: string) {
  const respuesta = await entrar(gimnasioId);
  expect(respuesta.statusCode).toBe(200);
  const sesion = respuesta.json<RespuestaSesion>();
  return { respuesta, sesion, token: sesion.accessToken };
}

const ver = (url: string, token: string) =>
  prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

const deSoporte = (gimnasioId: string) => ({ gimnasioId, soporteDeId: { not: null } });
const usuarioDeSoporte = (gimnasioId: string) =>
  migrador.prisma.usuario.findFirstOrThrow({ where: deSoporte(gimnasioId) });

describe('acceso de soporte', () => {
  it('abre una sesión de administrador de ese gimnasio, auditada al superadmin', async () => {
    const g = await gimnasio();
    const ajeno = await crearSocio(migrador.prisma, (await gimnasio()).id);
    const { sesion, token, respuesta } = await sesionDeSoporte(g.id);

    expect(sesion.usuario).toMatchObject({
      nombre: 'Soporte COREXA',
      rol: 'admin',
      soporte: true,
      gimnasio: { id: g.id, nombre: g.nombre },
    });
    // La sesión de soporte va en su propia cookie; la del superadmin no se toca.
    expect(cookieSoporteDe(respuesta)).toBeDefined();
    expect(cookieDe(respuesta)).toBeUndefined();
    expect((await ver('/v1/dashboard', token)).statusCode).toBe(200);
    expect((await ver(`/v1/socios/${ajeno.id}`, token)).statusCode).toBe(404);
    expect((await usuarioDeSoporte(g.id)).soporteDeId).toBe(superadmin.id);
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.GIMNASIO_ENTRAR_SOPORTE },
    });
    expect(auditoria?.usuarioId).toBe(superadmin.id);
  });

  it('entrar dos veces usa el mismo usuario, y el dueño lo ve en su lista', async () => {
    const g = await gimnasio();
    await sesionDeSoporte(g.id);
    await sesionDeSoporte(g.id);

    expect(await migrador.prisma.usuario.count({ where: deSoporte(g.id) })).toBe(1);
    expect((await ver('/v1/usuarios', g.token)).body).toContain('Soporte COREXA');
  });

  it('no cierra la sesión que tenía el superadmin: se puede volver a ella', async () => {
    const g = await gimnasio();
    const token = await tokenSuperadmin();
    expect((await entrar(g.id, token)).statusCode).toBe(200);
    expect((await ver('/v1/gimnasios', token)).statusCode).toBe(200);
  });

  it('solo el superadmin entra; ni a un gimnasio inactivo ni a uno inexistente', async () => {
    const g = await gimnasio();
    expect((await entrar(g.id, g.token)).statusCode).toBe(403);
    const { token } = await sesionDeSoporte(g.id);
    expect((await entrar(g.id, token)).statusCode).toBe(403);
    expect((await entrar(randomUUID())).statusCode).toBe(404);
    await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } });
    expect((await entrar(g.id)).statusCode).toBe(409);
  });

  it('el dueño ve en el historial lo que registró soporte', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(migrador.prisma, g.id);
    const socio = await crearSocio(migrador.prisma, g.id);
    await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: g.dueno.id,
    });
    const { token } = await sesionDeSoporte(g.id);

    const pago = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${socio.id}/pagos`,
      headers: conToken(token),
      payload: { monto: 25_000, medio: 'efectivo', fechaPago: hoyEnChile() },
    });
    expect(pago.statusCode).toBe(201);

    const historial = await ver(`/v1/socios/${socio.id}/pagos`, g.token);
    expect(historial.statusCode).toBe(200);
    expect(historial.json<HistorialPagos>().pagos[0]?.registradoPor?.nombre).toBe('Soporte COREXA');
  });

  it('no puede iniciar sesión ni recuperar contraseña, y no reemplaza al dueño', async () => {
    const g = await gimnasio();
    await sesionDeSoporte(g.id);
    const soporte = await usuarioDeSoporte(g.id);

    expect((await login(prueba.app, soporte.email, PASSWORD_DE_PRUEBA)).statusCode).not.toBe(200);
    const [fila] = await migrador.prisma.$queryRaw<{ creado: boolean }[]>`
      SELECT recuperacion_crear_token(${soporte.email}, ${'a'.repeat(64)}) AS "creado"`;
    expect(fila?.creado).toBe(false);

    const detalle = await ver(`/v1/gimnasios/${g.id}`, await tokenSuperadmin());
    expect(detalle.json<{ admin: { id: string } }>().admin.id).toBe(g.dueno.id);
  });

  it('dura como máximo 8 horas, aunque se renueve', async () => {
    const g = await gimnasio();
    const { respuesta } = await sesionDeSoporte(g.id);
    const soporte = await usuarioDeSoporte(g.id);
    const vence = async () =>
      (
        await migrador.prisma.sesion.findFirstOrThrow({
          where: { usuarioId: soporte.id },
          orderBy: { id: 'desc' },
        })
      ).expiraEn.getTime();
    const limite = await vence();
    expect(limite - Date.now()).toBeLessThanOrEqual(8 * 3_600_000);

    const renovada = await postConCookies(prueba.app, '/v1/auth/refresh', {
      soporte: cookieSoporteDe(respuesta) ?? '',
    });
    expect(renovada.statusCode).toBe(200);
    expect(renovada.json<RespuestaSesion>().usuario.soporte).toBe(true);
    // Renovar no mueve el vencimiento.
    expect(await vence()).toBe(limite);
  });

  it('al renovar tiene el mismo margen de 30 segundos, sin alargar su vencimiento', async () => {
    const g = await gimnasio();
    const { respuesta } = await sesionDeSoporte(g.id);
    const soporte = await usuarioDeSoporte(g.id);
    const anterior = cookieSoporteDe(respuesta) ?? '';
    const vencimientos = async () =>
      new Set(
        (await migrador.prisma.sesion.findMany({ where: { usuarioId: soporte.id } })).map((s) =>
          s.expiraEn.getTime(),
        ),
      );
    const limite = await vencimientos();
    const renovar = () => postConCookies(prueba.app, '/v1/auth/refresh', { soporte: anterior });
    expect((await renovar()).statusCode).toBe(200);

    const repetida = await renovar();
    expect(repetida.statusCode).toBe(200);
    expect(repetida.json<RespuestaSesion>().usuario.soporte).toBe(true);
    expect(cookieSoporteDe(repetida)).not.toBe(anterior);
    expect(await vencimientos()).toEqual(limite);

    await envejecerRotacion(migrador.prisma, anterior, 31);
    expect((await renovar()).statusCode).toBe(401);
    expect(
      await migrador.prisma.sesion.count({ where: { usuarioId: soporte.id, revocadaEn: null } }),
    ).toBe(0);
  });

  it('un gimnasio sin socios al que se entró se puede eliminar', async () => {
    const g = await gimnasio();
    await sesionDeSoporte(g.id);
    const borrado = await prueba.app.inject({
      method: 'DELETE',
      url: `/v1/gimnasios/${g.id}`,
      headers: conToken(await tokenSuperadmin()),
    });
    expect(borrado.statusCode).toBe(204);
  });
});
