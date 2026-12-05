import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import { crearGimnasioCompleto, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/**
 * Suscripciones de avisos al celular (diseño 2026-12-05, etapa 2): aislamiento entre gimnasios,
 * permisos por columna y que un aparato nunca quede ligado a un usuario de otro gimnasio.
 * Directo contra la base con el rol de la aplicación, sin filtrar por gimnasio.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let suscripcionB: { id: string };
let contador = 0;

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  suscripcionB = await migrador.prisma.suscripcionPush.create({ data: nueva(b, b.admin.id) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

function nueva(g: GimnasioCompleto, usuarioId: string, extra: object = {}) {
  contador += 1;
  return {
    gimnasioId: g.gimnasio.id,
    usuarioId,
    endpoint: `https://fcm.googleapis.com/fcm/send/prueba-${String(contador)}-${g.gimnasio.id}`,
    p256dh: 'B'.repeat(87),
    auth: 'a'.repeat(22),
    ...extra,
  };
}

const comoA = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), operacion);

describe('aislamiento de las suscripciones de avisos', () => {
  it('un gimnasio no ve las del otro', async () => {
    const propia = await migrador.prisma.suscripcionPush.create({ data: nueva(a, a.admin.id) });
    const vistas = await comoA((tx) => tx.suscripcionPush.findMany());
    expect(vistas.map((s) => s.id)).toContain(propia.id);
    expect(vistas.map((s) => s.id)).not.toContain(suscripcionB.id);
  });

  it('sin contexto no se ve nada', async () => {
    expect(await app.prisma.suscripcionPush.findMany()).toHaveLength(0);
  });

  it('puede crear una propia, pero no una de otro gimnasio', async () => {
    const creada = await comoA((tx) => tx.suscripcionPush.create({ data: nueva(a, a.admin.id) }));
    expect(creada.activa).toBe(true);
    await expect(
      comoA((tx) => tx.suscripcionPush.create({ data: nueva(b, a.admin.id) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no puede ligar un aparato propio a un usuario de otro gimnasio', async () => {
    await expect(
      comoA((tx) => tx.suscripcionPush.create({ data: nueva(a, b.admin.id) })),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no puede reasignar un aparato a un usuario de otro gimnasio', async () => {
    const propia = await migrador.prisma.suscripcionPush.create({ data: nueva(a, a.admin.id) });
    await expect(
      comoA((tx) =>
        tx.suscripcionPush.update({ where: { id: propia.id }, data: { usuarioId: b.admin.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('no puede modificar los aparatos de otro gimnasio', async () => {
    const cambiadas = await comoA((tx) =>
      tx.suscripcionPush.updateMany({ where: { id: suscripcionB.id }, data: { activa: false } }),
    );
    expect(cambiadas.count).toBe(0);
    const fila = await migrador.prisma.suscripcionPush.findUniqueOrThrow({
      where: { id: suscripcionB.id },
    });
    expect(fila.activa).toBe(true);
  });
});

describe('qué se puede cambiar', () => {
  it('se pueden cambiar el usuario, las claves y el estado, pero no el gimnasio ni el endpoint', async () => {
    const fila = await migrador.prisma.suscripcionPush.create({ data: nueva(a, a.admin.id) });
    const cambiada = await comoA((tx) =>
      tx.suscripcionPush.update({
        where: { id: fila.id },
        data: { activa: false, aparato: 'iPhone', p256dh: 'C'.repeat(87), auth: 'b'.repeat(22) },
      }),
    );
    expect(cambiada.activa).toBe(false);
    for (const data of [
      { gimnasioId: b.gimnasio.id },
      { endpoint: 'https://fcm.googleapis.com/x' },
    ]) {
      await expect(
        comoA((tx) => tx.suscripcionPush.update({ where: { id: fila.id }, data })),
      ).rejects.toThrow(SIN_PERMISO);
    }
  });

  it('nada se borra', async () => {
    const fila = await migrador.prisma.suscripcionPush.create({ data: nueva(a, a.admin.id) });
    await expect(
      comoA((tx) => tx.suscripcionPush.delete({ where: { id: fila.id } })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('un mismo aparato no se repite en el mismo gimnasio, pero sí puede estar en dos gimnasios', async () => {
    const datos = nueva(a, a.admin.id);
    await migrador.prisma.suscripcionPush.create({ data: datos });
    await expect(migrador.prisma.suscripcionPush.create({ data: datos })).rejects.toThrow(
      /Unique constraint|suscripciones_push_gimnasio_id_endpoint_key/,
    );
    const enOtro = await migrador.prisma.suscripcionPush.create({
      data: { ...datos, gimnasioId: b.gimnasio.id, usuarioId: b.admin.id },
    });
    expect(enOtro.gimnasioId).toBe(b.gimnasio.id);
  });
});
