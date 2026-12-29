import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';
import { pngLiso } from '../../apoyo/png.js';

/**
 * Logos de los gimnasios. Se prueba con el rol de la aplicación y sin filtrar por gimnasio, para
 * demostrar que protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const imagen = new Uint8Array(pngLiso(192));
const datos = (gimnasioId: string) => ({ gimnasioId, icono192: imagen, icono512: imagen });

async function conLogo() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.logoGimnasio.create({ data: datos(g.gimnasio.id) });
  return g;
}

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(g: GimnasioCompleto, operacion: Operacion<T>) =>
  enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), operacion);

describe('logos_gimnasio', () => {
  it('sin contexto no se ve nada', async () => {
    await conLogo();
    await expect(app.prisma.logoGimnasio.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio no lee, crea ni cambia el logo de otro', async () => {
    const a = await conLogo();
    const b = await conLogo();
    const sinLogo = await crearGimnasioCompleto(migrador.prisma);
    const visto = await como(a, async (tx) => ({
      filas: (await tx.logoGimnasio.findMany()).map((x) => x.gimnasioId),
      cambiadas: (
        await tx.logoGimnasio.updateMany({
          where: { gimnasioId: b.gimnasio.id },
          data: { icono192: null, icono512: null },
        })
      ).count,
    }));
    expect(visto).toEqual({ filas: [a.gimnasio.id], cambiadas: 0 });
    await expect(
      como(a, (tx) => tx.logoGimnasio.create({ data: datos(sinLogo.gimnasio.id) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('la aplicación no puede borrar, cambiar de gimnasio ni la fecha de creación', async () => {
    const a = await conLogo();
    const b = await crearGimnasioCompleto(migrador.prisma);
    await expect(como(a, (tx) => tx.logoGimnasio.deleteMany())).rejects.toThrow(SIN_PERMISO);
    await expect(
      como(a, (tx) => tx.logoGimnasio.updateMany({ data: { gimnasioId: b.gimnasio.id } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      como(a, (tx) => tx.logoGimnasio.updateMany({ data: { creadoEn: new Date() } })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it.each([
    ['solo una de las imágenes', { icono192: null }],
    ['un 192 de más de 150 KB', { icono192: new Uint8Array(153_601) }],
    ['un 512 de más de 800 KB', { icono512: new Uint8Array(819_201) }],
  ])('la base rechaza %s', async (_caso, data) => {
    const g = await conLogo();
    await expect(como(g, (tx) => tx.logoGimnasio.updateMany({ data }))).rejects.toThrow(
      /check constraint/,
    );
  });

  it('un gimnasio vacío con logo se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    await migrador.prisma.logoGimnasio.create({ data: datos(gimnasio.id) });
    const { id } = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const [fila] = await enContexto(
      app.prisma,
      { usuarioId: id, gimnasioId: gimnasio.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
    await expect(
      migrador.prisma.logoGimnasio.count({ where: { gimnasioId: gimnasio.id } }),
    ).resolves.toBe(0);
  });
});
