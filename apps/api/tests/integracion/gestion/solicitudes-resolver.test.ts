import { ACCIONES_AUDITORIA, dateAFecha, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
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
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Pedir, aprobar y rechazar (diseño 2026-12-05): el entrenador pide anular un pago o autorizar un
 * ingreso; el administrador o staff lo resuelve y el servidor ejecuta la acción real.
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

type Metodo = 'GET' | 'POST';
const llamar = (metodo: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

interface Solicitud {
  id: string;
  estado: string;
  motivoRechazo: string | null;
  resultado: string | null;
  resolvio: { id: string } | null;
}

/** Un gimnasio con administrador, staff, dos entrenadores, un socio con un pago y el bloqueo encendido. */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  await migrador.prisma.gimnasio.update({
    where: { id: gimnasio.id },
    data: { bloquearIngresoConDeuda: true },
  });
  const passwordHash = await hashearPassword(PASSWORD_DE_PRUEBA);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  const otro = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.updateMany({
    where: { id: { in: [staff.id, entrenador.id, otro.id] } },
    data: { passwordHash },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  const pago = await migrador.prisma.pago.create({
    data: {
      gimnasioId: gimnasio.id,
      membresiaId: membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: admin.id,
      vencimientoAnterior: fechaADate(sumarDias(dateAFecha(membresia.vencimiento), -30)),
      vencimientoNuevo: membresia.vencimiento,
    },
  });
  const token = async (email: string) => accessTokenDe(await login(prueba.app, email));
  return {
    gimnasio,
    admin,
    staff,
    entrenador,
    otro,
    socio,
    membresia,
    pago,
    tokenAdmin: await token(admin.email),
    tokenStaff: await token(staff.email),
    tokenEntrenador: await token(entrenador.email),
    tokenOtro: await token(otro.email),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const pedirAnulacion = (e: Escenario, token = e.tokenEntrenador) =>
  llamar('POST', '/v1/solicitudes', token, {
    tipo: 'anular_pago',
    pagoId: e.pago.id,
    motivo: 'Se cobró dos veces',
  });
const pedirIngreso = (e: Escenario, token = e.tokenEntrenador) =>
  llamar('POST', '/v1/solicitudes', token, {
    tipo: 'autorizar_ingreso',
    socioId: e.socio.id,
    motivo: 'Dice que pagó ayer',
  });
const resolver = (id: string, token: string, cuerpo: object) =>
  llamar('POST', `/v1/solicitudes/${id}/resolver`, token, cuerpo);
const aprobar = (id: string, token: string) => resolver(id, token, { decision: 'aprobar' });

describe('pedir', () => {
  it('el entrenador pide anular un pago y no puede anularlo directo', async () => {
    const e = await escenario();
    const creada = await pedirAnulacion(e);
    expect(creada.statusCode).toBe(201);
    expect(creada.json<{ solicitud: Solicitud }>().solicitud.estado).toBe('pendiente');
    const directo = await llamar('POST', `/v1/pagos/${e.pago.id}/anular`, e.tokenEntrenador, {
      motivo: 'Lo hago yo mismo',
    });
    expect(directo.statusCode).toBe(403);
  });

  it('quien resuelve no pide, y pedir dos veces lo mismo da 409', async () => {
    const e = await escenario();
    expect((await pedirAnulacion(e, e.tokenAdmin)).statusCode).toBe(403);
    expect((await pedirAnulacion(e)).statusCode).toBe(201);
    expect((await pedirAnulacion(e, e.tokenOtro)).statusCode).toBe(409);
  });

  it('un campo de más (gimnasioId) se rechaza', async () => {
    const e = await escenario();
    const respuesta = await llamar('POST', '/v1/solicitudes', e.tokenEntrenador, {
      tipo: 'anular_pago',
      pagoId: e.pago.id,
      motivo: 'Se cobró dos veces',
      gimnasioId: e.gimnasio.id,
    });
    expect(respuesta.statusCode).toBe(400);
  });
});

describe('aprobar una anulación de pago', () => {
  it('lo anula, devuelve el vencimiento y deja a quien pidió en la auditoría', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();

    const respuesta = await aprobar(solicitud.id, e.tokenAdmin);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ solicitud: Solicitud }>().solicitud).toMatchObject({
      estado: 'aprobada',
      resolvio: { id: e.admin.id },
    });
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago).toMatchObject({ anulado: true, anuladoPorId: e.admin.id });
    const membresia = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: e.membresia.id },
    });
    expect(dateAFecha(membresia.vencimiento)).toBe(dateAFecha(pago.vencimientoAnterior));
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PAGO_ANULAR, entidadId: e.pago.id },
    });
    expect(auditoria.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.SOLICITUD_APROBAR, entidadId: solicitud.id },
      }),
    ).toBe(1);
  });

  it('el staff también puede aprobar', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    expect((await aprobar(solicitud.id, e.tokenStaff)).statusCode).toBe(200);
  });

  it('el entrenador no resuelve, ni la suya ni la de otro', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    expect((await aprobar(solicitud.id, e.tokenEntrenador)).statusCode).toBe(403);
    expect((await aprobar(solicitud.id, e.tokenOtro)).statusCode).toBe(403);
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago.anulado).toBe(false);
  });

  it('si ya hay otro pago posterior queda "no aplicable", con la razón y sin cambios', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: e.gimnasio.id,
        membresiaId: e.membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: e.admin.id,
        vencimientoAnterior: e.membresia.vencimiento,
        vencimientoNuevo: fechaADate(sumarDias(dateAFecha(e.membresia.vencimiento), 30)),
      },
    });

    const respuesta = await aprobar(solicitud.id, e.tokenAdmin);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ solicitud: Solicitud }>().solicitud).toMatchObject({
      estado: 'no_aplicable',
    });
    expect(respuesta.json<{ solicitud: Solicitud }>().solicitud.resultado).toContain(
      'Primero anula el pago',
    );
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago.anulado).toBe(false);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.SOLICITUD_NO_APLICABLE, entidadId: solicitud.id },
      }),
    ).toBe(1);
  });

  it('dos aprobadores a la vez: uno gana, el otro recibe 409, y se anula una sola vez', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    const [a, b] = await Promise.all([
      aprobar(solicitud.id, e.tokenAdmin),
      aprobar(solicitud.id, e.tokenStaff),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.PAGO_ANULAR, entidadId: e.pago.id },
      }),
    ).toBe(1);
  });

  it('resolver otra vez una ya resuelta da 409 y dice quién la resolvió', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    await aprobar(solicitud.id, e.tokenAdmin);
    const otra = await aprobar(solicitud.id, e.tokenStaff);
    expect(otra.statusCode).toBe(409);
    expect(otra.json<{ error: { mensaje: string } }>().error.mensaje).toContain('Ya la resolvió');
  });
});

describe('rechazar', () => {
  it('guarda el motivo, no ejecuta nada y el entrenador lo ve en sus solicitudes', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();

    const respuesta = await resolver(solicitud.id, e.tokenAdmin, {
      decision: 'rechazar',
      motivo: 'El pago estaba bien',
    });

    expect(respuesta.statusCode).toBe(200);
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago.anulado).toBe(false);
    const suyas = await llamar('GET', '/v1/solicitudes?estado=resueltas', e.tokenEntrenador);
    expect(suyas.json<{ solicitudes: Solicitud[] }>().solicitudes[0]).toMatchObject({
      id: solicitud.id,
      estado: 'rechazada',
      motivoRechazo: 'El pago estaba bien',
    });
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.SOLICITUD_RECHAZAR, entidadId: solicitud.id },
    });
    expect(JSON.stringify(auditoria.datos)).not.toContain('El pago estaba bien');
  });

  it('rechazar sin motivo es un error de validación', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    expect((await resolver(solicitud.id, e.tokenAdmin, { decision: 'rechazar' })).statusCode).toBe(
      400,
    );
  });
});

describe('autorizar un ingreso', () => {
  async function conDeuda() {
    const e = await escenario();
    // 40 días atrasado: moroso, así que con el bloqueo encendido no puede entrar.
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: {
        inicio: fechaADate(sumarDias(hoyEnChile(), -70)),
        vencimiento: fechaADate(sumarDias(hoyEnChile(), -40)),
      },
    });
    return e;
  }

  it('al aprobar se registra el ingreso a nombre del aprobador y queda autorizado', async () => {
    const e = await conDeuda();
    const { solicitud } = (await pedirIngreso(e)).json<{ solicitud: Solicitud }>();

    const respuesta = await aprobar(solicitud.id, e.tokenAdmin);

    expect(respuesta.statusCode).toBe(200);
    const ingresos = await migrador.prisma.asistencia.findMany({ where: { socioId: e.socio.id } });
    expect(ingresos).toHaveLength(1);
    expect(ingresos[0]).toMatchObject({ origen: 'recepcion', registradoPorId: e.admin.id });
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: {
        accion: ACCIONES_AUDITORIA.ASISTENCIA_AUTORIZAR,
        entidadId: ingresos[0]?.id,
      },
    });
    expect(auditoria.datos).toMatchObject({
      socioId: e.socio.id,
      solicitadoPorId: e.entrenador.id,
    });
  });

  it('si venció (más de 10 minutos), aprobar da 409 y no registra nada', async () => {
    const e = await conDeuda();
    const { solicitud } = (await pedirIngreso(e)).json<{ solicitud: Solicitud }>();
    await migrador.prisma.solicitudAprobacion.update({
      where: { id: solicitud.id },
      data: { expiraEn: new Date(Date.now() - 60_000) },
    });

    const respuesta = await aprobar(solicitud.id, e.tokenAdmin);

    expect(respuesta.statusCode).toBe(409);
    expect(await migrador.prisma.asistencia.count({ where: { socioId: e.socio.id } })).toBe(0);
  });

  it('el entrenador tampoco puede registrar el ingreso autorizado por su cuenta', async () => {
    const e = await conDeuda();
    const respuesta = await llamar(
      'POST',
      `/v1/socios/${e.socio.id}/asistencias`,
      e.tokenEntrenador,
      {
        autorizacion: { motivo: 'Yo lo autorizo' },
      },
    );
    expect(respuesta.statusCode).toBe(403);
  });
});

describe('listar y contar', () => {
  it('quien resuelve ve las pendientes de todos y el total; el entrenador solo las suyas', async () => {
    const e = await escenario();
    await pedirAnulacion(e);
    await pedirIngreso(e, e.tokenOtro);

    const delAdmin = await llamar('GET', '/v1/solicitudes', e.tokenAdmin);
    expect(delAdmin.json<{ solicitudes: unknown[] }>().solicitudes).toHaveLength(2);
    const total = await llamar('GET', '/v1/solicitudes/pendientes/total', e.tokenStaff);
    expect(total.json<{ total: number }>().total).toBe(2);
    const delEntrenador = await llamar('GET', '/v1/solicitudes', e.tokenEntrenador);
    expect(delEntrenador.json<{ solicitudes: unknown[] }>().solicitudes).toHaveLength(1);
    expect(
      (await llamar('GET', '/v1/solicitudes/pendientes/total', e.tokenEntrenador)).statusCode,
    ).toBe(403);
  });

  it('un administrador de otro gimnasio no ve ni resuelve estas solicitudes', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();
    const lista = await llamar('GET', '/v1/solicitudes', ajeno.tokenAdmin);
    expect(lista.json<{ solicitudes: Solicitud[] }>().solicitudes.map((s) => s.id)).not.toContain(
      solicitud.id,
    );
    expect((await aprobar(solicitud.id, ajeno.tokenAdmin)).statusCode).toBe(404);
  });
});

describe('quien pide no resuelve lo propio', () => {
  it('un staff con una solicitud suya pendiente no puede aprobarla ni rechazarla', async () => {
    const e = await escenario();
    const propia = await migrador.prisma.solicitudAprobacion.create({
      data: {
        gimnasioId: e.gimnasio.id,
        tipo: 'anular_pago',
        entidadId: e.pago.id,
        socioId: e.socio.id,
        motivo: 'La pedí yo',
        solicitanteId: e.staff.id,
        expiraEn: new Date(Date.now() + 3_600_000),
      },
    });
    const aprobada = await aprobar(propia.id, e.tokenStaff);
    expect(aprobada.statusCode).toBe(403);
    expect(aprobada.json<{ error: { mensaje: string } }>().error.mensaje).toContain('propia');
    const rechazada = await resolver(propia.id, e.tokenStaff, {
      decision: 'rechazar',
      motivo: 'No la quiero',
    });
    expect(rechazada.statusCode).toBe(403);
    const despues = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: propia.id },
    });
    expect(despues.estado).toBe('pendiente');
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago.anulado).toBe(false);
  });
});

describe('cuando se eliminan los datos del socio', () => {
  const eliminarDatos = (e: Escenario) =>
    llamar('POST', `/v1/socios/${e.socio.id}/eliminar-datos`, e.tokenAdmin, { rut: e.socio.rut });

  it('las pendientes se cierran y ya no se pueden aprobar ni rechazar con texto libre', async () => {
    const e = await escenario();
    const { solicitud } = (await pedirAnulacion(e)).json<{ solicitud: Solicitud }>();

    expect((await eliminarDatos(e)).statusCode).toBe(200);

    const cerrada = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: solicitud.id },
    });
    expect(cerrada).toMatchObject({ estado: 'vencida', motivo: '(eliminado)' });
    const aprobada = await aprobar(solicitud.id, e.tokenAdmin);
    expect(aprobada.statusCode).toBe(409);
    expect(aprobada.json<{ error: { mensaje: string } }>().error.mensaje).toContain('venció');
    const rechazada = await resolver(solicitud.id, e.tokenAdmin, {
      decision: 'rechazar',
      motivo: 'María ya pagó en efectivo',
    });
    expect(rechazada.statusCode).toBe(409);
    const despues = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: solicitud.id },
    });
    expect(despues.motivoRechazo).toBeNull();
    const pago = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: e.pago.id } });
    expect(pago.anulado).toBe(false);
  });

  it('de un socio eliminado ya no se puede pedir nada, ni anular un pago ni autorizar un ingreso', async () => {
    const e = await escenario();
    expect((await eliminarDatos(e)).statusCode).toBe(200);

    expect((await pedirAnulacion(e)).statusCode).toBe(404);
    expect((await pedirIngreso(e)).statusCode).toBe(404);
    const creadas = await migrador.prisma.solicitudAprobacion.count({
      where: { gimnasioId: e.gimnasio.id },
    });
    expect(creadas).toBe(0);
  });
});
