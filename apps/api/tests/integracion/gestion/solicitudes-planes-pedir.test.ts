import { ACCIONES_AUDITORIA, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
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

/**
 * Pedir planes, precio especial, congelar y reactivar (diseño 2026-12-05, etapa 3): el entrenador
 * pide; al pedir se ensaya la acción y se deshace, así recibe el mismo error que el administrador.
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

const dia = (dias: number) => sumarDias(hoyEnChile(), dias);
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

interface Respuesta {
  solicitud: { id: string; estado: string; tipo: string; venceEn: string; creadaEn: string };
}
interface Error400 {
  error: { mensaje: string; detalles?: { campo: string }[] };
}

/** Un gimnasio con admin, entrenador, un socio al día y otro vencido, y un segundo gimnasio. */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.update({
    where: { id: entrenador.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  const vencido = await crearSocio(migrador.prisma, gimnasio.id);
  const membresiaVencida = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: vencido.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  await migrador.prisma.membresia.update({
    where: { id: membresiaVencida.id },
    data: { inicio: fechaADate(dia(-60)), vencimiento: fechaADate(dia(-5)) },
  });
  const otroGimnasio = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const planAjeno = await crearPlan(migrador.prisma, otroGimnasio.gimnasio.id);
  const token = async (email: string) => accessTokenDe(await login(prueba.app, email));
  return {
    gimnasio,
    admin,
    entrenador,
    plan,
    socio,
    membresia,
    vencido,
    planAjeno,
    tokenEntrenador: await token(entrenador.email),
    tokenAdmin: await token(admin.email),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const PLAN_NUEVO = { nombre: 'Mensual Plus', precio: 29_000, duracionDias: 30 };
const pedir = (e: Escenario, cuerpo: object, token = e.tokenEntrenador) =>
  llamar('POST', '/v1/solicitudes', token, cuerpo);
const pedirCrearPlan = (e: Escenario, plan: object = PLAN_NUEVO) =>
  pedir(e, { tipo: 'crear_plan', plan, motivo: 'Lo pidió un grupo de socios' });
const pedirCongelar = (e: Escenario, socioId: string, desde: string = hoyEnChile()) =>
  pedir(e, { tipo: 'congelar', socioId, desde, motivo: 'Viaje' });

describe('crear un plan', () => {
  it('el entrenador pide crear un plan: 201 pendiente, vence en 24 h y el plan no existe', async () => {
    const e = await escenario();
    const r = await pedirCrearPlan(e);
    expect(r.statusCode).toBe(201);
    const { solicitud } = r.json<Respuesta>();
    expect(solicitud).toMatchObject({ estado: 'pendiente', tipo: 'crear_plan' });
    const horas =
      (new Date(solicitud.venceEn).getTime() - new Date(solicitud.creadaEn).getTime()) / 3_600_000;
    expect(horas).toBeCloseTo(24, 1);
    expect(
      await migrador.prisma.plan.count({
        where: { gimnasioId: e.gimnasio.id, nombre: PLAN_NUEVO.nombre },
      }),
    ).toBe(0);
  });

  it('pedir un plan con un nombre que ya existe: 409 y ninguna solicitud', async () => {
    const e = await escenario();
    const r = await pedirCrearPlan(e, { ...PLAN_NUEVO, nombre: e.plan.nombre });
    expect(r.statusCode).toBe(409);
    expect(r.json<Error400>().error.mensaje).toBe('Ya existe un plan con ese nombre.');
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { gimnasioId: e.gimnasio.id } }),
    ).toBe(0);
  });

  it('"Mensual Plus" y " mensual   plus " son la misma petición: la segunda recibe 409', async () => {
    const e = await escenario();
    expect((await pedirCrearPlan(e)).statusCode).toBe(201);
    const repetida = await pedirCrearPlan(e, { ...PLAN_NUEVO, nombre: ' mensual   plus ' });
    expect(repetida.statusCode).toBe(409);
    expect(
      await migrador.prisma.solicitudAprobacion.count({
        where: { gimnasioId: e.gimnasio.id, estado: 'pendiente' },
      }),
    ).toBe(1);
  });

  it('con un plan inválido responde el mismo error de campo que la ruta', async () => {
    const e = await escenario();
    const r = await pedirCrearPlan(e, { ...PLAN_NUEVO, precio: 0 });
    expect(r.statusCode).toBe(400);
  });

  it('crear un plan inactivo no lo puede pedir el entrenador (400 en plan.activo)', async () => {
    const e = await escenario();
    const r = await pedirCrearPlan(e, { ...PLAN_NUEVO, activo: false });
    expect(r.statusCode).toBe(400);
    const error = r.json<Error400>().error;
    expect(error.detalles?.map((d) => d.campo)).toContain('plan.activo');
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { gimnasioId: e.gimnasio.id } }),
    ).toBe(0);
  });
});

describe('editar un plan', () => {
  const editar = (e: Escenario, planId: string, plan: object, token = e.tokenEntrenador) =>
    pedir(e, { tipo: 'editar_plan', planId, plan, motivo: 'Subió el costo' }, token);
  const cuerpoDe = (e: Escenario, cambios: object = {}) => ({
    nombre: e.plan.nombre,
    precio: e.plan.precio,
    duracionDias: e.plan.duracionDias,
    activo: true,
    ...cambios,
  });

  it('pedir editar un plan de otro gimnasio: 404 y ninguna fila', async () => {
    const e = await escenario();
    const r = await editar(e, e.planAjeno.id, cuerpoDe(e, { precio: 99_000 }));
    expect(r.statusCode).toBe(404);
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { gimnasioId: e.gimnasio.id } }),
    ).toBe(0);
  });

  it('cambiar el precio se acepta y guarda la huella (versionPlan), sin cambiar el plan', async () => {
    const e = await escenario();
    const r = await editar(e, e.plan.id, cuerpoDe(e, { precio: 31_000 }));
    expect(r.statusCode).toBe(201);
    const fila = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: r.json<Respuesta>().solicitud.id },
    });
    const planHoy = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: e.plan.id } });
    expect(fila.datos).toMatchObject({ versionPlan: planHoy.actualizadoEn.toISOString() });
    expect(planHoy.precio).toBe(e.plan.precio);
  });

  it('pedir desactivar un plan: 400 "Activar o desactivar un plan lo hace un administrador."', async () => {
    const e = await escenario();
    const r = await editar(e, e.plan.id, cuerpoDe(e, { activo: false }));
    expect(r.statusCode).toBe(400);
    expect(r.json<Error400>().error.detalles?.map((d) => d.campo)).toContain('plan.activo');
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { gimnasioId: e.gimnasio.id } }),
    ).toBe(0);
  });

  it('pedir editar un plan inactivo dejándolo inactivo sí se acepta', async () => {
    const e = await escenario();
    await migrador.prisma.plan.update({ where: { id: e.plan.id }, data: { activo: false } });
    const r = await editar(e, e.plan.id, cuerpoDe(e, { activo: false, precio: 27_000 }));
    expect(r.statusCode).toBe(201);
  });
});

describe('congelar, reactivar y precio especial', () => {
  it('pedir congelar a un socio vencido: 409', async () => {
    const e = await escenario();
    const r = await pedirCongelar(e, e.vencido.id);
    expect(r.statusCode).toBe(409);
    expect(r.json<Error400>().error.mensaje).toBe(
      'Este socio debe: congelarlo necesita la aprobación de un administrador.',
    );
  });

  it('pedir congelar desde antes del inicio: 400 con el campo desde', async () => {
    const e = await escenario();
    const r = await pedirCongelar(e, e.socio.id, dia(-3));
    expect(r.statusCode).toBe(400);
    expect(r.json<Error400>().error.detalles?.map((d) => d.campo)).toContain('desde');
  });

  it('pedir reactivar una membresía que no está congelada: 409', async () => {
    const e = await escenario();
    const r = await pedir(e, { tipo: 'reactivar', socioId: e.socio.id, motivo: 'Volvió de viaje' });
    expect(r.statusCode).toBe(409);
    expect(r.json<Error400>().error.mensaje).toBe('Esta membresía no está congelada.');
  });

  it('pedir quitar un precio especial que no existe: 409', async () => {
    const e = await escenario();
    const r = await pedir(e, {
      tipo: 'precio_especial',
      socioId: e.socio.id,
      monto: null,
      motivo: 'Ya no corresponde',
    });
    expect(r.statusCode).toBe(409);
    expect(r.json<Error400>().error.mensaje).toBe('Este socio no tiene precio especial.');
  });

  it('pedir a un socio que no existe: 404', async () => {
    const e = await escenario();
    const r = await pedirCongelar(e, crypto.randomUUID());
    expect(r.statusCode).toBe(404);
  });

  it('el ensayo no deja rastro: plan, membresía y auditoría quedan igual salvo solicitud.crear', async () => {
    const e = await escenario();
    const antes = await migrador.prisma.auditoria.count({ where: { gimnasioId: e.gimnasio.id } });
    expect((await pedirCongelar(e, e.socio.id)).statusCode).toBe(201);
    expect(
      (
        await pedir(e, {
          tipo: 'precio_especial',
          socioId: e.socio.id,
          monto: 18_000,
          motivo: 'Convenio',
        })
      ).statusCode,
    ).toBe(201);
    expect((await pedirCrearPlan(e)).statusCode).toBe(201);
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
    expect(m).toMatchObject({ estado: 'activa', precioEspecial: null, congeladaDesde: null });
    expect(await migrador.prisma.plan.count({ where: { gimnasioId: e.gimnasio.id } })).toBe(1);
    const nuevas = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: e.gimnasio.id },
      select: { accion: true },
    });
    expect(nuevas).toHaveLength(antes + 3);
    const acciones = new Set(nuevas.map((a) => a.accion));
    expect(acciones.has(ACCIONES_AUDITORIA.SOLICITUD_CREAR)).toBe(true);
    expect(acciones.has(ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR)).toBe(false);
    expect(acciones.has(ACCIONES_AUDITORIA.PRECIO_ESPECIAL)).toBe(false);
    expect(acciones.has(ACCIONES_AUDITORIA.PLAN_CREAR)).toBe(false);
  });

  it('precio_especial y congelar del mismo socio pueden esperar a la vez; dos precio_especial no', async () => {
    const e = await escenario();
    const precio = (monto: number) =>
      pedir(e, { tipo: 'precio_especial', socioId: e.socio.id, monto, motivo: 'Convenio' });
    expect((await precio(18_000)).statusCode).toBe(201);
    expect((await pedirCongelar(e, e.socio.id)).statusCode).toBe(201);
    expect((await precio(17_000)).statusCode).toBe(409);
  });

  it('datos guarda la huella (membresiaId) y no el motivo', async () => {
    const e = await escenario();
    const r = await pedirCongelar(e, e.socio.id);
    const fila = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: r.json<Respuesta>().solicitud.id },
    });
    expect(fila.datos).toEqual({ desde: hoyEnChile(), membresiaId: e.membresia.id });
    expect(JSON.stringify(fila.datos)).not.toContain('Viaje');
    expect(fila.socioId).toBe(e.socio.id);
  });
});

describe('el entrenador no gana permisos directos', () => {
  it('sigue con 403 en las rutas reales', async () => {
    const e = await escenario();
    const t = e.tokenEntrenador;
    const respuestas = await Promise.all([
      llamar('POST', '/v1/planes', t, PLAN_NUEVO),
      llamar('PUT', `/v1/planes/${e.plan.id}`, t, PLAN_NUEVO),
      llamar('PUT', `/v1/socios/${e.socio.id}/precio-especial`, t, { monto: 1000, motivo: 'x' }),
      llamar('DELETE', `/v1/socios/${e.socio.id}/precio-especial`, t),
      llamar('POST', `/v1/socios/${e.socio.id}/congelar`, t, { desde: hoyEnChile(), motivo: 'x' }),
      llamar('POST', `/v1/socios/${e.socio.id}/reactivar`, t),
    ]);
    for (const r of respuestas) expect(r.statusCode).toBe(403);
  });

  it('quien resuelve (admin) no pide', async () => {
    const e = await escenario();
    expect((await pedirCrearPlan({ ...e, tokenEntrenador: e.tokenAdmin })).statusCode).toBe(403);
  });
});
