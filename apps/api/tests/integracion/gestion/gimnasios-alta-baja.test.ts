import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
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
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let token: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const ingreso = await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva());
  token = accessTokenDe(ingreso);
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

async function crearPorApi() {
  const email = `admin.${randomUUID()}@example.com`;
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/gimnasios',
    headers: conToken(token),
    payload: {
      nombre: `Gimnasio ${randomUUID()}`,
      telefono: '+56221234567',
      admin: { nombre: 'Ana Admin', email },
    },
  });
  expect(respuesta.statusCode).toBe(201);
  return { email, cuerpo: respuesta.json<RespuestaAlta>() };
}

interface RespuestaAlta {
  gimnasio: { id: string; nombre: string };
  admin: { id: string };
  passwordTemporal: string;
  correo: string;
}

const eliminar = (id: string, conUnToken = token) =>
  prueba.app.inject({
    method: 'DELETE',
    url: `/v1/gimnasios/${id}`,
    headers: conToken(conUnToken),
  });

describe('correo de bienvenida al administrador', () => {
  it('envía la contraseña temporal y el enlace de ingreso, y dice que fue simulado', async () => {
    const { email, cuerpo } = await crearPorApi();
    const correo = prueba.canales.correo.correos.find((c) => c.destino === email);
    expect(correo?.texto).toContain(cuerpo.passwordTemporal);
    expect(correo?.texto).toContain(`${prueba.config.APP_URL}/login`);
    expect(correo?.claveIdempotencia).toBe(`bienvenida:${cuerpo.admin.id}`);
    expect(cuerpo.correo).toBe('simulado');
    expect(prueba.lineasLog.join('')).not.toContain(cuerpo.passwordTemporal);
  });

  it('si el correo falla, el gimnasio igual se crea y se avisa', async () => {
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    const { cuerpo } = await crearPorApi();
    expect(cuerpo.correo).toBe('fallido');
    expect(cuerpo.passwordTemporal).toBeTruthy();
  });
});

describe('eliminar un gimnasio', () => {
  it('borra un gimnasio vacío con sus usuarios, planes y sesiones, y conserva la auditoría', async () => {
    const { email, cuerpo } = await crearPorApi();
    const id = cuerpo.gimnasio.id;
    await login(prueba.app, email, cuerpo.passwordTemporal, ipNueva());
    await migrador.prisma.plan.create({
      data: { gimnasioId: id, nombre: 'Mensual', precio: 1000, duracionDias: 30 },
    });

    const respuesta = await eliminar(id);

    expect(respuesta.statusCode).toBe(204);
    expect(await migrador.prisma.gimnasio.count({ where: { id } })).toBe(0);
    expect(await migrador.prisma.usuario.count({ where: { gimnasioId: id } })).toBe(0);
    expect(await migrador.prisma.plan.count({ where: { gimnasioId: id } })).toBe(0);
    const acciones = await migrador.prisma.auditoria.findMany({ where: { gimnasioId: id } });
    expect(acciones.map((a) => a.accion)).toEqual(
      expect.arrayContaining([
        ACCIONES_AUDITORIA.GIMNASIO_CREAR,
        ACCIONES_AUDITORIA.GIMNASIO_ELIMINAR,
      ]),
    );
  });

  it('con socios responde 409 y no borra nada', async () => {
    const { cuerpo } = await crearPorApi();
    const id = cuerpo.gimnasio.id;
    await crearSocio(migrador.prisma, id);

    const respuesta = await eliminar(id);

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toContain('socios');
    expect(await migrador.prisma.usuario.count({ where: { gimnasioId: id } })).toBe(1);
  });

  it('un gimnasio que no existe responde 404', async () => {
    expect((await eliminar(randomUUID())).statusCode).toBe(404);
  });

  it('el administrador de un gimnasio no puede eliminar gimnasios', async () => {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma);
    const ingreso = await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva());
    expect((await eliminar(gimnasio.id, accessTokenDe(ingreso))).statusCode).toBe(403);
    expect(await migrador.prisma.gimnasio.count({ where: { id: gimnasio.id } })).toBe(1);
  });

  it('la función se niega sin contexto de superadmin', async () => {
    await expect(bdApp.prisma.$queryRaw`SELECT eliminar_gimnasio_vacio()`).rejects.toThrow(
      /superadmin/,
    );
  });
});
