import { ACCIONES_AUDITORIA, dateAFecha, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { resolverSolicitud } from '../../../src/modules/solicitudes/servicio.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * Aprobar planes, precio especial, congelar y reactivar (diseño 2026-12-05, etapa 3): la acción
 * corre con las reglas de hoy; si ya no corresponde, la solicitud se cierra "no aplicable" con la
 * razón de la ruta directa.
 */
const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

const llamar = (
  metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  token: string,
  payload?: object,
) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

interface Solicitud {
  id: string;
  estado: string;
  resultado: string | null;
  motivoRechazo: string | null;
}
interface Respuesta {
  solicitud: Solicitud;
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
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  const token = async (email: string) => accessTokenDe(await login(prueba.app, email));
  return {
    gimnasio,
    admin,
    staff,
    entrenador,
    plan,
    socio,
    membresia,
    tokenAdmin: await token(admin.email),
    tokenStaff: await token(staff.email),
    tokenEntrenador: await token(entrenador.email),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const pedir = (e: Escenario, cuerpo: object) =>
  llamar('POST', '/v1/solicitudes', e.tokenEntrenador, cuerpo);
const idDe = (r: { json: () => unknown }) => (r.json() as Respuesta).solicitud.id;
const aprobar = (id: string, token: string) =>
  llamar('POST', `/v1/solicitudes/${id}/resolver`, token, { decision: 'aprobar' });
const solicitudEn = async (id: string) =>
  migrador.prisma.solicitudAprobacion.findUniqueOrThrow({ where: { id } });
const auditorias = (e: Escenario, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: e.gimnasio.id, accion } });

const PLAN_NUEVO = { nombre: 'Mensual Plus', precio: 29_000, duracionDias: 30 };
const pedirCrearPlan = (e: Escenario, plan: object = PLAN_NUEVO) =>
  pedir(e, { tipo: 'crear_plan', plan, motivo: 'Lo pidió un grupo de socios' });
const cuerpoDePlan = (e: Escenario, cambios: object = {}) => ({
  nombre: e.plan.nombre,
  precio: e.plan.precio,
  duracionDias: e.plan.duracionDias,
  activo: true,
  ...cambios,
});
const pedirEditarPlan = (e: Escenario, cambios: object) =>
  pedir(e, {
    tipo: 'editar_plan',
    planId: e.plan.id,
    plan: cuerpoDePlan(e, cambios),
    motivo: 'Subió el costo',
  });
const pedirPrecio = (e: Escenario, monto: number | null) =>
  pedir(e, { tipo: 'precio_especial', socioId: e.socio.id, monto, motivo: 'Convenio' });
const pedirCongelar = (e: Escenario) =>
  pedir(e, { tipo: 'congelar', socioId: e.socio.id, desde: hoyEnChile(), motivo: 'Viaje' });

describe('crear y editar planes', () => {
  it('aprobar crear_plan crea el plan pedido; plan.crear tiene como autor al aprobador y solicitadoPorId al entrenador', async () => {
    const e = await escenario();
    const id = idDe(await pedirCrearPlan(e));

    const r = await aprobar(id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    expect((await solicitudEn(id)).estado).toBe('aprobada');
    const creado = await migrador.prisma.plan.findFirstOrThrow({
      where: { gimnasioId: e.gimnasio.id, nombre: PLAN_NUEVO.nombre },
    });
    expect(creado).toMatchObject({ precio: 29_000, duracionDias: 30, activo: true });
    const [auditoria] = await auditorias(e, ACCIONES_AUDITORIA.PLAN_CREAR);
    expect(auditoria).toMatchObject({ usuarioId: e.admin.id });
    expect(auditoria?.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });
  });

  it('aprobar editar_plan aplica el cambio; de días a meses fija el día de pago como la ruta', async () => {
    const e = await escenario();
    const id = idDe(
      await pedirEditarPlan(e, { duracionMeses: 3, duracionDias: 90, precio: 70_000 }),
    );

    const r = await aprobar(id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    expect((await solicitudEn(id)).estado).toBe('aprobada');
    const plan = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: e.plan.id } });
    expect(plan).toMatchObject({ precio: 70_000, duracionMeses: 3, duracionDias: 90 });
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
    expect(m.diaPago).toBe(Number(dateAFecha(m.vencimiento).slice(8, 10)));
    const [auditoria] = await auditorias(e, ACCIONES_AUDITORIA.PLAN_EDITAR);
    expect(auditoria).toMatchObject({ usuarioId: e.admin.id });
    expect(auditoria?.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });
  });

  it('el admin edita el plan mientras espera: aprobar deja no_aplicable "El plan cambió…" y el plan conserva lo del admin', async () => {
    const e = await escenario();
    const id = idDe(await pedirEditarPlan(e, { precio: 31_000 }));
    const directo = await llamar(
      'PUT',
      `/v1/planes/${e.plan.id}`,
      e.tokenAdmin,
      cuerpoDePlan(e, { precio: 40_000 }),
    );
    expect(directo.statusCode).toBe(200);

    const r = await aprobar(id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    const fila = await solicitudEn(id);
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe('El plan cambió desde que se pidió. Pide el cambio de nuevo.');
    const plan = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: e.plan.id } });
    expect(plan.precio).toBe(40_000);
    const [cierre] = await auditorias(e, ACCIONES_AUDITORIA.SOLICITUD_NO_APLICABLE);
    expect(cierre?.datos).toMatchObject({ resultado: fila.resultado });
  });

  it('aprobar a la vez que el admin crea un plan con el mismo nombre: un solo plan y la solicitud aprobada o no_aplicable, nunca 500 ni pendiente', async () => {
    const e = await escenario();
    const id = idDe(await pedirCrearPlan(e));

    const [aprobada, directa] = await Promise.all([
      aprobar(id, e.tokenAdmin),
      llamar('POST', '/v1/planes', e.tokenAdmin, PLAN_NUEVO),
    ]);

    expect(aprobada.statusCode).toBe(200);
    expect([201, 409]).toContain(directa.statusCode);
    expect(
      await migrador.prisma.plan.count({
        where: { gimnasioId: e.gimnasio.id, nombre: PLAN_NUEVO.nombre },
      }),
    ).toBe(1);
    expect(['aprobada', 'no_aplicable']).toContain((await solicitudEn(id)).estado);
  });

  it('dos aprobadores a la vez sobre crear_plan: un solo plan, el otro recibe 409', async () => {
    const e = await escenario();
    const id = idDe(await pedirCrearPlan(e));

    const respuestas = await Promise.all([aprobar(id, e.tokenAdmin), aprobar(id, e.tokenStaff)]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(
      await migrador.prisma.plan.count({
        where: { gimnasioId: e.gimnasio.id, nombre: PLAN_NUEVO.nombre },
      }),
    ).toBe(1);
  });
});

describe('precio especial, congelar y reactivar', () => {
  it('aprobar precio_especial pone monto y motivo; con monto null lo quita', async () => {
    const e = await escenario();
    const poner = idDe(await pedirPrecio(e, 18_000));
    expect((await aprobar(poner, e.tokenAdmin)).statusCode).toBe(200);
    const puesto = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: e.membresia.id },
    });
    expect(puesto).toMatchObject({ precioEspecial: 18_000, motivoPrecioEspecial: 'Convenio' });
    const [auditoria] = await auditorias(e, ACCIONES_AUDITORIA.PRECIO_ESPECIAL);
    expect(auditoria?.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });

    const quitar = idDe(await pedirPrecio(e, null));
    expect((await aprobar(quitar, e.tokenAdmin)).statusCode).toBe(200);
    const quitado = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: e.membresia.id },
    });
    expect(quitado).toMatchObject({ precioEspecial: null, motivoPrecioEspecial: null });
  });

  it('la membresía cambió entre pedir y aprobar: no_aplicable "El plan del socio cambió…" y la nueva queda sin precio especial', async () => {
    const e = await escenario();
    const id = idDe(await pedirPrecio(e, 18_000));
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { estado: 'terminada' },
    });
    const nueva = await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: e.socio.id,
      planId: e.plan.id,
      creadoPorId: e.admin.id,
    });

    const r = await aprobar(id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    const fila = await solicitudEn(id);
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe('El plan del socio cambió desde que se pidió.');
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: nueva.id } });
    expect(m.precioEspecial).toBeNull();
  });

  it('aprobar congelar cuando el socio ya está vencido: no_aplicable con el mensaje de la ruta', async () => {
    const e = await escenario();
    const id = idDe(await pedirCongelar(e));
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: {
        inicio: fechaADate(sumarDias(hoyEnChile(), -60)),
        vencimiento: fechaADate(sumarDias(hoyEnChile(), -5)),
      },
    });

    const r = await aprobar(id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    const fila = await solicitudEn(id);
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe(
      'Este socio debe: congelarlo necesita la aprobación de un administrador.',
    );
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
    expect(m.estado).toBe('activa');
  });

  it('una regla que responde 400 al aprobar cierra como no_aplicable con el mensaje del campo', async () => {
    const e = await escenario();
    const insertada = await migrador.prisma.solicitudAprobacion.create({
      data: {
        gimnasioId: e.gimnasio.id,
        tipo: 'congelar',
        entidadId: e.socio.id,
        socioId: e.socio.id,
        motivo: 'Viaje',
        solicitanteId: e.entrenador.id,
        expiraEn: new Date(Date.now() + 3_600_000),
        datos: { desde: '2000-01-01', membresiaId: e.membresia.id },
      },
    });

    const r = await aprobar(insertada.id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    const fila = await solicitudEn(insertada.id);
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe('Elige una fecha entre el inicio del plan y hoy.');
  });

  it('datos guardados que ya no pasan el esquema: no_aplicable "Los datos de esta solicitud ya no son válidos. Pide de nuevo."', async () => {
    const e = await escenario();
    const insertada = await migrador.prisma.solicitudAprobacion.create({
      data: {
        gimnasioId: e.gimnasio.id,
        tipo: 'precio_especial',
        entidadId: e.socio.id,
        socioId: e.socio.id,
        motivo: 'Convenio',
        solicitanteId: e.entrenador.id,
        expiraEn: new Date(Date.now() + 3_600_000),
        datos: { monto: 'mucho', membresiaId: e.membresia.id },
      },
    });

    const r = await aprobar(insertada.id, e.tokenAdmin);

    expect(r.statusCode).toBe(200);
    const fila = await solicitudEn(insertada.id);
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe('Los datos de esta solicitud ya no son válidos. Pide de nuevo.');
  });

  it('reactivar aprobado al día siguiente cuenta los días hasta el día de la aprobación', async () => {
    const e = await escenario();
    const vencimiento = dateAFecha(e.membresia.vencimiento);
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { estado: 'congelada', congeladaDesde: fechaADate(hoyEnChile()) },
    });
    const id = idDe(await pedir(e, { tipo: 'reactivar', socioId: e.socio.id, motivo: 'Volvió' }));
    // La solicitud vive 24 h: se alarga para aprobarla "mañana".
    await migrador.prisma.solicitudAprobacion.update({
      where: { id },
      data: { expiraEn: new Date(Date.now() + 3 * 86_400_000) },
    });

    const resuelta = await enContexto(app.prisma, contextoDe(e.admin.id, e.gimnasio.id), (tx) =>
      resolverSolicitud(tx, {
        id,
        gimnasioId: e.gimnasio.id,
        usuarioId: e.admin.id,
        rol: 'admin',
        decision: { decision: 'aprobar' },
        ahora: new Date(Date.now() + 86_400_000),
      }),
    );

    expect(resuelta.estado).toBe('aprobada');
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
    expect(m.estado).toBe('activa');
    expect(dateAFecha(m.vencimiento)).toBe(sumarDias(vencimiento, 1));
    const [auditoria] = await auditorias(e, ACCIONES_AUDITORIA.MEMBRESIA_REACTIVAR);
    expect(auditoria?.datos).toMatchObject({ dias: 1, solicitadoPorId: e.entrenador.id });
  });
});

describe('quién resuelve y el rechazo', () => {
  it('el staff también aprueba; el entrenador no resuelve (403)', async () => {
    const e = await escenario();
    const id = idDe(await pedirCrearPlan(e));

    expect((await aprobar(id, e.tokenEntrenador)).statusCode).toBe(403);
    expect((await aprobar(id, e.tokenStaff)).statusCode).toBe(200);
    expect((await solicitudEn(id)).estado).toBe('aprobada');
  });

  it('rechazar congelar no cambia la membresía y el entrenador ve el motivo en sus resueltas', async () => {
    const e = await escenario();
    const id = idDe(await pedirCongelar(e));

    const r = await llamar('POST', `/v1/solicitudes/${id}/resolver`, e.tokenAdmin, {
      decision: 'rechazar',
      motivo: 'Todavía no corresponde',
    });

    expect(r.statusCode).toBe(200);
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
    expect(m).toMatchObject({ estado: 'activa', congeladaDesde: null });
    const suyas = await llamar('GET', '/v1/solicitudes?estado=resueltas', e.tokenEntrenador);
    expect(suyas.json<{ solicitudes: Solicitud[] }>().solicitudes).toContainEqual(
      expect.objectContaining({
        id,
        estado: 'rechazada',
        motivoRechazo: 'Todavía no corresponde',
      }),
    );
  });
});

describe('resumen', () => {
  const listar = async (e: Escenario, estado: 'pendientes' | 'resueltas') => {
    const r = await llamar('GET', `/v1/solicitudes?estado=${estado}`, e.tokenAdmin);
    return r.json<{ solicitudes: (Solicitud & { detalle?: unknown })[] }>().solicitudes;
  };
  const detalleDe = async (e: Escenario, id: string, estado: 'pendientes' | 'resueltas') =>
    (await listar(e, estado)).find((s) => s.id === id)?.detalle;

  it('editar_plan pendiente muestra el plan de hoy y lo propuesto; si el admin sube el precio, el resumen lo refleja', async () => {
    const e = await escenario();
    const id = idDe(await pedirEditarPlan(e, { precio: 31_000 }));
    await llamar(
      'PUT',
      `/v1/planes/${e.plan.id}`,
      e.tokenAdmin,
      cuerpoDePlan(e, { precio: 40_000 }),
    );

    expect(await detalleDe(e, id, 'pendientes')).toMatchObject({
      clase: 'plan',
      actual: { nombre: e.plan.nombre, precio: 40_000, activo: true },
      propuesto: { nombre: e.plan.nombre, precio: 31_000, duracionDias: e.plan.duracionDias },
    });
  });

  it('crear_plan muestra solo lo propuesto', async () => {
    const e = await escenario();
    const id = idDe(await pedirCrearPlan(e));

    expect(await detalleDe(e, id, 'pendientes')).toMatchObject({
      clase: 'plan',
      actual: null,
      propuesto: { nombre: PLAN_NUEVO.nombre, precio: 29_000, duracionMeses: null },
    });
  });

  it('precio_especial muestra el plan, el precio especial de hoy y el nuevo', async () => {
    const e = await escenario();
    const id = idDe(await pedirPrecio(e, 18_000));
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { precioEspecial: 20_000, motivoPrecioEspecial: 'Convenio anterior' },
    });

    expect(await detalleDe(e, id, 'pendientes')).toEqual({
      clase: 'precio',
      nuevo: 18_000,
      plan: { nombre: e.plan.nombre, precio: e.plan.precio },
      actual: 20_000,
    });
  });

  it('congelar muestra desde cuándo y el vencimiento de hoy', async () => {
    const e = await escenario();
    const id = idDe(await pedirCongelar(e));

    expect(await detalleDe(e, id, 'pendientes')).toEqual({
      clase: 'congelar',
      desde: hoyEnChile(),
      vencimiento: dateAFecha(e.membresia.vencimiento),
    });
  });

  it('reactivar calcula días y vencimiento con la fecha de la consulta', async () => {
    const e = await escenario();
    const vencimiento = dateAFecha(e.membresia.vencimiento);
    const desde = sumarDias(hoyEnChile(), -3);
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { estado: 'congelada', congeladaDesde: fechaADate(desde) },
    });
    const id = idDe(await pedir(e, { tipo: 'reactivar', socioId: e.socio.id, motivo: 'Volvió' }));

    expect(await detalleDe(e, id, 'pendientes')).toEqual({
      clase: 'reactivar',
      congeladaDesde: desde,
      dias: 3,
      vencimientoAntes: vencimiento,
      vencimientoDespues: sumarDias(vencimiento, 3),
    });
  });

  it('una solicitud resuelta muestra lo pedido y deja en null los datos del momento', async () => {
    const e = await escenario();
    const id = idDe(await pedirPrecio(e, 18_000));
    await aprobar(id, e.tokenAdmin);

    expect(await detalleDe(e, id, 'resueltas')).toEqual({
      clase: 'precio',
      nuevo: 18_000,
      plan: null,
      actual: null,
    });
  });

  it('si la membresía cambió, los datos del momento son null', async () => {
    const e = await escenario();
    const id = idDe(await pedirPrecio(e, 18_000));
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { estado: 'terminada' },
    });
    await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: e.socio.id,
      planId: e.plan.id,
      creadoPorId: e.admin.id,
    });

    expect(await detalleDe(e, id, 'pendientes')).toEqual({
      clase: 'precio',
      nuevo: 18_000,
      plan: null,
      actual: null,
    });
  });

  it('anular_pago y autorizar_ingreso tienen detalle null', async () => {
    const e = await escenario();
    await migrador.prisma.gimnasio.update({
      where: { id: e.gimnasio.id },
      data: { bloquearIngresoConDeuda: true },
    });
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: e.gimnasio.id,
        membresiaId: e.membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: e.admin.id,
        vencimientoAnterior: fechaADate(sumarDias(dateAFecha(e.membresia.vencimiento), -30)),
        vencimientoNuevo: e.membresia.vencimiento,
      },
    });
    const anular = idDe(
      await pedir(e, { tipo: 'anular_pago', pagoId: pago.id, motivo: 'Se cobró dos veces' }),
    );
    const ingreso = idDe(
      await pedir(e, { tipo: 'autorizar_ingreso', socioId: e.socio.id, motivo: 'Dice que pagó' }),
    );

    expect(await detalleDe(e, anular, 'pendientes')).toBeNull();
    expect(await detalleDe(e, ingreso, 'pendientes')).toBeNull();
  });
});
