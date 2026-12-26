import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, CODIGOS_ERROR, type PlanComercial } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { exigirFuncion, funcionesDelGimnasio } from '../../../src/modules/plataforma/funciones.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
} from '../../apoyo/fabricas.js';

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let tokenSuperadmin: string;
let superadminId: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadminId = superadmin.id;
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  tokenSuperadmin = accessTokenDe(
    await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

const nombreUnico = () => `Plan ${randomUUID().slice(0, 8)}`;

/** Un gimnasio con admin y, si se pide, suscrito a un plan comercial con esas funciones. */
async function gimnasioConPlan(funciones: string[] | null) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  if (funciones !== null) {
    const plan = await migrador.prisma.planComercial.create({
      data: { nombre: nombreUnico(), precioMensual: 30_000, funciones },
    });
    await migrador.prisma.suscripcion.create({
      data: { gimnasioId: gimnasio.id, planId: plan.id, precioMensual: 30_000 },
    });
  }
  const comoAdmin = <T>(op: Parameters<typeof enContexto<T>>[2]) =>
    enContexto(app.prisma, contextoDe(admin.id, gimnasio.id), op);
  return { gimnasio, admin, comoAdmin };
}

const pedir = (metodo: 'POST' | 'PATCH', url: string, payload: object) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(tokenSuperadmin), payload });

describe('funciones_del_gimnasio()', () => {
  it('devuelve las del plan de su suscripción', async () => {
    const g = await gimnasioConPlan(['cobro_en_linea']);
    expect(await g.comoAdmin((tx) => funcionesDelGimnasio(tx))).toEqual(['cobro_en_linea']);

    const basico = await gimnasioConPlan([]);
    expect(await basico.comoAdmin((tx) => funcionesDelGimnasio(tx))).toEqual([]);
  });

  it('un gimnasio sin suscripción no tiene funciones', async () => {
    const g = await gimnasioConPlan(null);
    expect(await g.comoAdmin((tx) => funcionesDelGimnasio(tx))).toEqual([]);
  });

  it('un gimnasio solo ve sus funciones, no las de otro', async () => {
    const pro = await gimnasioConPlan(['cobro_en_linea']);
    const basico = await gimnasioConPlan([]);

    expect(await basico.comoAdmin((tx) => funcionesDelGimnasio(tx))).toEqual([]);
    expect(await pro.comoAdmin((tx) => funcionesDelGimnasio(tx))).toEqual(['cobro_en_linea']);
  });
});

describe('exigirFuncion', () => {
  it('responde 403 FUNCION_NO_INCLUIDA en un plan sin la función', async () => {
    const g = await gimnasioConPlan([]);

    const error = await g
      .comoAdmin((tx) => exigirFuncion(tx, 'cobro_en_linea'))
      .catch((fallo: unknown) => fallo);

    expect(error).toMatchObject({
      estadoHttp: 403,
      codigo: CODIGOS_ERROR.FUNCION_NO_INCLUIDA,
      message: 'Esta función es parte del plan Pro.',
    });
  });

  it('no hace nada si el plan la incluye', async () => {
    const g = await gimnasioConPlan(['cobro_en_linea']);
    await expect(g.comoAdmin((tx) => exigirFuncion(tx, 'cobro_en_linea'))).resolves.toBeUndefined();
  });
});

describe('plan comercial con funciones', () => {
  it('el superadmin marca y desmarca cobro_en_linea en un plan y queda auditado', async () => {
    const creado = await pedir('POST', '/v1/plataforma/planes', {
      nombre: nombreUnico(),
      precioMensual: 40_000,
      topeSocios: null,
      funciones: ['cobro_en_linea'],
    });
    expect(creado.statusCode, creado.body).toBe(201);
    const plan = creado.json<{ plan: PlanComercial }>().plan;
    expect(plan.funciones).toEqual(['cobro_en_linea']);

    const desmarcado = await pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: plan.precioMensual,
      topeSocios: null,
      activo: true,
      funciones: [],
    });
    expect(desmarcado.statusCode, desmarcado.body).toBe(200);
    expect(desmarcado.json<{ plan: PlanComercial }>().plan.funciones).toEqual([]);

    const marcado = await pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: plan.precioMensual,
      topeSocios: null,
      activo: true,
      funciones: ['cobro_en_linea'],
    });
    expect(marcado.json<{ plan: PlanComercial }>().plan.funciones).toEqual(['cobro_en_linea']);

    const guardado = await migrador.prisma.planComercial.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(guardado.funciones).toEqual(['cobro_en_linea']);

    const auditoriaCrear = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_CREAR, entidadId: plan.id },
    });
    expect(auditoriaCrear.usuarioId).toBe(superadminId);
    expect(auditoriaCrear.datos).toMatchObject({ funciones: ['cobro_en_linea'] });

    const ediciones = await migrador.prisma.auditoria.findMany({
      where: { accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR, entidadId: plan.id },
      orderBy: { id: 'asc' },
    });
    expect(ediciones.map((e) => e.datos)).toMatchObject([
      { funciones: { antes: ['cobro_en_linea'], despues: [] } },
      { funciones: { antes: [], despues: ['cobro_en_linea'] } },
    ]);
  });

  it('editar sin mandar funciones las deja como estaban', async () => {
    const creado = await pedir('POST', '/v1/plataforma/planes', {
      nombre: nombreUnico(),
      precioMensual: 40_000,
      topeSocios: null,
      funciones: ['cobro_en_linea'],
    });
    const plan = creado.json<{ plan: PlanComercial }>().plan;

    const editado = await pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: 41_000,
      topeSocios: null,
      activo: true,
    });

    expect(editado.statusCode, editado.body).toBe(200);
    expect(editado.json<{ plan: PlanComercial }>().plan.funciones).toEqual(['cobro_en_linea']);
  });

  it('un plan puede incluir whatsapp_automatico, sin depender de otra función', async () => {
    const creado = await pedir('POST', '/v1/plataforma/planes', {
      nombre: nombreUnico(),
      precioMensual: 40_000,
      topeSocios: null,
      funciones: ['whatsapp_automatico'],
    });
    expect(creado.statusCode, creado.body).toBe(201);
    expect(creado.json<{ plan: PlanComercial }>().plan.funciones).toEqual(['whatsapp_automatico']);

    const g = await gimnasioConPlan(['whatsapp_automatico']);
    await expect(
      g.comoAdmin((tx) => exigirFuncion(tx, 'whatsapp_automatico')),
    ).resolves.toBeUndefined();
  });

  it('una función desconocida se rechaza al crear', async () => {
    const respuesta = await pedir('POST', '/v1/plataforma/planes', {
      nombre: nombreUnico(),
      precioMensual: 40_000,
      topeSocios: null,
      funciones: ['otra'],
    });
    expect(respuesta.statusCode).toBe(400);
  });

  it('la base rechaza una función desconocida (CHECK)', async () => {
    await expect(
      migrador.prisma.planComercial.create({
        data: { nombre: nombreUnico(), precioMensual: 30_000, funciones: ['otra'] },
      }),
    ).rejects.toThrow(/planes_comerciales_funciones_check/);
  });
});

describe('quitarle cobro_automatico a un plan con cobros en curso', () => {
  const EN_LINEA_Y_AUTOMATICO = ['cobro_en_linea', 'cobro_automatico'];

  async function planConAutomatico() {
    const creado = await pedir('POST', '/v1/plataforma/planes', {
      nombre: nombreUnico(),
      precioMensual: 40_000,
      topeSocios: null,
      funciones: EN_LINEA_Y_AUTOMATICO,
    });
    expect(creado.statusCode, creado.body).toBe(201);
    return creado.json<{ plan: PlanComercial }>().plan;
  }

  /** Un gimnasio con este plan comercial y un socio con un cobro automático en ese estado. */
  async function gimnasioConCobro(
    planComercialId: string,
    estado: 'activa' | 'pausada' | 'pendiente',
  ) {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.suscripcion.create({
      data: { gimnasioId: gimnasio.id, planId: planComercialId, precioMensual: 40_000 },
    });
    const planGimnasio = await migrador.prisma.plan.create({
      data: {
        gimnasioId: gimnasio.id,
        nombre: `Mensual ${randomUUID().slice(0, 6)}`,
        precio: 25_000,
        duracionDias: 30,
        duracionMeses: 1,
      },
    });
    const socio = await crearSocio(migrador.prisma, gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: planGimnasio.id,
      creadoPorId: admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado,
    });
    return gimnasio;
  }

  const editar = (plan: PlanComercial, cambios: object) =>
    pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: plan.precioMensual,
      topeSocios: null,
      activo: true,
      ...cambios,
    });

  const funcionesGuardadas = async (plan: PlanComercial) =>
    (await migrador.prisma.planComercial.findUniqueOrThrow({ where: { id: plan.id } })).funciones;

  it('cambiar solo el precio, mandando las mismas funciones, deja la función y los cobros', async () => {
    const plan = await planConAutomatico();
    await gimnasioConCobro(plan.id, 'activa');
    const respuesta = await editar(plan, {
      precioMensual: 45_000,
      funciones: EN_LINEA_Y_AUTOMATICO,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(respuesta.json<{ plan: PlanComercial }>().plan.funciones).toEqual(EN_LINEA_Y_AUTOMATICO);
    expect(await funcionesGuardadas(plan)).toEqual(EN_LINEA_Y_AUTOMATICO);
  });

  it('con cobros activos en un gimnasio responde 409 en singular y no cambia nada', async () => {
    const plan = await planConAutomatico();
    await gimnasioConCobro(plan.id, 'activa');
    const respuesta = await editar(plan, { precioMensual: 45_000, funciones: ['cobro_en_linea'] });
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Hay 1 cobro automático activo en 1 gimnasio con este plan. Cambia de plan a ese gimnasio antes de quitarle la función.',
    );
    const guardado = await migrador.prisma.planComercial.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(guardado.funciones).toEqual(EN_LINEA_Y_AUTOMATICO);
    expect(guardado.precioMensual).toBe(40_000);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR, entidadId: plan.id },
      }),
    ).toBe(0);
  });

  it('cuenta los cobros activos y pausados de todos los gimnasios, en plural', async () => {
    const plan = await planConAutomatico();
    await gimnasioConCobro(plan.id, 'activa');
    await gimnasioConCobro(plan.id, 'pausada');
    // Una inscripción sin terminar no cobra nada: no cuenta.
    await gimnasioConCobro(plan.id, 'pendiente');
    // Otro plan no cuenta.
    await gimnasioConCobro((await planConAutomatico()).id, 'activa');
    const respuesta = await editar(plan, { funciones: ['cobro_en_linea'] });
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Hay 2 cobros automáticos activos en 2 gimnasios con este plan. Cambia de plan a esos gimnasios antes de quitarle la función.',
    );
  });

  it('varios cobros en un mismo gimnasio: plural de cobros y singular de gimnasio', async () => {
    const plan = await planConAutomatico();
    const g = await gimnasioConCobro(plan.id, 'activa');
    const admin = await migrador.prisma.usuario.findFirstOrThrow({ where: { gimnasioId: g.id } });
    const planGimnasio = await migrador.prisma.plan.findFirstOrThrow({
      where: { gimnasioId: g.id },
    });
    const socio = await crearSocio(migrador.prisma, g.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: socio.id,
      planId: planGimnasio.id,
      creadoPorId: admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, g.id, socio.id);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado: 'activa',
    });
    const respuesta = await editar(plan, { funciones: [] });
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Hay 2 cobros automáticos activos en 1 gimnasio con este plan. Cambia de plan a ese gimnasio antes de quitarle la función.',
    );
  });

  it('sin cobros vivos se puede quitar, y queda auditado', async () => {
    const plan = await planConAutomatico();
    await gimnasioConCobro(plan.id, 'pendiente');
    const respuesta = await editar(plan, { funciones: ['cobro_en_linea'] });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await funcionesGuardadas(plan)).toEqual(['cobro_en_linea']);
    const edicion = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR, entidadId: plan.id },
    });
    expect(edicion.datos).toMatchObject({
      funciones: { antes: EN_LINEA_Y_AUTOMATICO, despues: ['cobro_en_linea'] },
    });
  });

  it('un plan sin gimnasios se puede editar sin más, y no se pregunta nada si no tenía la función', async () => {
    const plan = await planConAutomatico();
    expect((await editar(plan, { funciones: [] })).statusCode).toBe(200);
    // Ya no la tiene: volver a mandar la lista sin ella no es quitar nada.
    expect((await editar(plan, { precioMensual: 41_000, funciones: [] })).statusCode).toBe(200);
  });

  it('tras contar los cobros de varios gimnasios, la misma transacción edita el plan y lo audita', async () => {
    // Contar cambia el gimnasio del contexto en cada uno de ellos: si no volviera al del superadmin,
    // la edición o la auditoría (que no es de ningún gimnasio) fallarían o quedarían a medias.
    const plan = await planConAutomatico();
    await gimnasioConCobro(plan.id, 'pendiente');
    await gimnasioConCobro(plan.id, 'pendiente');
    await gimnasioConCobro(plan.id, 'pendiente');
    const respuesta = await editar(plan, { precioMensual: 50_000, funciones: [] });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const guardado = await migrador.prisma.planComercial.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(guardado.precioMensual).toBe(50_000);
    expect(guardado.funciones).toEqual([]);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR, entidadId: plan.id },
      }),
    ).toBe(1);
  });

  describe('el cobro automático necesita el cobro en línea', () => {
    const MENSAJE =
      'El cobro automático necesita el cobro en línea: incluye también el cobro en línea.';

    it('crear un plan con cobro automático y sin cobro en línea responde 400', async () => {
      const respuesta = await pedir('POST', '/v1/plataforma/planes', {
        nombre: nombreUnico(),
        precioMensual: 40_000,
        topeSocios: null,
        funciones: ['cobro_automatico'],
      });
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.body).toContain(MENSAJE);
    });

    it('editar un plan para dejarle solo el cobro automático responde 400 y no cambia nada', async () => {
      const plan = await planConAutomatico();
      await gimnasioConCobro(plan.id, 'activa');
      // Sin la validación, esto quitaba el cobro en línea y se saltaba el 409 de los cobros en curso.
      const respuesta = await editar(plan, { funciones: ['cobro_automatico'] });
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.body).toContain(MENSAJE);
      expect(await funcionesGuardadas(plan)).toEqual(EN_LINEA_Y_AUTOMATICO);
    });

    it('quitar el cobro en línea con cobros en curso sigue siendo un 409', async () => {
      const plan = await planConAutomatico();
      await gimnasioConCobro(plan.id, 'activa');
      const respuesta = await editar(plan, { funciones: [] });
      expect(respuesta.statusCode).toBe(409);
      expect(await funcionesGuardadas(plan)).toEqual(EN_LINEA_Y_AUTOMATICO);
    });

    it('los planes que traen las dos funciones, o solo el cobro en línea, siguen valiendo', async () => {
      const ambas = await planConAutomatico();
      expect((await editar(ambas, { funciones: EN_LINEA_Y_AUTOMATICO })).statusCode).toBe(200);
      expect((await editar(ambas, { funciones: ['cobro_en_linea'] })).statusCode).toBe(200);
      expect((await editar(ambas, { funciones: [] })).statusCode).toBe(200);
    });
  });
});

describe('el detalle del gimnasio dice a qué plan vuelve un pago al anularlo', () => {
  it('un pago de cambio de plan trae el plan anterior y si incluye el cobro automático', async () => {
    const pro = await migrador.prisma.planComercial.create({
      data: {
        nombre: nombreUnico(),
        precioMensual: 60_000,
        funciones: ['cobro_en_linea', 'cobro_automatico'],
      },
    });
    const basico = await migrador.prisma.planComercial.create({
      data: { nombre: nombreUnico(), precioMensual: 40_000, funciones: [] },
    });
    const gimnasio = await crearGimnasio(migrador.prisma);
    await migrador.prisma.suscripcion.create({
      data: { gimnasioId: gimnasio.id, planId: pro.id, precioMensual: 60_000 },
    });
    const base = {
      gimnasioId: gimnasio.id,
      registradoPorId: superadminId,
      fechaPago: new Date(),
      vigenteHasta: new Date(),
    };
    const cambio = await migrador.prisma.pagoSuscripcion.create({
      data: {
        ...base,
        monto: 20_000,
        meses: 0,
        tipo: 'cambio_plan',
        planAnteriorId: basico.id,
        precioAnterior: 40_000,
      },
    });
    const mensualidad = await migrador.prisma.pagoSuscripcion.create({
      data: { ...base, monto: 60_000, meses: 1, tipo: 'mensualidad' },
    });

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/plataforma/gimnasios/${gimnasio.id}`,
      headers: conToken(tokenSuperadmin),
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { pagos } = respuesta.json<{
      pagos: { id: string; devuelvePlan: { nombre: string; cobroAutomatico: boolean } | null }[];
    }>();
    expect(pagos.find((p) => p.id === cambio.id)?.devuelvePlan).toEqual({
      nombre: basico.nombre,
      cobroAutomatico: false,
    });
    expect(pagos.find((p) => p.id === mensualidad.id)?.devuelvePlan).toBeNull();
  });
});
