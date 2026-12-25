import { ACCIONES_AUDITORIA, fechaADate, formatearRut, hoyEnChile } from '@corexa/shared';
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
import { crearMembresia, crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/** Eliminar los datos de un socio desde la API (diseño 2026-12-03). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

/** Gimnasio con su administrador y su staff con contraseña, un socio con membresía y un pago. */
async function escenario(conPago = true) {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await migrador.prisma.plan.create({
    data: { gimnasioId: gimnasio.id, nombre: 'Plan', precio: 25_000, duracionDias: 30 },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  if (conPago) {
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: gimnasio.id,
        membresiaId: membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: admin.id,
        vencimientoAnterior: membresia.vencimiento,
        vencimientoNuevo: new Date(membresia.vencimiento.getTime() + 30 * 86_400_000),
      },
    });
  }
  return {
    gimnasio,
    admin,
    staff,
    plan,
    socio,
    membresia,
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const eliminar = (token: string, socioId: string, rut: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/eliminar-datos`,
    headers: conToken(token),
    payload: { rut },
  });

const intacto = async (e: Escenario) => {
  const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: e.socio.id } });
  expect(socio.rut).toBe(e.socio.rut);
  expect(socio.eliminadoEn).toBeNull();
};

describe('POST /v1/socios/:id/eliminar-datos', () => {
  it('anonimiza al socio con historial y desaparece de la ficha, las listas y el panel', async () => {
    const e = await escenario();
    const inactivosAntes = (
      await prueba.app.inject({
        method: 'GET',
        url: '/v1/dashboard',
        headers: conToken(e.tokenAdmin),
      })
    ).json<{ sociosInactivos: number }>().sociosInactivos;
    await migrador.prisma.asistencia.create({
      data: {
        gimnasioId: e.gimnasio.id,
        socioId: e.socio.id,
        membresiaId: e.membresia.id,
        registradoEn: new Date(),
        fecha: fechaADate(hoyEnChile()),
        origen: 'recepcion',
        registradoPorId: e.admin.id,
        estadoCobranza: 'al_dia',
      },
    });

    const respuesta = await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ resultado: 'anonimizado' });

    const ficha = await prueba.app.inject({
      method: 'GET',
      url: `/v1/socios/${e.socio.id}`,
      headers: conToken(e.tokenAdmin),
    });
    expect(ficha.statusCode).toBe(404);

    const lista = await prueba.app.inject({
      method: 'GET',
      url: '/v1/socios?activo=todos',
      headers: conToken(e.tokenAdmin),
    });
    expect(lista.body).not.toContain(e.socio.id);

    const dashboard = await prueba.app.inject({
      method: 'GET',
      url: '/v1/dashboard',
      headers: conToken(e.tokenAdmin),
    });
    expect(dashboard.json<{ sociosInactivos: number }>().sociosInactivos).toBe(inactivosAntes);

    const hoy = await prueba.app.inject({
      method: 'GET',
      url: '/v1/asistencia/hoy',
      headers: conToken(e.tokenAdmin),
    });
    expect(hoy.body).toContain('eliminado');
    expect(hoy.body).not.toContain(e.socio.rut);
    expect(hoy.body).not.toContain(e.socio.apellido);
  });

  it('borra del todo al socio sin pagos ni ingresos', async () => {
    const e = await escenario(false);

    const respuesta = await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ resultado: 'borrado' });
    expect(await migrador.prisma.socio.count({ where: { id: e.socio.id } })).toBe(0);
  });

  it('acepta el RUT con puntos y en minúscula', async () => {
    const e = await escenario(false);

    const respuesta = await eliminar(
      e.tokenAdmin,
      e.socio.id,
      formatearRut(e.socio.rut).toLowerCase(),
    );

    expect(respuesta.statusCode).toBe(200);
  });

  it('rechaza un RUT que no es el del socio y no cambia nada', async () => {
    const e = await escenario();

    const respuesta = await eliminar(e.tokenAdmin, e.socio.id, rutFicticio());

    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'El RUT no coincide con el del socio.',
    );
    await intacto(e);
  });

  it('rechaza un RUT mal escrito sin tocar al socio', async () => {
    const e = await escenario();

    const respuesta = await eliminar(e.tokenAdmin, e.socio.id, '12.345.678-0');

    expect(respuesta.statusCode).toBe(400);
    await intacto(e);
  });

  it('el entrenador no puede (403) y no cambia nada', async () => {
    const e = await escenario();

    const respuesta = await eliminar(e.tokenStaff, e.socio.id, e.socio.rut);

    expect(respuesta.statusCode).toBe(403);
    await intacto(e);
  });

  it('exige sesión (401)', async () => {
    const e = await escenario();

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/eliminar-datos`,
      payload: { rut: e.socio.rut },
    });

    expect(respuesta.statusCode).toBe(401);
    await intacto(e);
  });

  it('el administrador de otro gimnasio no encuentra al socio (404) y no cambia nada', async () => {
    const a = await escenario();
    const b = await escenario();

    const respuesta = await eliminar(b.tokenAdmin, a.socio.id, a.socio.rut);

    expect(respuesta.statusCode).toBe(404);
    await intacto(a);
  });

  it('un socio ya eliminado responde 404', async () => {
    const e = await escenario();
    await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    const otra = await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    expect(otra.statusCode).toBe(404);
  });

  it('un socio eliminado no recibe pagos ni ediciones', async () => {
    const e = await escenario();
    await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    const pago = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/pagos`,
      headers: conToken(e.tokenAdmin),
      payload: { monto: 25_000, medio: 'efectivo', fechaPago: hoyEnChile() },
    });
    const edicion = await prueba.app.inject({
      method: 'PUT',
      url: `/v1/socios/${e.socio.id}`,
      headers: conToken(e.tokenAdmin),
      payload: {
        rut: e.socio.rut,
        activo: true,
        nombre: 'Otro',
        apellido: 'Nombre',
        telefono: '+56912345678',
        email: null,
        fechaNacimiento: null,
        fechaIngreso: null,
        sexo: null,
        aceptaWhatsapp: false,
        aceptaCorreo: false,
      },
    });

    expect(pago.statusCode).toBe(404);
    expect(edicion.statusCode).toBe(404);
  });

  it.each([
    ['con historial', true, 'anonimizado'],
    ['sin historial', false, 'borrado'],
  ])('borra los contactos de rescate del socio %s', async (_caso, conPago, resultado) => {
    const e = await escenario(conPago);
    await migrador.prisma.contactoRescate.create({
      data: { gimnasioId: e.gimnasio.id, socioId: e.socio.id, usuarioId: e.admin.id },
    });

    const respuesta = await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    expect(respuesta.json()).toEqual({ resultado });
    expect(await migrador.prisma.contactoRescate.count({ where: { socioId: e.socio.id } })).toBe(0);
  });

  /** Envíos de "Actualiza tus datos": de quién son se sabe por RUT o por teléfono y nombre. */
  describe('borra los envíos de datos del socio', () => {
    const TELEFONO = '+56987654321';

    async function conEnvios(conPago: boolean, socio: { apellido?: string; telefono?: null } = {}) {
      const e = await escenario(conPago);
      await migrador.prisma.socio.update({
        where: { id: e.socio.id },
        data: { nombre: 'José', apellido: 'Muñoz Peña', telefono: TELEFONO, ...socio },
      });
      const enviar = async (datos: {
        rut?: string;
        nombre?: string;
        apellido?: string;
        telefono?: string;
        gimnasioId?: string;
      }) =>
        (
          await migrador.prisma.envioDatos.create({
            data: {
              gimnasioId: e.gimnasio.id,
              rut: rutFicticio(),
              nombre: 'Otra',
              apellido: 'Persona',
              telefono: '+56911112222',
              aceptaWhatsapp: false,
              aceptaCorreo: false,
              ...datos,
            },
          })
        ).id;
      return { e, enviar };
    }

    const quedan = async (ids: string[]) =>
      (await migrador.prisma.envioDatos.findMany({ where: { id: { in: ids } } }))
        .map((envio) => envio.id)
        .sort();

    it.each([
      ['con historial', true, 'anonimizado'],
      ['sin historial', false, 'borrado'],
    ])('%s: por RUT, o por teléfono y nombre', async (_caso, conPago, resultado) => {
      const { e, enviar } = await conEnvios(conPago);
      const porRut = await enviar({ rut: e.socio.rut });
      // Sin distinguir mayúsculas, tildes ni espacios repetidos.
      const porNombre = await enviar({
        nombre: 'JOSE',
        apellido: 'munoz  pena',
        telefono: TELEFONO,
      });
      const familiar = await enviar({
        nombre: 'Ana',
        apellido: 'Muñoz Peña',
        telefono: TELEFONO,
      });
      const otroApellido = await enviar({ nombre: 'José', apellido: 'Soto', telefono: TELEFONO });
      const otroTelefono = await enviar({ nombre: 'José', apellido: 'Muñoz Peña' });
      const otro = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
      const deOtroGimnasio = await enviar({ rut: e.socio.rut, gimnasioId: otro.gimnasio.id });

      const respuesta = await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

      expect(respuesta.json()).toEqual({ resultado });
      expect(
        await quedan([porRut, porNombre, familiar, otroApellido, otroTelefono, deOtroGimnasio]),
      ).toEqual([familiar, otroApellido, otroTelefono, deOtroGimnasio].sort());
    });

    it('a un socio sin apellido lo reconoce por teléfono y nombre', async () => {
      const { e, enviar } = await conEnvios(true, { apellido: '' });
      const suyo = await enviar({ nombre: 'José', apellido: 'Muñoz', telefono: TELEFONO });

      await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

      expect(await quedan([suyo])).toEqual([]);
    });

    it('sin teléfono en la ficha solo coincide el RUT', async () => {
      const { e, enviar } = await conEnvios(true, { telefono: null });
      const porRut = await enviar({ rut: e.socio.rut });
      const mismoNombre = await enviar({ nombre: 'José', apellido: 'Muñoz Peña' });

      await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

      expect(await quedan([porRut, mismoNombre])).toEqual([mismoNombre]);
    });
  });

  it('audita sin datos personales', async () => {
    const e = await escenario();

    await eliminar(e.tokenAdmin, e.socio.id, e.socio.rut);

    const filas = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.SOCIO_DATOS_ELIMINAR },
    });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      usuarioId: e.admin.id,
      entidad: 'socio',
      entidadId: e.socio.id,
      datos: { tipo: 'anonimizado', socioId: e.socio.id },
    });
    expect(JSON.stringify(filas[0]?.datos)).not.toContain(e.socio.rut);
  });
});
