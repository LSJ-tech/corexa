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
 * Cambios de vencimiento sin pago (diseño 2026-12-30): aislamiento entre gimnasios, un registro
 * que solo se agrega y las restricciones de la tabla. Directo contra la base con el rol de la
 * aplicación, sin filtrar por gimnasio.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let ajusteB: { id: string };

const dia = (valor: string) => new Date(`${valor}T00:00:00Z`);

const nuevo = (g: GimnasioCompleto, extra: object = {}) => ({
  gimnasioId: g.gimnasio.id,
  membresiaId: g.membresia.id,
  tipo: 'meses_no_cobrados',
  vencimientoAnterior: dia('2026-11-30'),
  vencimientoNuevo: dia('2026-12-30'),
  desde: dia('2026-11-30'),
  hasta: dia('2026-12-30'),
  ingresos: 0,
  motivo: 'Avisó que no vendría',
  registradoPorId: g.admin.id,
  ...extra,
});

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  ajusteB = await migrador.prisma.ajusteVencimiento.create({ data: nuevo(b) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const comoA = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), operacion);

describe('aislamiento de ajustes_vencimiento', () => {
  it('sin contexto no se ve nada', async () => {
    await expect(app.prisma.ajusteVencimiento.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio anota y lee los suyos, con quien lo pidió', async () => {
    const vistos = await comoA(async (tx) => {
      const creado = await tx.ajusteVencimiento.create({
        data: nuevo(a, { solicitadoPorId: a.admin.id }),
      });
      return { creado, ids: (await tx.ajusteVencimiento.findMany()).map((x) => x.id) };
    });
    expect(vistos.ids).toContain(vistos.creado.id);
    expect(vistos.ids).not.toContain(ajusteB.id);
  });

  it('no lee ni crea en otro gimnasio', async () => {
    await expect(
      comoA((tx) => tx.ajusteVencimiento.findMany({ where: { gimnasioId: b.gimnasio.id } })),
    ).resolves.toEqual([]);
    await expect(comoA((tx) => tx.ajusteVencimiento.create({ data: nuevo(b) }))).rejects.toThrow(
      VIOLA_RLS,
    );
  });

  it('no anota sobre una membresía de otro gimnasio', async () => {
    await expect(
      comoA((tx) =>
        tx.ajusteVencimiento.create({ data: nuevo(a, { membresiaId: b.membresia.id }) }),
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it.each(['registradoPorId', 'solicitadoPorId'])(
    'no anota a un usuario de otro gimnasio en %s',
    async (campo) => {
      await expect(
        comoA((tx) => tx.ajusteVencimiento.create({ data: nuevo(a, { [campo]: b.admin.id }) })),
      ).rejects.toThrow(VIOLA_RLS);
    },
  );

  it('la aplicación no actualiza ni borra', async () => {
    await expect(
      comoA((tx) => tx.ajusteVencimiento.updateMany({ data: { motivo: 'Otro' } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(comoA((tx) => tx.ajusteVencimiento.deleteMany())).rejects.toThrow(SIN_PERMISO);
  });
});

describe('restricciones de la tabla', () => {
  it.each(['meses_no_cobrados', 'reactivacion', 'correccion'])(
    'acepta el tipo %s',
    async (tipo) => {
      await expect(
        migrador.prisma.ajusteVencimiento.create({ data: nuevo(a, { tipo }) }),
      ).resolves.toMatchObject({ tipo });
    },
  );

  it('acepta un cambio sin tramo', async () => {
    await expect(
      migrador.prisma.ajusteVencimiento.create({
        data: nuevo(a, { tipo: 'correccion', desde: null, hasta: null }),
      }),
    ).resolves.toMatchObject({ desde: null, hasta: null });
  });

  it.each([
    ['un tipo desconocido', { tipo: 'perdon' }, 'tipo'],
    ['el mismo vencimiento', { vencimientoNuevo: dia('2026-11-30') }, 'vencimiento'],
    ['desde sin hasta', { hasta: null }, 'tramo'],
    ['hasta sin desde', { desde: null }, 'tramo'],
    ['ingresos negativos', { ingresos: -1 }, 'ingresos'],
  ])('rechaza %s', async (_caso, extra, restriccion) => {
    await expect(
      migrador.prisma.ajusteVencimiento.create({ data: nuevo(a, extra) }),
    ).rejects.toThrow(`ajustes_vencimiento_${restriccion}_check`);
  });

  it('no se borra la membresía que tiene ajustes', async () => {
    await expect(
      migrador.prisma.membresia.delete({ where: { id: b.membresia.id } }),
    ).rejects.toThrow(/foreign key|restrict/i);
  });

  it('quien anotó un ajuste cuenta como con actividad y no se elimina', async () => {
    const staff = await crearUsuario(migrador.prisma, {
      gimnasioId: a.gimnasio.id,
      rol: 'staff',
    });
    await migrador.prisma.ajusteVencimiento.create({
      data: nuevo(a, { solicitadoPorId: staff.id }),
    });
    const superadmin = await crearUsuario(migrador.prisma, {
      gimnasioId: null,
      rol: 'superadmin',
    });
    const filas = await enContexto(
      app.prisma,
      { usuarioId: superadmin.id, gimnasioId: a.gimnasio.id, superadmin: true },
      (tx) =>
        tx.$queryRaw<
          { r: string }[]
        >`SELECT eliminar_usuario_sin_actividad(${staff.id}::uuid) AS r`,
    );
    expect(filas[0]?.r).toBe('con_actividad');
  });
});

describe('solicitudes para cambiar un vencimiento', () => {
  const solicitud = (tipo: string, extra: object = {}) => ({
    gimnasioId: a.gimnasio.id,
    tipo,
    entidadId: crypto.randomUUID(),
    socioId: a.socio.id,
    motivo: 'Avisó que no vendría',
    solicitanteId: a.admin.id,
    expiraEn: new Date(Date.now() + 600_000),
    datos: { vencimientoEsperado: '2026-11-30' },
    ...extra,
  });

  it.each(['congelar_con_deuda', 'cambiar_vencimiento'])(
    '%s se acepta con datos y no sin ellos',
    async (tipo) => {
      await expect(
        comoA((tx) => tx.solicitudAprobacion.create({ data: solicitud(tipo) })),
      ).resolves.toMatchObject({ tipo });
      await expect(
        migrador.prisma.solicitudAprobacion.create({
          data: solicitud(tipo, { datos: undefined }),
        }),
      ).rejects.toThrow(/solicitudes_aprobacion_datos_check/);
    },
  );
});
