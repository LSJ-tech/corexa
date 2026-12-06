import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { ErrorApp } from '../../../src/lib/errores.js';
import {
  crearPlan,
  editarPlan,
  MENSAJE_NOMBRE_REPETIDO,
  MENSAJE_PLAN_CAMBIO,
} from '../../../src/modules/planes/servicio.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, crearUsuario } from '../../apoyo/fabricas.js';

/** Crear y editar planes como servicio (lo usan la ruta directa y las solicitudes aprobadas). */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

async function escenario() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    rol: 'entrenador',
  });
  const plan = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: g.plan.id } });
  const comoAdmin = <T>(op: Parameters<typeof enContexto<T>>[2]) =>
    enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), op);
  return { g, entrenador, plan, comoAdmin };
}

const DATOS = { nombre: 'Plan de verano', precio: 20_000, duracionDias: 30, activo: true };

describe('crearPlan', () => {
  it('con solicitadoPorId lo deja en la auditoría plan.crear', async () => {
    const e = await escenario();
    const creado = await e.comoAdmin((tx) =>
      crearPlan(tx, {
        gimnasioId: e.g.gimnasio.id,
        usuarioId: e.g.admin.id,
        datos: DATOS,
        solicitadoPorId: e.entrenador.id,
      }),
    );
    expect(creado).toMatchObject({ nombre: DATOS.nombre, precio: 20_000, membresiasVigentes: 0 });
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_CREAR, entidadId: creado.id },
    });
    expect(auditoria.usuarioId).toBe(e.g.admin.id);
    expect(auditoria.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });
  });

  it('sin solicitadoPorId la auditoría no lo lleva', async () => {
    const e = await escenario();
    const creado = await e.comoAdmin((tx) =>
      crearPlan(tx, { gimnasioId: e.g.gimnasio.id, usuarioId: e.g.admin.id, datos: DATOS }),
    );
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_CREAR, entidadId: creado.id },
    });
    expect(auditoria.datos).not.toHaveProperty('solicitadoPorId');
  });

  it('con un nombre repetido lanza 409 sin abortar la transacción', async () => {
    const e = await escenario();
    const resultado = await e.comoAdmin(async (tx) => {
      const error = await crearPlan(tx, {
        gimnasioId: e.g.gimnasio.id,
        usuarioId: e.g.admin.id,
        datos: { ...DATOS, nombre: e.plan.nombre },
      }).catch((fallo: unknown) => fallo);
      // Si la transacción hubiera quedado abortada, esta consulta fallaría.
      const filas = await tx.$queryRaw<{ uno: number }[]>`SELECT 1 AS uno`;
      return { error, filas };
    });
    expect(resultado.error).toBeInstanceOf(ErrorApp);
    expect(resultado.error).toMatchObject({ estadoHttp: 409, message: MENSAJE_NOMBRE_REPETIDO });
    expect(resultado.filas).toHaveLength(1);
  });
});

describe('editarPlan', () => {
  it('con una versión vieja lanza 409 "El plan cambió…" y no cambia nada', async () => {
    const e = await escenario();
    const vieja = new Date(e.plan.actualizadoEn.getTime() - 60_000);
    const error = await e
      .comoAdmin((tx) =>
        editarPlan(tx, {
          id: e.plan.id,
          gimnasioId: e.g.gimnasio.id,
          usuarioId: e.g.admin.id,
          datos: { ...DATOS, nombre: e.plan.nombre, precio: 99_000 },
          versionEsperada: vieja,
        }),
      )
      .catch((fallo: unknown) => fallo);
    expect(error).toMatchObject({ estadoHttp: 409, message: MENSAJE_PLAN_CAMBIO });
    const despues = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: e.plan.id } });
    expect(despues.precio).toBe(e.plan.precio);
  });

  it('si el administrador guarda el plan justo mientras se aprueba, gana el administrador y la aprobación recibe 409', async () => {
    const e = await escenario();
    const base = { id: e.plan.id, gimnasioId: e.g.gimnasio.id, usuarioId: e.g.admin.id };
    let soltar: () => void = () => undefined;
    const espera = new Promise<void>((resolver) => {
      soltar = resolver;
    });
    let yaEdito: () => void = () => undefined;
    const aEdito = new Promise<void>((resolver) => {
      yaEdito = resolver;
    });
    // El administrador guarda y su transacción sigue abierta un momento.
    const directa = e.comoAdmin(async (tx) => {
      await editarPlan(tx, {
        ...base,
        datos: { ...DATOS, nombre: e.plan.nombre, precio: 40_000 },
      });
      yaEdito();
      await espera;
    });
    await aEdito;
    // Mientras tanto se aprueba la solicitud, pedida con la versión de antes.
    const aprobada = e
      .comoAdmin((tx) =>
        editarPlan(tx, {
          ...base,
          datos: { ...DATOS, nombre: e.plan.nombre, precio: 31_000 },
          versionEsperada: e.plan.actualizadoEn,
          solicitadoPorId: e.entrenador.id,
        }),
      )
      .catch((fallo: unknown) => fallo);
    await new Promise((resolver) => setTimeout(resolver, 500));
    soltar();
    await directa;

    expect(await aprobada).toMatchObject({ estadoHttp: 409, message: MENSAJE_PLAN_CAMBIO });
    const despues = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: e.plan.id } });
    expect(despues.precio).toBe(40_000);
  });

  it('con la versión vigente edita y deja solicitadoPorId en plan.editar', async () => {
    const e = await escenario();
    const editado = await e.comoAdmin((tx) =>
      editarPlan(tx, {
        id: e.plan.id,
        gimnasioId: e.g.gimnasio.id,
        usuarioId: e.g.admin.id,
        datos: { ...DATOS, nombre: e.plan.nombre, precio: 31_000 },
        versionEsperada: e.plan.actualizadoEn,
        solicitadoPorId: e.entrenador.id,
      }),
    );
    expect(editado.precio).toBe(31_000);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PLAN_EDITAR, entidadId: e.plan.id },
    });
    expect(auditoria.datos).toMatchObject({ solicitadoPorId: e.entrenador.id });
  });

  it('sin versionEsperada se comporta como la ruta', async () => {
    const e = await escenario();
    const editado = await e.comoAdmin((tx) =>
      editarPlan(tx, {
        id: e.plan.id,
        gimnasioId: e.g.gimnasio.id,
        usuarioId: e.g.admin.id,
        datos: { ...DATOS, nombre: e.plan.nombre, precio: 32_000 },
      }),
    );
    expect(editado.precio).toBe(32_000);
  });

  it('renombrar a un nombre que ya tiene otro plan lanza 409 sin error de base', async () => {
    const e = await escenario();
    const otro = await migrador.prisma.plan.create({
      data: { gimnasioId: e.g.gimnasio.id, nombre: 'Otro plan', precio: 10_000, duracionDias: 30 },
    });
    const error = await e
      .comoAdmin((tx) =>
        editarPlan(tx, {
          id: otro.id,
          gimnasioId: e.g.gimnasio.id,
          usuarioId: e.g.admin.id,
          datos: { ...DATOS, nombre: e.plan.nombre },
        }),
      )
      .catch((fallo: unknown) => fallo);
    expect(error).toMatchObject({ estadoHttp: 409, message: MENSAJE_NOMBRE_REPETIDO });
  });

  it('un plan que no existe lanza 404', async () => {
    const e = await escenario();
    const error = await e
      .comoAdmin((tx) =>
        editarPlan(tx, {
          id: crypto.randomUUID(),
          gimnasioId: e.g.gimnasio.id,
          usuarioId: e.g.admin.id,
          datos: DATOS,
        }),
      )
      .catch((fallo: unknown) => fallo);
    expect(error).toMatchObject({ estadoHttp: 404 });
  });
});
