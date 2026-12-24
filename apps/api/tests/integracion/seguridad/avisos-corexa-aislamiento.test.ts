import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { contextoDeCorexa } from '../../../src/modules/pago-corexa/contexto.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Avisos de COREXA: a quién se le avisó y el interruptor y el correo para alertas. Un gimnasio
 * no lee ni escribe nada de esto; solo escribe el contexto `app.corexa`, sobre el gimnasio de su
 * contexto. Se prueba con el rol de la aplicación y sin filtrar por gimnasio, para demostrar que
 * protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

/** Los ajustes que escribe este archivo: la base es compartida y se dejan como estaban. */
const AJUSTES = {
  datos_transferencia: 'Cuenta ficticia 000-000',
  correo_alertas: 'alertas@example.com',
  avisos_vencimiento: 'si',
};
const CLAVES = Object.keys(AJUSTES);

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let avisoA: { id: string };
let avisoB: { id: string };
let ajustesPrevios: { clave: string; valor: string }[] | undefined;

const hoy = fechaADate(hoyEnChile());

const datosAviso = (gimnasioId: string, usuarioId: string) => ({
  gimnasioId,
  usuarioId,
  tipo: 'por_vencer',
  fecha: hoy,
});

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  avisoA = await migrador.prisma.avisoCorexa.create({
    data: datosAviso(a.gimnasio.id, a.admin.id),
  });
  avisoB = await migrador.prisma.avisoCorexa.create({
    data: datosAviso(b.gimnasio.id, b.admin.id),
  });
  ajustesPrevios = await migrador.prisma.ajustePlataforma.findMany({
    where: { clave: { in: CLAVES } },
    select: { clave: true, valor: true },
  });
  await migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: { in: CLAVES } } });
  await migrador.prisma.ajustePlataforma.createMany({
    data: Object.entries(AJUSTES).map(([clave, valor]) => ({ clave, valor })),
  });
});

afterAll(async () => {
  // Sin lo previo (falló la preparación) no se borra nada.
  if (ajustesPrevios !== undefined) {
    await migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: { in: CLAVES } } });
    await migrador.prisma.ajustePlataforma.createMany({ data: ajustesPrevios });
  }
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(contexto: ContextoBD, operacion: Operacion<T>) =>
  enContexto(app.prisma, contexto, operacion);
const comoAdminA = <T>(operacion: Operacion<T>) =>
  como(contextoDe(a.admin.id, a.gimnasio.id), operacion);
const comoCorexa = <T>(gimnasioId: string | null, operacion: Operacion<T>) =>
  como(contextoDeCorexa(gimnasioId), operacion);
const comoSuperadmin = <T>(gimnasioId: string | null, operacion: Operacion<T>) =>
  como({ usuarioId: superadminId, gimnasioId, superadmin: true }, operacion);

describe('avisos_corexa', () => {
  it('sin contexto no se ve nada', async () => {
    await expect(app.prisma.avisoCorexa.findMany()).resolves.toEqual([]);
  });

  it('un administrador no lee ni escribe avisos_corexa', async () => {
    const visto = await comoAdminA(async (tx) => ({
      avisos: await tx.avisoCorexa.findMany(),
      cambiados: (await tx.avisoCorexa.updateMany({ data: { estado: 'enviado' } })).count,
    }));
    expect(visto).toEqual({ avisos: [], cambiados: 0 });
    await expect(
      comoAdminA((tx) =>
        tx.avisoCorexa.create({
          data: { ...datosAviso(a.gimnasio.id, a.admin.id), tipo: 'prueba' },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('el contexto corexa del gimnasio A da de alta, lee y cambia los suyos', async () => {
    const visto = await comoCorexa(a.gimnasio.id, async (tx) => {
      const creado = await tx.avisoCorexa.create({
        data: { ...datosAviso(a.gimnasio.id, a.admin.id), tipo: 'vencimiento' },
      });
      const cambiado = await tx.avisoCorexa.update({
        where: { id: creado.id },
        data: { estado: 'enviado', intentos: 1, intentadoEl: hoy, enviadoEn: new Date() },
      });
      return { cambiado, ids: (await tx.avisoCorexa.findMany()).map((aviso) => aviso.id) };
    });
    expect(visto.cambiado).toMatchObject({ estado: 'enviado', intentos: 1 });
    expect(visto.ids).toEqual(expect.arrayContaining([avisoA.id, visto.cambiado.id]));
    expect(visto.ids).not.toContain(avisoB.id);
  });

  it('el contexto corexa del gimnasio A no lee ni escribe los de B, ni uno de A con un usuario de B', async () => {
    const visto = await comoCorexa(a.gimnasio.id, async (tx) => ({
      deB: await tx.avisoCorexa.findMany({ where: { gimnasioId: b.gimnasio.id } }),
      cambiados: (
        await tx.avisoCorexa.updateMany({
          where: { id: avisoB.id },
          data: { estado: 'enviado' },
        })
      ).count,
    }));
    expect(visto).toEqual({ deB: [], cambiados: 0 });
    for (const data of [
      { ...datosAviso(b.gimnasio.id, b.admin.id), tipo: 'prueba' },
      { ...datosAviso(a.gimnasio.id, b.admin.id), tipo: 'prueba' },
    ]) {
      await expect(
        comoCorexa(a.gimnasio.id, (tx) => tx.avisoCorexa.create({ data })),
      ).rejects.toThrow(VIOLA_RLS);
    }
  });

  it('el superadmin los lee y no los escribe', async () => {
    const visto = await comoSuperadmin(a.gimnasio.id, async (tx) => ({
      ids: (await tx.avisoCorexa.findMany()).map((aviso) => aviso.id),
      cambiados: (await tx.avisoCorexa.updateMany({ data: { estado: 'fallido' } })).count,
    }));
    expect(visto.ids).toEqual(expect.arrayContaining([avisoA.id, avisoB.id]));
    expect(visto.cambiados).toBe(0);
    await expect(
      comoSuperadmin(a.gimnasio.id, (tx) =>
        tx.avisoCorexa.create({
          data: { ...datosAviso(a.gimnasio.id, a.admin.id), tipo: 'prueba' },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no se borra ni cambia de gimnasio, usuario, tipo o fecha', async () => {
    for (const data of [
      { gimnasioId: b.gimnasio.id },
      { usuarioId: b.admin.id },
      { tipo: 'prueba' },
      { fecha: new Date('2099-01-01') },
    ]) {
      await expect(
        comoCorexa(a.gimnasio.id, (tx) =>
          tx.avisoCorexa.updateMany({ where: { id: avisoA.id }, data }),
        ),
      ).rejects.toThrow(SIN_PERMISO);
    }
    await expect(comoCorexa(a.gimnasio.id, (tx) => tx.avisoCorexa.deleteMany())).rejects.toThrow(
      SIN_PERMISO,
    );
  });

  it('hay un solo aviso por usuario, tipo y fecha, con tipo y estado conocidos', async () => {
    const datos = datosAviso(a.gimnasio.id, a.admin.id);
    await expect(migrador.prisma.avisoCorexa.create({ data: datos })).rejects.toThrow(/unique/i);
    await expect(
      migrador.prisma.avisoCorexa.create({ data: { ...datos, tipo: 'otro' } }),
    ).rejects.toThrow(/avisos_corexa_tipo_check/);
    await expect(
      migrador.prisma.avisoCorexa.update({ where: { id: avisoA.id }, data: { estado: 'otro' } }),
    ).rejects.toThrow(/avisos_corexa_estado_check/);
  });

  it('un gimnasio vacío con avisos se elimina', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.avisoCorexa.create({ data: datosAviso(gimnasio.id, admin.id) });
    const filas = await comoSuperadmin(
      gimnasio.id,
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(filas[0]?.resultado).toBe('eliminado');
    expect(await migrador.prisma.avisoCorexa.count({ where: { gimnasioId: gimnasio.id } })).toBe(0);
  });
});

describe('los ajustes de los avisos', () => {
  const clavesVistas = async (tx: Parameters<Operacion<unknown>>[0]) =>
    (await tx.ajustePlataforma.findMany({ where: { clave: { in: CLAVES } } }))
      .map((ajuste) => ajuste.clave)
      .sort((x, y) => x.localeCompare(y));

  it('un administrador lee los datos para transferir y no lee correo_alertas ni avisos_vencimiento', async () => {
    expect(await comoAdminA(clavesVistas)).toEqual(['datos_transferencia']);
    // La del día de cobro la trae la base recién migrada.
    const dia = await comoAdminA((tx) =>
      tx.ajustePlataforma.findUnique({ where: { clave: 'dia_cobro' } }),
    );
    expect(dia).not.toBeNull();
  });

  it('el superadmin los lee todos', async () => {
    expect(await comoSuperadmin(null, clavesVistas)).toEqual([
      'avisos_vencimiento',
      'correo_alertas',
      'datos_transferencia',
    ]);
  });

  it('el contexto corexa sin gimnasio lee los ajustes y no los escribe', async () => {
    expect(await comoCorexa(null, clavesVistas)).toEqual([
      'avisos_vencimiento',
      'correo_alertas',
      'datos_transferencia',
    ]);
    const cambiados = await comoCorexa(
      null,
      async (tx) => (await tx.ajustePlataforma.updateMany({ data: { valor: 'no' } })).count,
    );
    expect(cambiados).toBe(0);
    await expect(
      comoCorexa(null, (tx) =>
        tx.ajustePlataforma.create({ data: { clave: 'datos_proveedor', valor: 'x' } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });
});
