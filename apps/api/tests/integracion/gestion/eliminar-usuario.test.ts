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
import { buscarTexto } from '../../apoyo/buscar-texto.js';
import {
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/** Eliminar un usuario staff que no ha hecho nada (solo el superadmin). */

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
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

const eliminar = (gimnasioId: string, usuarioId: string, conUnToken = token) =>
  prueba.app.inject({
    method: 'DELETE',
    url: `/v1/gimnasios/${gimnasioId}/usuarios/${usuarioId}`,
    headers: conToken(conUnToken),
  });

const existe = (id: string) => migrador.prisma.usuario.count({ where: { id } });

const conAvisos = (usuarioId: string, gimnasioId: string) =>
  migrador.prisma.suscripcionPush.create({
    data: {
      usuarioId,
      gimnasioId,
      endpoint: `https://push.example.com/${randomUUID()}`,
      p256dh: 'clave-de-prueba',
      auth: 'auth-de-prueba',
    },
  });

/** El registro del alta, que lleva el correo. */
const anotarAlta = (usuario: { id: string; gimnasioId: string | null; email: string }) =>
  migrador.prisma.auditoria.create({
    data: {
      gimnasioId: usuario.gimnasioId,
      accion: ACCIONES_AUDITORIA.USUARIO_CREAR,
      entidad: 'usuario',
      entidadId: usuario.id,
      datos: { email: usuario.email },
    },
  });

describe('eliminar un usuario staff sin actividad', () => {
  it('lo borra con sus sesiones, libera el correo y lo deja en la auditoría', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    await migrador.prisma.usuario.update({
      where: { id: staff.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    await login(prueba.app, staff.email, PASSWORD_DE_PRUEBA, ipNueva());
    expect(await migrador.prisma.sesion.count({ where: { usuarioId: staff.id } })).toBe(1);

    const respuesta = await eliminar(gimnasio.id, staff.id);

    expect(respuesta.statusCode).toBe(204);
    expect(await existe(staff.id)).toBe(0);
    expect(await migrador.prisma.sesion.count({ where: { usuarioId: staff.id } })).toBe(0);
    await migrador.prisma.usuario.create({
      data: {
        gimnasioId: gimnasio.id,
        rol: 'staff',
        email: staff.email,
        nombre: 'De nuevo',
        passwordHash: 'x',
      },
    });
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.USUARIO_ELIMINAR, entidadId: staff.id },
    });
    expect(auditoria.gimnasioId).toBe(gimnasio.id);
    expect(auditoria.datos).toEqual({ nombre: staff.nombre });
  });

  it('si ya registró algo no se borra, y sus sesiones siguen intactas', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    await migrador.prisma.usuario.update({
      where: { id: staff.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    await login(prueba.app, staff.email, PASSWORD_DE_PRUEBA, ipNueva());
    const plan = await crearPlan(migrador.prisma, gimnasio.id);
    const socio = await crearSocio(migrador.prisma, gimnasio.id);
    await crearMembresia(migrador.prisma, {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: staff.id,
    });

    const respuesta = await eliminar(gimnasio.id, staff.id);

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toContain(
      'desactivarlo',
    );
    expect(await existe(staff.id)).toBe(1);
    expect(await migrador.prisma.sesion.count({ where: { usuarioId: staff.id } })).toBe(1);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.USUARIO_ELIMINAR, entidadId: staff.id },
      }),
    ).toBe(0);
  });

  it('quien contactó a un socio no se borra', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    const socio = await crearSocio(migrador.prisma, gimnasio.id);
    await migrador.prisma.contactoRescate.create({
      data: { gimnasioId: gimnasio.id, socioId: socio.id, usuarioId: staff.id },
    });

    const respuesta = await eliminar(gimnasio.id, staff.id);

    expect(respuesta.statusCode).toBe(409);
    expect(await existe(staff.id)).toBe(1);
  });

  it('también borra a un entrenador que no ha hecho nada', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const entrenador = await crearUsuario(migrador.prisma, {
      gimnasioId: gimnasio.id,
      rol: 'entrenador',
    });

    const respuesta = await eliminar(gimnasio.id, entrenador.id);

    expect(respuesta.statusCode).toBe(204);
    expect(await existe(entrenador.id)).toBe(0);
  });

  it('borra a quien solo tenía avisos en su celular y no deja su correo', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const entrenador = await crearUsuario(migrador.prisma, {
      gimnasioId: gimnasio.id,
      rol: 'entrenador',
    });
    await conAvisos(entrenador.id, gimnasio.id);
    await anotarAlta(entrenador);

    const respuesta = await eliminar(gimnasio.id, entrenador.id);

    expect(respuesta.statusCode).toBe(204);
    expect(await existe(entrenador.id)).toBe(0);
    expect(await buscarTexto(migrador.prisma, entrenador.email)).toEqual([]);
  });

  it('si no se puede borrar, la bitácora y sus avisos quedan como estaban', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    await conAvisos(staff.id, gimnasio.id);
    await anotarAlta(staff);
    const socio = await crearSocio(migrador.prisma, gimnasio.id);
    await migrador.prisma.contactoRescate.create({
      data: { gimnasioId: gimnasio.id, socioId: socio.id, usuarioId: staff.id },
    });
    const bitacora = () => migrador.prisma.auditoria.findMany({ where: { entidadId: staff.id } });
    const antes = await bitacora();

    const respuesta = await eliminar(gimnasio.id, staff.id);

    expect(respuesta.statusCode).toBe(409);
    expect(await bitacora()).toEqual(antes);
    expect(await migrador.prisma.suscripcionPush.count({ where: { usuarioId: staff.id } })).toBe(1);
  });

  it('no borra a un administrador ni al superadmin', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });

    const respuesta = await eliminar(gimnasio.id, admin.id);

    expect(respuesta.statusCode).toBe(409);
    expect(await existe(admin.id)).toBe(1);
  });

  it('un usuario de otro gimnasio responde 404 y no se toca', async () => {
    const a = await crearGimnasio(migrador.prisma);
    const b = await crearGimnasio(migrador.prisma);
    const deB = await crearUsuario(migrador.prisma, { gimnasioId: b.id, rol: 'staff' });

    const respuesta = await eliminar(a.id, deB.id);

    expect(respuesta.statusCode).toBe(404);
    expect(await existe(deB.id)).toBe(1);
  });

  it('un usuario que no existe responde 404', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    expect((await eliminar(gimnasio.id, randomUUID())).statusCode).toBe(404);
  });

  it('el administrador de un gimnasio no puede eliminar usuarios', async () => {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    const ingreso = await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva());

    const respuesta = await eliminar(gimnasio.id, staff.id, accessTokenDe(ingreso));

    expect(respuesta.statusCode).toBe(403);
    expect(await existe(staff.id)).toBe(1);
  });

  it('la función se niega sin contexto de superadmin', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });

    await expect(
      bdApp.prisma.$queryRaw`SELECT eliminar_usuario_sin_actividad(${staff.id}::uuid)`,
    ).rejects.toThrow(/superadmin/);
    expect(await existe(staff.id)).toBe(1);
  });
});

describe('usuarios de un gimnasio (superadmin)', () => {
  it('lista a los usuarios de ese gimnasio y no los de otro', async () => {
    const a = await crearGimnasio(migrador.prisma);
    const b = await crearGimnasio(migrador.prisma);
    const deA = await crearUsuario(migrador.prisma, { gimnasioId: a.id, rol: 'staff' });
    await crearUsuario(migrador.prisma, { gimnasioId: b.id, rol: 'staff' });

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/gimnasios/${a.id}/usuarios`,
      headers: conToken(token),
    });

    expect(respuesta.statusCode).toBe(200);
    const { usuarios } = respuesta.json<{ usuarios: { id: string }[] }>();
    expect(usuarios.map((u) => u.id)).toEqual([deA.id]);
  });

  it('un administrador no puede listarlos por esta ruta', async () => {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma);
    const ingreso = await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva());

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/gimnasios/${gimnasio.id}/usuarios`,
      headers: conToken(accessTokenDe(ingreso)),
    });

    expect(respuesta.statusCode).toBe(403);
  });
});
