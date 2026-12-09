import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { eliminarPlan, MENSAJE_PLAN_CON_HISTORIAL } from '../../../src/modules/planes/servicio.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasioCompleto,
  crearMembresia,
  crearPlan,
  crearSocio,
} from '../../apoyo/fabricas.js';

/** Eliminar un plan que nunca tuvo membresías (el plan con historial solo se desactiva). */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

/** Un gimnasio con admin y un plan sin ninguna membresía. */
async function escenario() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
  const comoAdmin = <T>(op: Parameters<typeof enContexto<T>>[2]) =>
    enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), op);
  const eliminar = (id: string) =>
    comoAdmin((tx) => eliminarPlan(tx, { id, gimnasioId: g.gimnasio.id, usuarioId: g.admin.id }));
  return { g, plan, comoAdmin, eliminar };
}

const existe = (id: string) => migrador.prisma.plan.count({ where: { id } });

describe('eliminarPlan', () => {
  it('borra un plan sin membresías y deja plan.eliminar con nombre y precio', async () => {
    const e = await escenario();

    await e.eliminar(e.plan.id);

    expect(await existe(e.plan.id)).toBe(0);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_ELIMINAR, entidadId: e.plan.id },
    });
    expect(auditoria.usuarioId).toBe(e.g.admin.id);
    expect(auditoria.datos).toMatchObject({ nombre: e.plan.nombre, precio: e.plan.precio });
  });

  it('con una membresía vigente responde conflicto MENSAJE_PLAN_CON_HISTORIAL y no borra', async () => {
    const e = await escenario();

    // El plan del escenario completo tiene una membresía activa.
    const error = await e.eliminar(e.g.plan.id).catch((fallo: unknown) => fallo);

    expect(error).toMatchObject({ estadoHttp: 409, message: MENSAJE_PLAN_CON_HISTORIAL });
    expect(await existe(e.g.plan.id)).toBe(1);
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.PLAN_ELIMINAR, entidadId: e.g.plan.id },
      }),
    ).toBe(0);
  });

  it('con solo una membresía terminada también responde conflicto', async () => {
    const e = await escenario();
    const socio = await crearSocio(migrador.prisma, e.g.gimnasio.id);
    await crearMembresia(migrador.prisma, {
      gimnasioId: e.g.gimnasio.id,
      socioId: socio.id,
      planId: e.plan.id,
      creadoPorId: e.g.admin.id,
    });
    await migrador.prisma.membresia.updateMany({
      where: { planId: e.plan.id },
      data: { estado: 'terminada' },
    });

    const error = await e.eliminar(e.plan.id).catch((fallo: unknown) => fallo);

    expect(error).toMatchObject({ estadoHttp: 409, message: MENSAJE_PLAN_CON_HISTORIAL });
    expect(await existe(e.plan.id)).toBe(1);
  });

  it('un plan de otro gimnasio es no encontrado y sigue existiendo', async () => {
    const e = await escenario();
    const otro = await crearGimnasioCompleto(migrador.prisma);
    const planAjeno = await crearPlan(migrador.prisma, otro.gimnasio.id);

    const error = await e.eliminar(planAjeno.id).catch((fallo: unknown) => fallo);

    expect(error).toMatchObject({ estadoHttp: 404 });
    expect(await existe(planAjeno.id)).toBe(1);
  });

  it('un plan inexistente es no encontrado', async () => {
    const e = await escenario();

    const error = await e.eliminar(crypto.randomUUID()).catch((fallo: unknown) => fallo);

    expect(error).toMatchObject({ estadoHttp: 404, message: 'No encontramos ese plan.' });
  });

  it('la aplicación no puede borrar planes directamente', async () => {
    const e = await escenario();

    await expect(
      e.comoAdmin((tx) => tx.$executeRaw`DELETE FROM planes WHERE id = ${e.plan.id}::uuid`),
    ).rejects.toThrow(/permission denied|permiso/i);
    expect(await existe(e.plan.id)).toBe(1);
  });
});

/**
 * La función corre como dueño de las tablas (se salta RLS): su propio filtro por gimnasio es la
 * única barrera entre gimnasios. Estos tests la llaman directo, sin pasar por el servicio.
 */
describe('eliminar_plan_sin_membresias (la función)', () => {
  const llamar = (
    tx: Parameters<Parameters<typeof enContexto<string | undefined>>[2]>[0],
    id: string,
  ) =>
    tx.$queryRaw<
      { resultado: string }[]
    >`SELECT eliminar_plan_sin_membresias(${id}::uuid) AS resultado`.then(
      (filas) => filas[0]?.resultado,
    );

  it('no borra el plan de otro gimnasio aunque se la llame con su id', async () => {
    const e = await escenario();
    const otro = await crearGimnasioCompleto(migrador.prisma);
    const planAjeno = await crearPlan(migrador.prisma, otro.gimnasio.id);

    const resultado = await e.comoAdmin((tx) => llamar(tx, planAjeno.id));

    expect(resultado).toBe('no_existe');
    expect(await existe(planAjeno.id)).toBe(1);
  });

  it('sin contexto de gimnasio no borra nada', async () => {
    const e = await escenario();

    const filas = await app.prisma.$queryRaw<
      { resultado: string }[]
    >`SELECT eliminar_plan_sin_membresias(${e.plan.id}::uuid) AS resultado`;

    expect(filas[0]?.resultado).toBe('no_existe');
    expect(await existe(e.plan.id)).toBe(1);
  });
});
