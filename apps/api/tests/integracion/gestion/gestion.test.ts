import {
  ACCIONES_AUDITORIA,
  calcularEstadoCobranza,
  CODIGOS_ERROR,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  sumarDias,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { LARGO_EXCEDIDO } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearPlan,
  crearSocio,
  crearUsuario,
  rutFicticio,
} from '../../apoyo/fabricas.js';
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

type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH';
const pedir = (metodo: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

/** Admin y staff con sesión en un gimnasio nuevo. */
async function gimnasioConSesiones() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin,
    staff,
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

async function superadminConSesion() {
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return { superadmin, token: accessTokenDe(await login(prueba.app, superadmin.email)) };
}

function datosSocio(planId: string, extra: Record<string, unknown> = {}) {
  return {
    rut: rutFicticio(),
    nombre: 'Valentina',
    apellido: 'Ríos',
    telefono: '+56 9 8765 4321',
    email: null,
    fechaNacimiento: null,
    aceptaWhatsapp: true,
    aceptaCorreo: false,
    membresia: { planId, inicio: hoyEnChile() },
    ...extra,
  };
}

describe('superadmin: gimnasios', () => {
  it('crea un gimnasio con su admin, que entra con contraseña temporal', async () => {
    const { token, superadmin } = await superadminConSesion();
    const respuesta = await pedir('POST', '/v1/gimnasios', token, {
      nombre: 'Gimnasio Prueba Alta',
      telefono: '2 2345 6789',
      admin: { nombre: 'Dueña Prueba', email: `duena-${Date.now()}@example.com` },
    });
    expect(respuesta.statusCode).toBe(201);
    const cuerpo = respuesta.json<{
      gimnasio: { id: string; telefono: string };
      admin: { email: string; debeCambiarPassword: boolean };
      passwordTemporal: string;
    }>();
    expect(cuerpo.gimnasio.telefono).toBe('+56223456789');
    expect(cuerpo.admin.debeCambiarPassword).toBe(true);
    expect(cuerpo.passwordTemporal).toHaveLength(14);

    const entrada = await login(prueba.app, cuerpo.admin.email, cuerpo.passwordTemporal);
    expect(entrada.statusCode).toBe(200);
    expect(entrada.json()).toMatchObject({
      usuario: { debeCambiarPassword: true, gimnasio: { id: cuerpo.gimnasio.id } },
    });

    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.GIMNASIO_CREAR, entidadId: cuerpo.gimnasio.id },
    });
    expect(auditoria).toMatchObject({ gimnasioId: cuerpo.gimnasio.id, usuarioId: superadmin.id });
  });

  it('lista todos los gimnasios; admin y staff no pueden', async () => {
    const { token } = await superadminConSesion();
    const g = await gimnasioConSesiones();
    const lista = await pedir('GET', '/v1/gimnasios', token);
    expect(lista.statusCode).toBe(200);
    expect(lista.json<{ gimnasios: { id: string }[] }>().gimnasios.map((x) => x.id)).toContain(
      g.gimnasio.id,
    );
    expect((await pedir('GET', '/v1/gimnasios', g.tokenAdmin)).statusCode).toBe(403);
    expect((await pedir('GET', '/v1/gimnasios', g.tokenStaff)).statusCode).toBe(403);
  });

  it('desactivar un gimnasio corta el acceso de sus usuarios', async () => {
    const { token } = await superadminConSesion();
    const g = await gimnasioConSesiones();
    const respuesta = await pedir('PATCH', `/v1/gimnasios/${g.gimnasio.id}/estado`, token, {
      activo: false,
    });
    expect(respuesta.statusCode).toBe(200);
    expect((await pedir('GET', '/v1/auth/yo', g.tokenAdmin)).statusCode).toBe(401);
    expect((await login(prueba.app, g.admin.email)).statusCode).toBe(401);
    expect(
      await migrador.prisma.sesion.count({ where: { usuarioId: g.admin.id, revocadaEn: null } }),
    ).toBe(0);
  });

  it('el superadmin no ve socios de los gimnasios', async () => {
    const { token } = await superadminConSesion();
    expect((await pedir('GET', '/v1/socios', token)).statusCode).toBe(403);
  });
});

describe('usuarios del gimnasio', () => {
  it('el admin crea un staff que entra con contraseña temporal', async () => {
    const g = await gimnasioConSesiones();
    const email = `staff-${Date.now()}@example.com`;
    const creado = await pedir('POST', '/v1/usuarios', g.tokenAdmin, {
      nombre: 'Recepción Nueva',
      email,
    });
    expect(creado.statusCode).toBe(201);
    const { usuario, passwordTemporal } = creado.json<{
      usuario: { rol: string };
      passwordTemporal: string;
    }>();
    expect(usuario.rol).toBe('staff');
    expect((await login(prueba.app, email, passwordTemporal)).statusCode).toBe(200);

    const repetido = await pedir('POST', '/v1/usuarios', g.tokenAdmin, { nombre: 'Otra', email });
    expect(repetido.statusCode).toBe(409);
  });

  it('el admin solo ve usuarios de su gimnasio y staff no puede gestionarlos', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    const lista = await pedir('GET', '/v1/usuarios', a.tokenAdmin);
    const ids = lista.json<{ usuarios: { id: string }[] }>().usuarios.map((u) => u.id);
    expect(ids.sort()).toEqual([a.admin.id, a.staff.id].sort());
    expect(ids).not.toContain(b.admin.id);
    expect((await pedir('GET', '/v1/usuarios', a.tokenStaff)).statusCode).toBe(403);
    expect(
      (await pedir('PATCH', `/v1/usuarios/${b.staff.id}`, a.tokenAdmin, { activo: false }))
        .statusCode,
    ).toBe(404);
  });

  it('desactivar a un staff le corta el acceso al instante', async () => {
    const g = await gimnasioConSesiones();
    expect((await pedir('GET', '/v1/auth/yo', g.tokenStaff)).statusCode).toBe(200);
    const respuesta = await pedir('PATCH', `/v1/usuarios/${g.staff.id}`, g.tokenAdmin, {
      activo: false,
    });
    expect(respuesta.statusCode).toBe(200);
    expect((await pedir('GET', '/v1/auth/yo', g.tokenStaff)).statusCode).toBe(401);
    expect(
      await migrador.prisma.sesion.count({ where: { usuarioId: g.staff.id, revocadaEn: null } }),
    ).toBe(0);
  });

  it('el admin no puede desactivarse a sí mismo, pero sí editar a otro admin', async () => {
    const g = await gimnasioConSesiones();
    expect(
      (await pedir('PATCH', `/v1/usuarios/${g.admin.id}`, g.tokenAdmin, { activo: false }))
        .statusCode,
    ).toBe(409);
    const otroAdmin = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    expect(
      (await pedir('PATCH', `/v1/usuarios/${otroAdmin.id}`, g.tokenAdmin, { nombre: 'Xavier' }))
        .statusCode,
    ).toBe(200);
  });
});

describe('planes', () => {
  it('el admin crea y edita planes; el entrenador solo los ve', async () => {
    const g = await gimnasioConSesiones();
    const creado = await pedir('POST', '/v1/planes', g.tokenAdmin, {
      nombre: 'Mensual',
      precio: 25000,
      duracionDias: 30,
    });
    expect(creado.statusCode).toBe(201);
    const { plan } = creado.json<{ plan: { id: string } }>();

    expect((await pedir('GET', '/v1/planes', g.tokenStaff)).statusCode).toBe(200);
    expect(
      (
        await pedir('POST', '/v1/planes', g.tokenStaff, {
          nombre: 'Otro',
          precio: 1000,
          duracionDias: 7,
        })
      ).statusCode,
    ).toBe(403);

    const editado = await pedir('PUT', `/v1/planes/${plan.id}`, g.tokenAdmin, {
      nombre: 'Mensual',
      precio: 27000,
      duracionDias: 30,
      activo: false,
    });
    expect(editado.json()).toMatchObject({ plan: { precio: 27000, activo: false } });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.PLAN_EDITAR, entidadId: plan.id },
    });
    expect(auditoria?.datos).toMatchObject({ precio: { antes: 25000, despues: 27000 } });
  });

  it('valida precio y duración, y no repite nombres', async () => {
    const g = await gimnasioConSesiones();
    expect(
      (
        await pedir('POST', '/v1/planes', g.tokenAdmin, {
          nombre: 'Gratis',
          precio: 0,
          duracionDias: 30,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await pedir('POST', '/v1/planes', g.tokenAdmin, {
          nombre: 'Cero',
          precio: 1000,
          duracionDias: 0,
        })
      ).statusCode,
    ).toBe(400);
    await pedir('POST', '/v1/planes', g.tokenAdmin, {
      nombre: 'Único',
      precio: 1000,
      duracionDias: 30,
    });
    expect(
      (
        await pedir('POST', '/v1/planes', g.tokenAdmin, {
          nombre: 'Único',
          precio: 2000,
          duracionDias: 30,
        })
      ).statusCode,
    ).toBe(409);
  });

  it('un gimnasio no ve ni edita planes de otro', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    const planB = await crearPlan(migrador.prisma, b.gimnasio.id);
    const lista = await pedir('GET', '/v1/planes', a.tokenAdmin);
    expect(lista.json<{ planes: { id: string }[] }>().planes.map((p) => p.id)).not.toContain(
      planB.id,
    );
    const edicion = await pedir('PUT', `/v1/planes/${planB.id}`, a.tokenAdmin, {
      nombre: 'X',
      precio: 1,
      duracionDias: 1,
    });
    expect(edicion.statusCode).toBe(404);
  });
});

describe('socios', () => {
  it('crea un socio con su membresía inicial y su estado de cobranza', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const respuesta = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { rut: '12.345.678-5' }),
    );
    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json()).toMatchObject({
      socio: {
        rut: '12345678-5',
        telefono: '+56987654321',
        estadoCobranza: 'al_dia',
        diasParaVencer: 30,
        vencimiento: sumarDias(hoyEnChile(), 30),
        aceptaWhatsapp: true,
        membresia: { estado: 'activa', plan: { id: plan.id } },
      },
    });
    expect(
      respuesta.json<{ socio: { aceptaWhatsappEn: string | null } }>().socio.aceptaWhatsappEn,
    ).not.toBeNull();

    const repetido = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { rut: '12345678-5' }),
    );
    expect(repetido.statusCode).toBe(409);
  });

  it('valida consentimientos, plan activo y no acepta un gimnasio en el body', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const sinCorreo = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { aceptaCorreo: true }),
    );
    expect(sinCorreo.json()).toMatchObject({ error: { detalles: [{ campo: 'aceptaCorreo' }] } });
    const fijo = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { telefono: '2 2345 6789' }),
    );
    expect(fijo.json()).toMatchObject({ error: { detalles: [{ campo: 'aceptaWhatsapp' }] } });

    await migrador.prisma.plan.update({ where: { id: plan.id }, data: { activo: false } });
    expect((await pedir('POST', '/v1/socios', g.tokenStaff, datosSocio(plan.id))).statusCode).toBe(
      400,
    );

    const otro = await gimnasioConSesiones();
    const conGimnasio = await pedir('POST', '/v1/socios', g.tokenStaff, {
      ...datosSocio(plan.id),
      gimnasioId: otro.gimnasio.id,
    });
    expect(conGimnasio.statusCode).toBe(400);
    expect(conGimnasio.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.VALIDACION } });
  });

  it('no permite usar el plan de otro gimnasio', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    const planB = await crearPlan(migrador.prisma, b.gimnasio.id);
    const respuesta = await pedir('POST', '/v1/socios', a.tokenAdmin, datosSocio(planB.id));
    expect(respuesta.statusCode).toBe(400);
    expect(await migrador.prisma.socio.count({ where: { gimnasioId: b.gimnasio.id } })).toBe(0);
  });

  it('busca por nombre, RUT con o sin puntos y teléfono', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, {
        rut: '11.111.111-1',
        nombre: 'Josefina',
        apellido: 'Larraín',
        telefono: '+56 9 5555 1234',
      }),
    );
    await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { nombre: 'Pedro', apellido: 'Soto', telefono: '+56 9 8765 1111' }),
    );

    const buscar = async (q: string) =>
      (await pedir('GET', `/v1/socios?q=${encodeURIComponent(q)}`, g.tokenStaff))
        .json<{ socios: { nombre: string }[] }>()
        .socios.map((s) => s.nombre);

    expect(await buscar('josefina')).toEqual(['Josefina']);
    expect(await buscar('larraín jose')).toEqual(['Josefina']);
    expect(await buscar('Larraín')).toEqual(['Josefina']);
    expect(await buscar('11.111.111-1')).toEqual(['Josefina']);
    expect(await buscar('111111111')).toEqual(['Josefina']);
    expect(await buscar('5555 1234')).toEqual(['Josefina']);
    expect(await buscar('%')).toEqual([]);
    expect((await buscar('')).sort()).toEqual(['Josefina', 'Pedro']);
  });

  it('crea, busca y edita un socio con RUT de 9 cifras', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const creado = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { rut: '100.123.456-7' }),
    );
    expect(creado.statusCode).toBe(201);
    const { socio } = creado.json<{ socio: { id: string; rut: string } }>();
    expect(socio.rut).toBe('100123456-7');

    const buscar = async (q: string) =>
      (await pedir('GET', `/v1/socios?q=${encodeURIComponent(q)}`, g.tokenStaff))
        .json<{ socios: { id: string }[] }>()
        .socios.map((s) => s.id);
    for (const texto of ['100.123.456-7', '100123456-7', '1001234567']) {
      expect(await buscar(texto)).toEqual([socio.id]);
    }

    const editado = await pedir('PUT', `/v1/socios/${socio.id}`, g.tokenStaff, {
      rut: '200.123.456-3',
      nombre: 'Valentina',
      apellido: 'Ríos',
      telefono: '+56987654321',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      activo: true,
    });
    expect(editado.statusCode).toBe(200);
    expect(editado.json()).toMatchObject({ socio: { rut: '200123456-3' } });
  });

  it('un socio con RUT de 9 cifras se elimina y se restaura con su RUT', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const creado = await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, { rut: '100123456-7' }),
    );
    const { id } = creado.json<{ socio: { id: string } }>().socio;
    const guardado = () => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });

    const eliminado = await pedir('POST', `/v1/socios/${id}/eliminar-datos`, g.tokenAdmin, {
      rut: '100.123.456-7',
    });
    expect(eliminado.statusCode).toBe(200);
    const conEseRut = { gimnasioId: g.gimnasio.id, rut: '100123456-7' };
    expect(await migrador.prisma.socio.count({ where: conEseRut })).toBe(0);

    const [restaurado] = await migrador.prisma.$queryRaw<{ r: string }[]>`
      SELECT restaurar_socio(id) AS r FROM socios_papelera WHERE socio_id = ${id}::uuid`;
    expect(restaurado?.r).toBe('restaurado');
    expect((await guardado()).rut).toBe('100123456-7');
  });

  it('la base admite 9 cifras y rechaza 10, en socios y en gimnasios', async () => {
    const g = await gimnasioConSesiones();
    const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
    const guardarRuts = [
      (rut: string) => migrador.prisma.socio.update({ where: { id: socio.id }, data: { rut } }),
      (rut: string) =>
        migrador.prisma.gimnasio.update({ where: { id: g.gimnasio.id }, data: { rut } }),
    ];
    await Promise.all(
      guardarRuts.map(async (guardar) => {
        await expect(guardar('100123456-7')).resolves.toMatchObject({ rut: '100123456-7' });
        // Con 10 cifras ya no cabe en la columna: lo rechaza antes de llegar al CHECK.
        await expect(guardar('1234567890-3')).rejects.toThrow(LARGO_EXCEDIDO);
      }),
    );
  });

  it('busca sin distinguir tildes ni eñes, en los dos sentidos', async () => {
    const g = await gimnasioConSesiones();
    // Se guardan directo en la base: el alta por la API avisaría que los dos primeros se parecen.
    for (const [nombre, apellido] of [
      ['José', 'Muñoz'],
      ['Jose', 'Munoz'],
      ['Ángela', 'Güell'],
    ] as const) {
      await migrador.prisma.socio.create({
        data: { gimnasioId: g.gimnasio.id, rut: rutFicticio(), nombre, apellido },
      });
    }

    const buscar = async (q: string) =>
      (await pedir('GET', `/v1/socios?q=${encodeURIComponent(q)}`, g.tokenStaff))
        .json<{ socios: { nombre: string; apellido: string }[] }>()
        .socios.map((s) => `${s.nombre} ${s.apellido}`)
        .sort((a, b) => a.localeCompare(b, 'es'));
    const ambos = ['Jose Munoz', 'José Muñoz'].sort((a, b) => a.localeCompare(b, 'es'));

    // Sin tildes encuentra a quien las tiene, y con tildes a quien se guardó sin ellas.
    expect(await buscar('jose munoz')).toEqual(ambos);
    expect(await buscar('JOSÉ')).toEqual(ambos);
    expect(await buscar('muñoz jos')).toEqual(ambos);
    expect(await buscar('angela guell')).toEqual(['Ángela Güell']);
    // Algunos teclados mandan la letra y la tilde por separado.
    expect(await buscar('Jose\u0301')).toEqual(ambos);
    expect(await buscar('jo_e')).toEqual([]);
  });

  it('filtra por estado de cobranza y un gimnasio no ve socios de otro', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    const planA = await crearPlan(migrador.prisma, a.gimnasio.id);
    await pedir('POST', '/v1/socios', a.tokenStaff, datosSocio(planA.id));
    const socioB = await crearSocio(migrador.prisma, b.gimnasio.id);

    const morosos = await pedir('GET', '/v1/socios?estado=moroso', a.tokenStaff);
    expect(morosos.json()).toMatchObject({ socios: [], total: 0 });
    const alDia = await pedir('GET', '/v1/socios?estado=al_dia', a.tokenStaff);
    expect(alDia.json()).toMatchObject({ total: 1 });
    expect((await pedir('GET', `/v1/socios/${socioB.id}`, a.tokenStaff)).statusCode).toBe(404);
    expect(
      (await pedir('GET', `/v1/socios?gimnasioId=${b.gimnasio.id}`, a.tokenStaff)).statusCode,
    ).toBe(400);
  });

  it('editar actualiza datos y fechas de consentimiento, y queda auditado', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const creado = await pedir('POST', '/v1/socios', g.tokenStaff, datosSocio(plan.id));
    const { socio } = creado.json<{ socio: { id: string; rut: string } }>();

    const editado = await pedir('PUT', `/v1/socios/${socio.id}`, g.tokenStaff, {
      rut: socio.rut,
      nombre: 'Valentina',
      apellido: 'Ríos Soto',
      telefono: '+56987654321',
      email: 'valentina@example.com',
      fechaNacimiento: '1995-04-12',
      aceptaWhatsapp: false,
      aceptaCorreo: true,
      activo: true,
    });
    expect(editado.statusCode).toBe(200);
    expect(editado.json()).toMatchObject({
      socio: {
        apellido: 'Ríos Soto',
        aceptaWhatsapp: false,
        aceptaWhatsappEn: null,
        aceptaCorreo: true,
        fechaNacimiento: '1995-04-12',
      },
    });
    expect(
      editado.json<{ socio: { aceptaCorreoEn: string | null } }>().socio.aceptaCorreoEn,
    ).not.toBeNull();
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.SOCIO_EDITAR, entidadId: socio.id },
    });
    expect(auditoria?.datos).toMatchObject({ apellido: { antes: 'Ríos', despues: 'Ríos Soto' } });
  });
});

describe('dashboard y estado de cobranza', () => {
  it('cuenta los socios activos por estado', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    await pedir('POST', '/v1/socios', g.tokenStaff, datosSocio(plan.id));
    await pedir(
      'POST',
      '/v1/socios',
      g.tokenStaff,
      datosSocio(plan.id, {
        nombre: 'Tomás',
        apellido: 'Vera',
        telefono: '+56 9 8765 2222',
        membresia: { planId: plan.id, inicio: sumarDias(hoyEnChile(), -40) },
      }),
    );
    const respuesta = await pedir('GET', '/v1/dashboard', g.tokenStaff);
    expect(respuesta.json()).toMatchObject({
      sociosActivos: 2,
      sociosInactivos: 0,
      porEstado: { al_dia: 1, moroso: 1, vencido: 0 },
    });

    // Un socio desactivado sale de los activos y se cuenta aparte.
    const socio = await migrador.prisma.socio.findFirstOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    await migrador.prisma.socio.update({ where: { id: socio.id }, data: { activo: false } });
    expect((await pedir('GET', '/v1/dashboard', g.tokenStaff)).json()).toMatchObject({
      sociosActivos: 1,
      sociosInactivos: 1,
    });
  });

  it('la vista v_estado_socios coincide con calcularEstadoCobranza en todos los bordes', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    await migrador.prisma.gimnasio.update({
      where: { id: gimnasio.id },
      data: { diasAviso: 4, diasGracia: 6 },
    });
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    const plan = await crearPlan(migrador.prisma, gimnasio.id);
    const hoy = hoyEnChile();

    for (let d = -12; d <= 10; d++) {
      const socio = await crearSocio(migrador.prisma, gimnasio.id);
      await migrador.prisma.membresia.create({
        data: {
          gimnasioId: gimnasio.id,
          socioId: socio.id,
          planId: plan.id,
          creadoPorId: admin.id,
          inicio: fechaADate(sumarDias(hoy, d - 30)),
          vencimiento: fechaADate(sumarDias(hoy, d)),
          estado: d === 7 ? 'congelada' : 'activa',
        },
      });
    }

    const filas = await migrador.prisma.$queryRaw<
      {
        vencimiento: Date;
        estado_membresia: 'activa' | 'congelada';
        estado_cobranza: string;
        dias_para_vencer: number;
      }[]
    >`SELECT vencimiento, estado_membresia::text, estado_cobranza, dias_para_vencer
      FROM v_estado_socios WHERE gimnasio_id = ${gimnasio.id}::uuid`;
    expect(filas).toHaveLength(23);
    for (const fila of filas) {
      const esperado = calcularEstadoCobranza({
        vencimiento: dateAFecha(fila.vencimiento),
        hoy,
        estadoMembresia: fila.estado_membresia,
        diasAviso: 4,
        diasGracia: 6,
      });
      expect(fila.estado_cobranza, `d = ${fila.dias_para_vencer}`).toBe(esperado);
    }
  });
});
