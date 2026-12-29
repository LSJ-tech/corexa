import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { buscarActivacionPorHash } from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Códigos para activar la tablet de entrada. Se prueba con el rol de la aplicación y sin filtrar
 * por gimnasio, para demostrar que protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const DIEZ_MINUTOS = 600_000;
const hash = () => randomUUID().replaceAll('-', '').repeat(2);
const enUnRato = () => new Date(Date.now() + DIEZ_MINUTOS);

const datos = (g: GimnasioCompleto) => ({
  gimnasioId: g.gimnasio.id,
  nombre: 'Entrada',
  codigoHash: hash(),
  creadoPorId: g.admin.id,
  venceEn: enUnRato(),
});

/** Gimnasio con un código pendiente. */
async function conCodigo() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const activacion = await migrador.prisma.activacionTablet.create({ data: datos(g) });
  return { g, activacion };
}

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(g: GimnasioCompleto, operacion: Operacion<T>) =>
  enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), operacion);

describe('activaciones_tablet', () => {
  it('sin contexto no se ve nada', async () => {
    await conCodigo();
    await expect(app.prisma.activacionTablet.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio crea, lee y reemplaza su código', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol: 'staff' });
    const visto = await como(g, async (tx) => {
      await tx.activacionTablet.create({ data: datos(g) });
      const codigoHash = hash();
      await tx.activacionTablet.update({
        where: { gimnasioId: g.gimnasio.id },
        data: {
          nombre: 'Otra',
          codigoHash,
          creadoPorId: staff.id,
          creadoEn: new Date(),
          venceEn: enUnRato(),
          usadoEn: null,
        },
      });
      return { codigoHash, filas: await tx.activacionTablet.findMany() };
    });
    expect(visto.filas).toEqual([
      expect.objectContaining({
        gimnasioId: g.gimnasio.id,
        nombre: 'Otra',
        codigoHash: visto.codigoHash,
        creadoPorId: staff.id,
      }),
    ]);
  });

  it('un gimnasio no lee, crea ni cambia el código de otro', async () => {
    const a = await conCodigo();
    const b = await conCodigo();
    const sinCodigo = await crearGimnasioCompleto(migrador.prisma);
    const visto = await como(a.g, async (tx) => ({
      filas: (await tx.activacionTablet.findMany()).map((x) => x.gimnasioId),
      cambiadas: (
        await tx.activacionTablet.updateMany({
          where: { gimnasioId: b.g.gimnasio.id },
          data: { usadoEn: new Date() },
        })
      ).count,
    }));
    expect(visto).toEqual({ filas: [a.g.gimnasio.id], cambiadas: 0 });
    await expect(
      como(a.g, (tx) => tx.activacionTablet.create({ data: datos(sinCodigo) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('el autor tiene que ser del mismo gimnasio', async () => {
    const a = await conCodigo();
    const b = await crearGimnasioCompleto(migrador.prisma);
    const c = await crearGimnasioCompleto(migrador.prisma);
    await expect(
      como(a.g, (tx) => tx.activacionTablet.updateMany({ data: { creadoPorId: b.admin.id } })),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      como(c, (tx) =>
        tx.activacionTablet.create({ data: { ...datos(c), creadoPorId: b.admin.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('la aplicación no puede borrar ni cambiar de gimnasio un código', async () => {
    const a = await conCodigo();
    const b = await crearGimnasioCompleto(migrador.prisma);
    await expect(como(a.g, (tx) => tx.activacionTablet.deleteMany())).rejects.toThrow(SIN_PERMISO);
    await expect(
      como(a.g, (tx) => tx.activacionTablet.updateMany({ data: { gimnasioId: b.gimnasio.id } })),
    ).rejects.toThrow(SIN_PERMISO);
  });
});

describe('activacion_por_codigo', () => {
  it('resuelve un código pendiente, sin sesión', async () => {
    const { g, activacion } = await conCodigo();
    await expect(buscarActivacionPorHash(app.prisma, activacion.codigoHash)).resolves.toEqual({
      gimnasioId: g.gimnasio.id,
      creadoPorId: g.admin.id,
      nombre: 'Entrada',
    });
    await expect(buscarActivacionPorHash(app.prisma, hash())).resolves.toBeNull();
  });

  it.each([
    ['usado', { usadoEn: new Date() }],
    ['vencido', { venceEn: new Date(Date.now() - DIEZ_MINUTOS) }],
  ])('no resuelve un código %s', async (_caso, data) => {
    const { g, activacion } = await conCodigo();
    await migrador.prisma.activacionTablet.update({
      where: { gimnasioId: g.gimnasio.id },
      data,
    });
    await expect(buscarActivacionPorHash(app.prisma, activacion.codigoHash)).resolves.toBeNull();
  });

  it('no resuelve con el autor desactivado', async () => {
    const { g, activacion } = await conCodigo();
    await migrador.prisma.usuario.update({ where: { id: g.admin.id }, data: { activo: false } });
    await expect(buscarActivacionPorHash(app.prisma, activacion.codigoHash)).resolves.toBeNull();
  });

  it('no resuelve con el gimnasio inactivo', async () => {
    const { g, activacion } = await conCodigo();
    await migrador.prisma.gimnasio.update({
      where: { id: g.gimnasio.id },
      data: { activo: false },
    });
    await expect(buscarActivacionPorHash(app.prisma, activacion.codigoHash)).resolves.toBeNull();
  });
});

describe('un código pendiente no impide eliminar', () => {
  const comoSuperadmin = async <T>(gimnasioId: string, operacion: Operacion<T>) => {
    const { id } = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    return enContexto(app.prisma, { usuarioId: id, gimnasioId, superadmin: true }, operacion);
  };
  const quedan = (gimnasioId: string) =>
    migrador.prisma.activacionTablet.count({ where: { gimnasioId } });

  it('un gimnasio vacío', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.activacionTablet.create({
      data: {
        gimnasioId: gimnasio.id,
        nombre: 'Entrada',
        codigoHash: hash(),
        creadoPorId: admin.id,
        venceEn: enUnRato(),
      },
    });
    const [fila] = await comoSuperadmin(
      gimnasio.id,
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
    await expect(quedan(gimnasio.id)).resolves.toBe(0);
  });

  it('una cuenta sin actividad', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const nuevo = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol: 'staff' });
    await migrador.prisma.activacionTablet.create({
      data: { ...datos(g), creadoPorId: nuevo.id },
    });
    const [fila] = await comoSuperadmin(
      g.gimnasio.id,
      (tx) =>
        tx.$queryRaw<{ resultado: string }[]>`
          SELECT eliminar_usuario_sin_actividad(${nuevo.id}::uuid) AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
    await expect(quedan(g.gimnasio.id)).resolves.toBe(0);
  });
});
