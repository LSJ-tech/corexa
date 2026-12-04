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
import { crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * El superadmin crea usuarios con rol (y les llega el correo), reenvía accesos y asigna el
 * rol a los usuarios que ya existen, desde la página del gimnasio (pedido del 2026-12-04).
 */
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

type Metodo = 'POST' | 'PATCH';
const pedir = (metodo: Metodo, url: string, payload?: object, conUnToken = token) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(conUnToken),
    ...(payload ? { payload } : {}),
  });

const correosPara = (email: string) =>
  prueba.canales.correo.correos.filter((c) => c.destino === email);

/** Un gimnasio con su administrador (con sesión) y un usuario staff. */
async function gimnasioConUsuarios() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin,
    staff,
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email, PASSWORD_DE_PRUEBA, ipNueva())),
  };
}

describe('el superadmin crea usuarios de un gimnasio', () => {
  it.each(['admin', 'staff', 'entrenador'] as const)(
    'crea un %s, le envía el correo y queda auditado',
    async (rol) => {
      const g = await gimnasioConUsuarios();
      const email = `super-${rol}-${Date.now()}@example.com`;
      const respuesta = await pedir('POST', `/v1/gimnasios/${g.gimnasio.id}/usuarios`, {
        nombre: 'Persona Nueva',
        email,
        rol,
      });

      expect(respuesta.statusCode).toBe(201);
      const cuerpo = respuesta.json<{
        usuario: { id: string; rol: string };
        passwordTemporal: string;
        correo: string;
      }>();
      expect(cuerpo.usuario.rol).toBe(rol);
      expect(cuerpo.correo).toBe('simulado');
      const [correo] = correosPara(email);
      expect(correo?.html).toContain('Crear mi contraseña');
      expect(correo?.texto).not.toContain(cuerpo.passwordTemporal);

      const creado = await migrador.prisma.usuario.findUniqueOrThrow({
        where: { id: cuerpo.usuario.id },
      });
      expect(creado).toMatchObject({ gimnasioId: g.gimnasio.id, rol, debeCambiarPassword: true });
      const auditoria = await migrador.prisma.auditoria.findFirst({
        where: { accion: ACCIONES_AUDITORIA.USUARIO_CREAR, entidadId: cuerpo.usuario.id },
      });
      expect(auditoria?.gimnasioId).toBe(g.gimnasio.id);
    },
  );

  it('un correo repetido, un gimnasio inexistente o desactivado y un rol inválido se rechazan', async () => {
    const g = await gimnasioConUsuarios();
    const url = `/v1/gimnasios/${g.gimnasio.id}/usuarios`;
    expect(
      (await pedir('POST', url, { nombre: 'Repetido', email: g.admin.email, rol: 'staff' }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await pedir('POST', url, {
          nombre: 'Intruso',
          email: `intruso-${Date.now()}@example.com`,
          rol: 'superadmin',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await pedir('POST', '/v1/gimnasios/00000000-0000-4000-8000-000000000000/usuarios', {
          nombre: 'Nadie',
          email: `nadie-${Date.now()}@example.com`,
          rol: 'staff',
        })
      ).statusCode,
    ).toBe(404);
    await migrador.prisma.gimnasio.update({
      where: { id: g.gimnasio.id },
      data: { activo: false },
    });
    expect(
      (
        await pedir('POST', url, {
          nombre: 'Tarde',
          email: `tarde-${Date.now()}@example.com`,
          rol: 'staff',
        })
      ).statusCode,
    ).toBe(409);
  });

  it('el administrador del gimnasio no puede usar estas rutas', async () => {
    const g = await gimnasioConUsuarios();
    const respuesta = await pedir(
      'POST',
      `/v1/gimnasios/${g.gimnasio.id}/usuarios`,
      { nombre: 'No', email: `no-${Date.now()}@example.com`, rol: 'staff' },
      g.tokenAdmin,
    );
    expect(respuesta.statusCode).toBe(403);
    expect(
      (
        await pedir(
          'PATCH',
          `/v1/gimnasios/${g.gimnasio.id}/usuarios/${g.staff.id}/rol`,
          { rol: 'entrenador' },
          g.tokenAdmin,
        )
      ).statusCode,
    ).toBe(403);
  });
});

describe('el superadmin reenvía el acceso', () => {
  it('envía otro correo a quien aún no crea su contraseña y no a quien ya la creó', async () => {
    const g = await gimnasioConUsuarios();
    const email = `reenvio-super-${Date.now()}@example.com`;
    const creado = await pedir('POST', `/v1/gimnasios/${g.gimnasio.id}/usuarios`, {
      nombre: 'Reenvío',
      email,
      rol: 'entrenador',
    });
    const { usuario } = creado.json<{ usuario: { id: string } }>();

    const respuesta = await pedir(
      'POST',
      `/v1/gimnasios/${g.gimnasio.id}/usuarios/${usuario.id}/reenviar-acceso`,
    );

    expect(respuesta.statusCode).toBe(200);
    expect(correosPara(email)).toHaveLength(2);
    expect(
      (await pedir('POST', `/v1/gimnasios/${g.gimnasio.id}/usuarios/${g.staff.id}/reenviar-acceso`))
        .statusCode,
    ).toBe(409);
  });
});

describe('el superadmin asigna el rol a un usuario que ya existe', () => {
  const cambiar = (gimnasioId: string, usuarioId: string, rol: string) =>
    pedir('PATCH', `/v1/gimnasios/${gimnasioId}/usuarios/${usuarioId}/rol`, { rol });

  it('cambia un staff a entrenador: lo registra y el cambio vale en el acto', async () => {
    const g = await gimnasioConUsuarios();
    const tokenStaff = accessTokenDe(
      await login(prueba.app, g.staff.email, PASSWORD_DE_PRUEBA, ipNueva()),
    );
    expect(
      (
        await prueba.app.inject({
          method: 'GET',
          url: '/v1/auth/yo',
          headers: conToken(tokenStaff),
        })
      ).statusCode,
    ).toBe(200);

    const respuesta = await cambiar(g.gimnasio.id, g.staff.id, 'entrenador');

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ usuario: { rol: string } }>().usuario.rol).toBe('entrenador');
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.USUARIO_CAMBIAR_ROL, entidadId: g.staff.id },
    });
    expect(auditoria?.datos).toMatchObject({ rol: { antes: 'staff', despues: 'entrenador' } });
    // Su sesión con el rol anterior deja de servir; al entrar de nuevo ya es entrenador.
    expect(
      (
        await prueba.app.inject({
          method: 'GET',
          url: '/v1/auth/yo',
          headers: conToken(tokenStaff),
        })
      ).statusCode,
    ).toBe(401);
    const nuevo = await login(prueba.app, g.staff.email, PASSWORD_DE_PRUEBA, ipNueva());
    expect(nuevo.json<{ usuario: { rol: string } }>().usuario.rol).toBe('entrenador');
  });

  it('el mismo rol no cambia nada ni deja auditoría', async () => {
    const g = await gimnasioConUsuarios();
    expect((await cambiar(g.gimnasio.id, g.staff.id, 'staff')).statusCode).toBe(200);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.USUARIO_CAMBIAR_ROL, entidadId: g.staff.id },
      }),
    ).toBe(0);
  });

  it('no deja al gimnasio sin un administrador activo', async () => {
    const g = await gimnasioConUsuarios();
    const sinCambio = await cambiar(g.gimnasio.id, g.admin.id, 'staff');
    expect(sinCambio.statusCode).toBe(409);
    expect(
      (await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: g.admin.id } })).rol,
    ).toBe('admin');

    // Con otro administrador activo sí se puede, y con uno desactivado no cuenta.
    const otro = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol: 'admin' });
    await migrador.prisma.usuario.update({ where: { id: otro.id }, data: { activo: false } });
    expect((await cambiar(g.gimnasio.id, g.admin.id, 'staff')).statusCode).toBe(409);
    await migrador.prisma.usuario.update({ where: { id: otro.id }, data: { activo: true } });
    expect((await cambiar(g.gimnasio.id, g.admin.id, 'staff')).statusCode).toBe(200);
  });

  it('un staff pasa a administrador', async () => {
    const g = await gimnasioConUsuarios();
    const respuesta = await cambiar(g.gimnasio.id, g.staff.id, 'admin');
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ usuario: { rol: string } }>().usuario.rol).toBe('admin');
  });

  it('no toca al superadmin, al soporte, a otro gimnasio ni da roles que no existen', async () => {
    const g = await gimnasioConUsuarios();
    const otro = await gimnasioConUsuarios();
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const soporte = await migrador.prisma.usuario.create({
      data: {
        gimnasioId: g.gimnasio.id,
        rol: 'admin',
        email: `soporte-rol-${Date.now()}@example.com`,
        nombre: 'Soporte COREXA',
        passwordHash: 'sin-uso',
        debeCambiarPassword: false,
        soporteDeId: superadmin.id,
      },
    });

    expect((await cambiar(g.gimnasio.id, soporte.id, 'staff')).statusCode).toBe(409);
    expect((await cambiar(g.gimnasio.id, superadmin.id, 'staff')).statusCode).toBe(404);
    expect((await cambiar(g.gimnasio.id, otro.staff.id, 'entrenador')).statusCode).toBe(404);
    expect((await cambiar(g.gimnasio.id, g.staff.id, 'superadmin')).statusCode).toBe(400);
    expect(
      (await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: soporte.id } })).rol,
    ).toBe('admin');
    expect(
      (await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: otro.staff.id } })).rol,
    ).toBe('staff');
  });

  it('la aplicación no puede actualizar el rol directo: solo con la función', async () => {
    const g = await gimnasioConUsuarios();
    await expect(
      bdApp.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.gimnasio_id', ${g.gimnasio.id}, true)`;
        await tx.$executeRaw`UPDATE usuarios SET rol = 'admin' WHERE id = ${g.staff.id}::uuid`;
      }),
    ).rejects.toThrow();
    expect(
      (await migrador.prisma.usuario.findUniqueOrThrow({ where: { id: g.staff.id } })).rol,
    ).toBe('staff');
  });
});
