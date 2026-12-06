import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Solicitudes de aprobación (diseño 2026-12-05): aislamiento entre gimnasios, permisos por
 * columna y la regla de una sola solicitud pendiente por tipo y entidad. Directo contra la base
 * con el rol de la aplicación, sin filtrar por gimnasio.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let entrenadorA: { id: string };
let solicitudB: { id: string };

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  entrenadorA = await crearUsuario(migrador.prisma, {
    gimnasioId: a.gimnasio.id,
    rol: 'entrenador',
  });
  solicitudB = await migrador.prisma.solicitudAprobacion.create({
    data: nueva(b, b.admin.id),
  });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

function nueva(g: GimnasioCompleto, solicitanteId: string, extra: object = {}) {
  return {
    gimnasioId: g.gimnasio.id,
    tipo: 'autorizar_ingreso',
    entidadId: g.socio.id,
    socioId: g.socio.id,
    motivo: 'Pagó en efectivo',
    solicitanteId,
    expiraEn: new Date(Date.now() + 600_000),
    ...extra,
  };
}

const comoA = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, contextoDe(entrenadorA.id, a.gimnasio.id), operacion);

describe('aislamiento de las solicitudes', () => {
  it('un gimnasio no ve las del otro', async () => {
    const propia = await migrador.prisma.solicitudAprobacion.create({
      data: nueva(a, entrenadorA.id),
    });
    const vistas = await comoA((tx) => tx.solicitudAprobacion.findMany());
    expect(vistas.map((s) => s.id)).toContain(propia.id);
    expect(vistas.map((s) => s.id)).not.toContain(solicitudB.id);
  });

  it('sin contexto no se ve nada', async () => {
    const vistas = await app.prisma.solicitudAprobacion.findMany();
    expect(vistas).toHaveLength(0);
  });

  it('puede crear una suya, pero no una de otro gimnasio', async () => {
    const otro = await crearGimnasioCompleto(migrador.prisma);
    const entrenador = await crearUsuario(migrador.prisma, {
      gimnasioId: otro.gimnasio.id,
      rol: 'entrenador',
    });
    const creada = await enContexto(app.prisma, contextoDe(entrenador.id, otro.gimnasio.id), (tx) =>
      tx.solicitudAprobacion.create({ data: nueva(otro, entrenador.id) }),
    );
    expect(creada.estado).toBe('pendiente');
    await expect(
      comoA((tx) => tx.solicitudAprobacion.create({ data: nueva(b, entrenadorA.id) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no puede resolver una solicitud de otro gimnasio', async () => {
    const cambiadas = await comoA((tx) =>
      tx.solicitudAprobacion.updateMany({
        where: { id: solicitudB.id },
        data: { estado: 'aprobada', resueltaPorId: a.admin.id, resueltaEn: new Date() },
      }),
    );
    expect(cambiadas.count).toBe(0);
    const fila = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: solicitudB.id },
    });
    expect(fila.estado).toBe('pendiente');
  });
});

describe('qué se puede cambiar', () => {
  it('no se pueden cambiar el tipo, el solicitante ni el motivo, y nada se borra', async () => {
    const fila = await migrador.prisma.solicitudAprobacion.create({
      data: nueva(a, entrenadorA.id, { entidadId: a.membresia.id }),
    });
    for (const data of [
      { tipo: 'anular_pago' },
      { solicitanteId: a.admin.id },
      { motivo: 'otro' },
      { entidadId: a.socio.id },
    ]) {
      await expect(
        comoA((tx) => tx.solicitudAprobacion.update({ where: { id: fila.id }, data })),
      ).rejects.toThrow(SIN_PERMISO);
    }
    await expect(
      comoA((tx) => tx.solicitudAprobacion.delete({ where: { id: fila.id } })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('la base no deja una resolución a medias', async () => {
    const fila = await migrador.prisma.solicitudAprobacion.create({
      data: nueva(a, entrenadorA.id, { entidadId: a.plan.id }),
    });
    await expect(
      comoA((tx) =>
        tx.solicitudAprobacion.update({ where: { id: fila.id }, data: { estado: 'aprobada' } }),
      ),
    ).rejects.toThrow();
    await expect(
      comoA((tx) =>
        tx.solicitudAprobacion.update({ where: { id: fila.id }, data: { estado: 'inventada' } }),
      ),
    ).rejects.toThrow();
  });
});

describe('una sola pendiente por tipo y entidad', () => {
  it('la segunda choca, y una resuelta no impide pedir otra', async () => {
    const socio = await migrador.prisma.socio.create({
      data: {
        gimnasioId: a.gimnasio.id,
        rut: '11111111-1',
        nombre: 'Prueba',
        apellido: 'Única',
        telefono: '+56911111111',
      },
    });
    const datos = nueva(a, entrenadorA.id, { entidadId: socio.id, socioId: socio.id });
    const primera = await migrador.prisma.solicitudAprobacion.create({ data: datos });
    await expect(migrador.prisma.solicitudAprobacion.create({ data: datos })).rejects.toThrow(
      /solicitudes_aprobacion_pendiente_key|Unique constraint/,
    );
    await comoA((tx) =>
      tx.solicitudAprobacion.update({
        where: { id: primera.id },
        data: {
          estado: 'rechazada',
          resueltaPorId: a.admin.id,
          resueltaEn: new Date(),
          motivoRechazo: 'No',
        },
      }),
    );
    const nuevaPendiente = await migrador.prisma.solicitudAprobacion.create({ data: datos });
    expect(nuevaPendiente.estado).toBe('pendiente');
  });
});

describe('tipos y datos de la etapa 3', () => {
  const nuevaPlan = (extra: object = {}) =>
    nueva(a, entrenadorA.id, {
      tipo: 'crear_plan',
      entidadId: crypto.randomUUID(),
      socioId: null,
      datos: { plan: { nombre: 'Verano' } },
      ...extra,
    });

  it('acepta un tipo nuevo con datos y rechaza un tipo desconocido', async () => {
    const creada = await migrador.prisma.solicitudAprobacion.create({ data: nuevaPlan() });
    expect(creada.tipo).toBe('crear_plan');
    await expect(
      migrador.prisma.solicitudAprobacion.create({ data: nuevaPlan({ tipo: 'borrar_todo' }) }),
    ).rejects.toThrow(/solicitudes_aprobacion_tipo_check/);
  });

  it('un tipo nuevo sin datos, o con datos que no son un objeto, choca con el CHECK', async () => {
    await expect(
      migrador.prisma.solicitudAprobacion.create({ data: nuevaPlan({ datos: undefined }) }),
    ).rejects.toThrow(/solicitudes_aprobacion_datos_check/);
    await expect(
      migrador.prisma.solicitudAprobacion.create({ data: nuevaPlan({ datos: [1, 2] }) }),
    ).rejects.toThrow(/solicitudes_aprobacion_datos_check/);
  });

  it('los tipos de la etapa 1 siguen sin datos', async () => {
    const creada = await migrador.prisma.solicitudAprobacion.create({
      data: nueva(a, entrenadorA.id, { entidadId: crypto.randomUUID() }),
    });
    expect(creada.datos).toBeNull();
  });

  it('la aplicación no puede actualizar datos', async () => {
    const creada = await migrador.prisma.solicitudAprobacion.create({ data: nuevaPlan() });
    await expect(
      comoA((tx) =>
        tx.solicitudAprobacion.update({ where: { id: creada.id }, data: { datos: {} } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
  });
});
