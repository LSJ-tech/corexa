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
import { crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';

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
