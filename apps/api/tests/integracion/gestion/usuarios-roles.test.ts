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
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Roles del gimnasio (pedido del usuario el 2026-12-04): administrador y staff pueden lo
 * mismo, salvo gestionar usuarios; el entrenador hace lo operativo pero no ve lo contable.
 * Cada usuario nuevo recibe un correo para crear su propia contraseña.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

type Metodo = 'GET' | 'POST' | 'PATCH';
const pedir = (metodo: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

const correosPara = (email: string) =>
  prueba.canales.correo.correos.filter((c) => c.destino === email);
const tokenDe = (texto = '') => /#token=([A-Za-z0-9_-]+)/.exec(texto)?.[1] ?? '';

/** Un gimnasio con su administrador, un staff y un entrenador, todos con sesión. */
async function gimnasioConLosTresRoles() {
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
  return {
    gimnasio,
    admin,
    staff,
    entrenador,
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
    tokenEntrenador: accessTokenDe(await login(prueba.app, entrenador.email)),
  };
}

describe('crear usuarios con un rol y avisarles por correo', () => {
  it.each(['admin', 'staff', 'entrenador'] as const)(
    'el administrador crea un %s, que recibe un botón para crear su contraseña',
    async (rol) => {
      const g = await gimnasioConLosTresRoles();
      const email = `nuevo-${rol}-${Date.now()}@example.com`;
      const creado = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
        nombre: 'Persona Nueva',
        email,
        rol,
      });

      expect(creado.statusCode).toBe(201);
      const cuerpo = creado.json<{
        usuario: { id: string; rol: string; esSoporte: boolean };
        passwordTemporal: string;
        correo: string;
      }>();
      expect(cuerpo.usuario).toMatchObject({ rol, esSoporte: false });
      expect(cuerpo.correo).toBe('simulado');

      const [correo, ...otros] = correosPara(email);
      expect(otros).toHaveLength(0);
      expect(correo?.html).toContain('Crear mi contraseña');
      expect(correo?.texto).toContain(rol === 'admin' ? 'administrador' : rol);
      expect(correo?.texto).not.toContain(cuerpo.passwordTemporal);
      expect(correo?.html).not.toContain(cuerpo.passwordTemporal);
      expect(correo?.claveIdempotencia).toBe(`bienvenida:${cuerpo.usuario.id}`);

      // El enlace le permite elegir su contraseña y entrar con ella.
      const elegir = await prueba.app.inject({
        method: 'POST',
        url: '/v1/auth/restablecer-password',
        remoteAddress: ipNueva(),
        payload: { token: tokenDe(correo?.texto), passwordNueva: 'una-clave-nueva-y-larga-123' },
      });
      expect(elegir.statusCode).toBe(204);
      const ingreso = await login(prueba.app, email, 'una-clave-nueva-y-larga-123');
      expect(ingreso.statusCode).toBe(200);
      expect(ingreso.json<{ usuario: { rol: string } }>().usuario.rol).toBe(rol);
    },
  );

  it('sin indicar el rol se crea como staff', async () => {
    const g = await gimnasioConLosTresRoles();
    const creado = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
      nombre: 'Sin Rol',
      email: `sin-rol-${Date.now()}@example.com`,
    });
    expect(creado.statusCode).toBe(201);
    expect(creado.json<{ usuario: { rol: string } }>().usuario.rol).toBe('staff');
  });

  it('no se puede crear un superadmin ni dar un rol que no existe', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const rol of ['superadmin', 'jefe']) {
      const respuesta = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
        nombre: 'Intruso',
        email: `intruso-${rol}-${Date.now()}@example.com`,
        rol,
      });
      expect(respuesta.statusCode, rol).toBe(400);
    }
  });

  it('si el correo falla, la cuenta igual se crea y se devuelve la contraseña de respaldo', async () => {
    const g = await gimnasioConLosTresRoles();
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    const email = `falla-${Date.now()}@example.com`;
    const creado = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
      nombre: 'Sin Correo',
      email,
      rol: 'entrenador',
    });
    expect(creado.statusCode).toBe(201);
    const cuerpo = creado.json<{ correo: string; passwordTemporal: string }>();
    expect(cuerpo.correo).toBe('fallido');
    expect((await login(prueba.app, email, cuerpo.passwordTemporal)).statusCode).toBe(200);
  });

  it('solo el administrador crea usuarios: ni staff ni entrenador', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const token of [g.tokenStaff, g.tokenEntrenador]) {
      const respuesta = await pedir('POST', '/v1/usuarios', token, {
        nombre: 'No Debería',
        email: `no-${Date.now()}@example.com`,
        rol: 'staff',
      });
      expect(respuesta.statusCode).toBe(403);
      expect((await pedir('GET', '/v1/usuarios', token)).statusCode).toBe(403);
    }
  });
});

describe('reenviar el acceso', () => {
  it('envía otro correo con un botón nuevo a quien aún no crea su contraseña', async () => {
    const g = await gimnasioConLosTresRoles();
    const email = `reenvio-${Date.now()}@example.com`;
    const creado = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
      nombre: 'Reenvío',
      email,
      rol: 'staff',
    });
    const { usuario } = creado.json<{ usuario: { id: string } }>();
    const primero = tokenDe(correosPara(email)[0]?.texto);

    const respuesta = await pedir(
      'POST',
      `/v1/usuarios/${usuario.id}/reenviar-acceso`,
      g.tokenAdmin,
    );

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ correo: string }>().correo).toBe('simulado');
    const enviados = correosPara(email);
    expect(enviados).toHaveLength(2);
    const segundo = tokenDe(enviados[1]?.texto);
    expect(segundo).not.toBe('');
    expect(segundo).not.toBe(primero);
    // Solo sirve el último enlace.
    const viejo = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/restablecer-password',
      remoteAddress: ipNueva(),
      payload: { token: primero, passwordNueva: 'una-clave-nueva-y-larga-123' },
    });
    expect(viejo.statusCode).not.toBe(204);
  });

  it('no reenvía a quien ya creó su contraseña, está desactivado o es de otro gimnasio', async () => {
    const g = await gimnasioConLosTresRoles();
    const otro = await gimnasioConLosTresRoles();
    expect(
      (await pedir('POST', `/v1/usuarios/${g.staff.id}/reenviar-acceso`, g.tokenAdmin)).statusCode,
    ).toBe(409);

    const pendiente = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'entrenador',
    });
    await migrador.prisma.usuario.update({
      where: { id: pendiente.id },
      data: { debeCambiarPassword: true, activo: false },
    });
    expect(
      (await pedir('POST', `/v1/usuarios/${pendiente.id}/reenviar-acceso`, g.tokenAdmin))
        .statusCode,
    ).toBe(409);
    expect(
      (await pedir('POST', `/v1/usuarios/${otro.staff.id}/reenviar-acceso`, g.tokenAdmin))
        .statusCode,
    ).toBe(404);
  });

  it('staff y entrenador no pueden reenviar accesos', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const token of [g.tokenStaff, g.tokenEntrenador]) {
      expect(
        (await pedir('POST', `/v1/usuarios/${g.entrenador.id}/reenviar-acceso`, token)).statusCode,
      ).toBe(403);
    }
  });
});

describe('administrar a los demás usuarios', () => {
  it('el administrador desactiva a un entrenador y le corta el acceso al instante', async () => {
    const g = await gimnasioConLosTresRoles();
    expect((await pedir('GET', '/v1/auth/yo', g.tokenEntrenador)).statusCode).toBe(200);
    const respuesta = await pedir('PATCH', `/v1/usuarios/${g.entrenador.id}`, g.tokenAdmin, {
      activo: false,
    });
    expect(respuesta.statusCode).toBe(200);
    expect((await pedir('GET', '/v1/auth/yo', g.tokenEntrenador)).statusCode).toBe(401);
  });

  it('puede editar a otro administrador, pero no a sí mismo', async () => {
    const g = await gimnasioConLosTresRoles();
    const otroAdmin = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    expect(
      (await pedir('PATCH', `/v1/usuarios/${otroAdmin.id}`, g.tokenAdmin, { nombre: 'Xavier' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await pedir('PATCH', `/v1/usuarios/${g.admin.id}`, g.tokenAdmin, { nombre: 'Yo mismo' }))
        .statusCode,
    ).toBe(403);
  });

  it('el acceso de soporte del superadmin no se puede editar ni reenviar', async () => {
    const g = await gimnasioConLosTresRoles();
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const soporte = await migrador.prisma.usuario.create({
      data: {
        gimnasioId: g.gimnasio.id,
        rol: 'admin',
        email: `soporte-${Date.now()}@example.com`,
        nombre: 'Soporte COREXA',
        passwordHash: 'sin-uso',
        debeCambiarPassword: true,
        soporteDeId: superadmin.id,
      },
    });
    const lista = await pedir('GET', '/v1/usuarios', g.tokenAdmin);
    expect(
      lista
        .json<{ usuarios: { id: string; esSoporte: boolean }[] }>()
        .usuarios.find((u) => u.id === soporte.id)?.esSoporte,
    ).toBe(true);
    expect(
      (await pedir('PATCH', `/v1/usuarios/${soporte.id}`, g.tokenAdmin, { activo: false }))
        .statusCode,
    ).toBe(403);
    expect(
      (await pedir('POST', `/v1/usuarios/${soporte.id}/reenviar-acceso`, g.tokenAdmin)).statusCode,
    ).toBe(404);
  });
});

describe('permisos de cada rol en la API', () => {
  it('el staff puede lo mismo que el administrador en lo del gimnasio', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const url of [
      '/v1/dashboard',
      '/v1/morosos',
      '/v1/planes',
      '/v1/socios',
      '/v1/configuracion',
    ]) {
      expect((await pedir('GET', url, g.tokenStaff)).statusCode, url).toBe(200);
    }
    // Ve el dinero igual que el administrador.
    const resumen = await pedir('GET', '/v1/dashboard', g.tokenStaff);
    expect(resumen.json<{ finanzas: unknown }>().finanzas).not.toBeNull();
    // Y puede crear planes, que antes era solo del administrador.
    const plan = await pedir('POST', '/v1/planes', g.tokenStaff, {
      nombre: 'Plan del staff',
      precio: 20000,
      duracionDias: 30,
    });
    expect(plan.statusCode).toBe(201);
  });

  it('el entrenador opera el gimnasio pero no ve lo contable', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const url of ['/v1/dashboard', '/v1/morosos', '/v1/planes', '/v1/socios']) {
      expect((await pedir('GET', url, g.tokenEntrenador)).statusCode, url).toBe(200);
    }
    // El dashboard llega, pero sin ingresos ni proyección.
    const resumen = await pedir('GET', '/v1/dashboard', g.tokenEntrenador);
    expect(resumen.json<{ finanzas: unknown }>().finanzas).toBeNull();
    // Reportes, Excel de pagos, configuración y planes comerciales le están vedados.
    for (const url of ['/v1/configuracion', '/v1/exportaciones/socios', '/v1/suscripcion']) {
      expect((await pedir('GET', url, g.tokenEntrenador)).statusCode, url).toBe(403);
    }
    const plan = await pedir('POST', '/v1/planes', g.tokenEntrenador, {
      nombre: 'Plan del entrenador',
      precio: 20000,
      duracionDias: 30,
    });
    expect(plan.statusCode).toBe(403);
  });

  it('staff y entrenador no ven la suscripción a COREXA', async () => {
    const g = await gimnasioConLosTresRoles();
    for (const token of [g.tokenStaff, g.tokenEntrenador]) {
      expect((await pedir('GET', '/v1/suscripcion', token)).statusCode).toBe(403);
    }
    expect((await pedir('GET', '/v1/suscripcion', g.tokenAdmin)).statusCode).not.toBe(403);
  });
});
