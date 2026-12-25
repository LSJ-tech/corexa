import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Lista de rescate: los contactos a socios que dejaron de venir y el interruptor por gimnasio.
 * Se prueba con el rol de la aplicación y sin filtrar por gimnasio, para demostrar que protege
 * la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let contactoA: { id: string };
let contactoB: { id: string };

const datosContacto = (g: GimnasioCompleto) => ({
  gimnasioId: g.gimnasio.id,
  socioId: g.socio.id,
  usuarioId: g.admin.id,
});

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  contactoA = await migrador.prisma.contactoRescate.create({ data: datosContacto(a) });
  contactoB = await migrador.prisma.contactoRescate.create({ data: datosContacto(b) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(contexto: ContextoBD, operacion: Operacion<T>) =>
  enContexto(app.prisma, contexto, operacion);
const comoAdminA = <T>(operacion: Operacion<T>) =>
  como(contextoDe(a.admin.id, a.gimnasio.id), operacion);
const comoSuperadmin = <T>(gimnasioId: string, operacion: Operacion<T>) =>
  como({ usuarioId: superadminId, gimnasioId, superadmin: true }, operacion);

const listaRescateDe = async (gimnasioId: string) =>
  (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: gimnasioId } })).listaRescate;

describe('contactos_rescate', () => {
  it('sin contexto no se ve nada', async () => {
    await expect(app.prisma.contactoRescate.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio da de alta, lee y anula los suyos', async () => {
    const visto = await comoAdminA(async (tx) => {
      const creado = await tx.contactoRescate.create({ data: datosContacto(a) });
      const anulado = await tx.contactoRescate.update({
        where: { id: creado.id },
        data: { anuladoEn: new Date() },
      });
      return { anulado, ids: (await tx.contactoRescate.findMany()).map((c) => c.id) };
    });
    expect(visto.anulado.anuladoEn).not.toBeNull();
    expect(visto.ids).toEqual(expect.arrayContaining([contactoA.id, visto.anulado.id]));
    expect(visto.ids).not.toContain(contactoB.id);
  });

  it('un gimnasio no lee, crea ni anula contactos de otro', async () => {
    const visto = await comoAdminA(async (tx) => ({
      deB: await tx.contactoRescate.findMany({ where: { gimnasioId: b.gimnasio.id } }),
      anulados: (
        await tx.contactoRescate.updateMany({
          where: { id: contactoB.id },
          data: { anuladoEn: new Date() },
        })
      ).count,
    }));
    expect(visto).toEqual({ deB: [], anulados: 0 });
    await expect(
      comoAdminA((tx) => tx.contactoRescate.create({ data: datosContacto(b) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no se cruza un socio ni un usuario de otro gimnasio', async () => {
    await expect(
      comoAdminA((tx) =>
        tx.contactoRescate.create({ data: { ...datosContacto(a), socioId: b.socio.id } }),
      ),
    ).rejects.toThrow(/foreign key/i);
    await expect(
      comoAdminA((tx) =>
        tx.contactoRescate.create({ data: { ...datosContacto(a), usuarioId: b.admin.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('la aplicación no borra ni cambia otra cosa que la anulación', async () => {
    await expect(comoAdminA((tx) => tx.contactoRescate.deleteMany())).rejects.toThrow(SIN_PERMISO);
    for (const data of [
      { gimnasioId: b.gimnasio.id },
      { socioId: b.socio.id },
      { usuarioId: b.admin.id },
      { creadoEn: new Date('2000-01-01') },
    ]) {
      await expect(
        comoAdminA((tx) => tx.contactoRescate.updateMany({ where: { id: contactoA.id }, data })),
      ).rejects.toThrow(SIN_PERMISO);
    }
  });

  it('un gimnasio vacío se elimina', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    const filas = await comoSuperadmin(
      gimnasio.id,
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(filas[0]?.resultado).toBe('eliminado');
  });
});

describe('el interruptor lista_rescate', () => {
  it('nace apagado', async () => {
    expect(await listaRescateDe(a.gimnasio.id)).toBe(false);
  });

  it('el administrador no lo puede encender, ni por SQL en su contexto', async () => {
    const cambiados = await comoAdminA(async (tx) => ({
      porPrisma: (
        await tx.gimnasio.updateMany({
          where: { id: a.gimnasio.id },
          data: { listaRescate: true },
        })
      ).count,
      porSql: await tx.$executeRaw`
        UPDATE gimnasios SET lista_rescate = true WHERE id = ${a.gimnasio.id}::uuid`,
    }));
    expect(cambiados).toEqual({ porPrisma: 0, porSql: 0 });
    expect(await listaRescateDe(a.gimnasio.id)).toBe(false);
  });

  it('el superadmin lo enciende en el gimnasio de su contexto, y en ningún otro', async () => {
    const cambiados = await comoSuperadmin(a.gimnasio.id, async (tx) => ({
      propio: (
        await tx.gimnasio.updateMany({
          where: { id: a.gimnasio.id },
          data: { listaRescate: true },
        })
      ).count,
      ajeno: (
        await tx.gimnasio.updateMany({
          where: { id: b.gimnasio.id },
          data: { listaRescate: true },
        })
      ).count,
    }));
    expect(cambiados).toEqual({ propio: 1, ajeno: 0 });
    expect(await listaRescateDe(a.gimnasio.id)).toBe(true);
    expect(await listaRescateDe(b.gimnasio.id)).toBe(false);
  });
});
