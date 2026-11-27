import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasioCompleto,
  crearMembresia,
  crearSocio,
  crearUsuario,
  rutFicticio,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Aislamiento entre gimnasios (CLAUDE.md, sección 6). El gimnasio A no puede listar,
 * ver, crear, modificar ni desactivar registros del gimnasio B. Estos tests trabajan
 * directo contra la base con el rol de la aplicación, sin filtrar por gimnasio en las
 * consultas: demuestran que RLS protege aunque la aplicación olvide el filtro.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let ctxA: ContextoBD;

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  ctxA = contextoDe(a.admin.id, a.gimnasio.id);
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

function comoA<T>(operacion: Parameters<typeof enContexto<T>>[2]): Promise<T> {
  return enContexto(app.prisma, ctxA, operacion);
}

describe('socios', () => {
  it('A lista solo sus socios, aunque la consulta no filtre por gimnasio', async () => {
    const socios = await comoA((tx) => tx.socio.findMany());
    expect(socios.map((s) => s.id)).toContain(a.socio.id);
    expect(socios.every((s) => s.gimnasioId === a.gimnasio.id)).toBe(true);
  });

  it('A no ve un socio de B ni buscándolo por id', async () => {
    await expect(
      comoA((tx) => tx.socio.findUnique({ where: { id: b.socio.id } })),
    ).resolves.toBeNull();
  });

  it('una consulta SQL cruda sin WHERE tampoco ve datos de B', async () => {
    const filas = await comoA(
      (tx) => tx.$queryRaw<{ gimnasio_id: string }[]>`SELECT gimnasio_id::text FROM socios`,
    );
    expect(filas.length).toBeGreaterThan(0);
    expect(new Set(filas.map((f) => f.gimnasio_id))).toEqual(new Set([a.gimnasio.id]));
  });

  it('A no puede crear un socio en B', async () => {
    await expect(
      comoA((tx) =>
        tx.socio.create({
          data: {
            gimnasioId: b.gimnasio.id,
            rut: rutFicticio(),
            nombre: 'Intruso',
            apellido: 'De Prueba',
            telefono: '+56912345678',
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('A no puede modificar ni desactivar un socio de B', async () => {
    const editados = await comoA((tx) =>
      tx.socio.updateMany({
        where: { id: b.socio.id },
        data: { nombre: 'Cambiado', activo: false },
      }),
    );
    expect(editados.count).toBe(0);

    const enB = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: b.socio.id } });
    expect(enB).toMatchObject({ nombre: b.socio.nombre, activo: true });
  });

  it('A no puede mover su propio socio a B', async () => {
    await expect(
      comoA((tx) =>
        tx.socio.update({ where: { id: a.socio.id }, data: { gimnasioId: b.gimnasio.id } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('nadie puede borrar socios: la baja es lógica', async () => {
    await expect(comoA((tx) => tx.socio.deleteMany({ where: { id: a.socio.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
  });
});

describe('planes', () => {
  it('A lista solo sus planes y no ve el de B', async () => {
    const planes = await comoA((tx) => tx.plan.findMany());
    expect(planes.map((p) => p.id)).toContain(a.plan.id);
    expect(planes.some((p) => p.gimnasioId !== a.gimnasio.id)).toBe(false);
    await expect(
      comoA((tx) => tx.plan.findUnique({ where: { id: b.plan.id } })),
    ).resolves.toBeNull();
  });

  it('A no puede crear, modificar ni desactivar planes de B', async () => {
    await expect(
      comoA((tx) =>
        tx.plan.create({
          data: {
            gimnasioId: b.gimnasio.id,
            nombre: 'Plan intruso',
            precio: 1000,
            duracionDias: 30,
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);

    const editados = await comoA((tx) =>
      tx.plan.updateMany({ where: { id: b.plan.id }, data: { precio: 1, activo: false } }),
    );
    expect(editados.count).toBe(0);
    const enB = await migrador.prisma.plan.findUniqueOrThrow({ where: { id: b.plan.id } });
    expect(enB).toMatchObject({ precio: b.plan.precio, activo: true });
  });
});

describe('membresías', () => {
  it('A lista solo sus membresías y no ve la de B', async () => {
    const membresias = await comoA((tx) => tx.membresia.findMany());
    expect(membresias.map((m) => m.id)).toContain(a.membresia.id);
    expect(membresias.some((m) => m.gimnasioId !== a.gimnasio.id)).toBe(false);
    await expect(
      comoA((tx) => tx.membresia.findUnique({ where: { id: b.membresia.id } })),
    ).resolves.toBeNull();
  });

  it('A no puede crear una membresía en B', async () => {
    const socioB = await crearSocio(migrador.prisma, b.gimnasio.id);
    await expect(
      comoA((tx) =>
        tx.membresia.create({
          data: {
            gimnasioId: b.gimnasio.id,
            socioId: socioB.id,
            planId: b.plan.id,
            creadoPorId: a.admin.id,
            inicio: a.membresia.inicio,
            vencimiento: a.membresia.vencimiento,
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('A no puede modificar ni terminar una membresía de B', async () => {
    const editadas = await comoA((tx) =>
      tx.membresia.updateMany({ where: { id: b.membresia.id }, data: { estado: 'terminada' } }),
    );
    expect(editadas.count).toBe(0);
    const enB = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: b.membresia.id },
    });
    expect(enB.estado).toBe('activa');
  });
});

describe('referencias entre gimnasios (restricciones de la base)', () => {
  // Con el rol migrador (sin RLS): demuestra que la restricción existe por sí sola.
  it('una membresía no puede usar un plan de otro gimnasio', async () => {
    const socio = await crearSocio(migrador.prisma, a.gimnasio.id);
    await expect(
      crearMembresia(migrador.prisma, {
        gimnasioId: a.gimnasio.id,
        socioId: socio.id,
        planId: b.plan.id,
        creadoPorId: a.admin.id,
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('una membresía no puede ser de un socio de otro gimnasio', async () => {
    const socioB = await crearSocio(migrador.prisma, b.gimnasio.id);
    await expect(
      crearMembresia(migrador.prisma, {
        gimnasioId: a.gimnasio.id,
        socioId: socioB.id,
        planId: a.plan.id,
        creadoPorId: a.admin.id,
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('un socio tiene como máximo una membresía no terminada', async () => {
    const datos = {
      gimnasioId: a.gimnasio.id,
      socioId: a.socio.id,
      planId: a.plan.id,
      creadoPorId: a.admin.id,
    };
    await expect(crearMembresia(migrador.prisma, datos)).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      crearMembresia(migrador.prisma, { ...datos, estado: 'congelada' }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      crearMembresia(migrador.prisma, { ...datos, estado: 'terminada' }),
    ).resolves.toMatchObject({ estado: 'terminada' });
  });

  it('el RUT es único dentro de un gimnasio, pero puede repetirse entre gimnasios', async () => {
    const rut = rutFicticio();
    const datos = { rut, nombre: 'Socia', apellido: 'Repetida', telefono: '+56912345678' };
    await migrador.prisma.socio.create({ data: { ...datos, gimnasioId: a.gimnasio.id } });
    await expect(
      migrador.prisma.socio.create({ data: { ...datos, gimnasioId: a.gimnasio.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      migrador.prisma.socio.create({ data: { ...datos, gimnasioId: b.gimnasio.id } }),
    ).resolves.toMatchObject({ rut });
  });
});

describe('sin contexto', () => {
  it('una consulta fuera de enContexto no ve datos de ningún gimnasio', async () => {
    await expect(app.prisma.socio.findMany()).resolves.toEqual([]);
    await expect(app.prisma.plan.findMany()).resolves.toEqual([]);
    await expect(app.prisma.membresia.findMany()).resolves.toEqual([]);
    await expect(app.prisma.gimnasio.findMany()).resolves.toEqual([]);
  });

  it('el superadmin (sin gimnasio) no ve datos de gimnasios sin un contexto explícito', async () => {
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const ctx = contextoDe(superadmin.id, null);
    await expect(enContexto(app.prisma, ctx, (tx) => tx.socio.findMany())).resolves.toEqual([]);
    await expect(enContexto(app.prisma, ctx, (tx) => tx.gimnasio.findMany())).resolves.toEqual([]);
  });
});

describe('gimnasios y usuarios', () => {
  it('A ve solo su gimnasio y no puede modificarlo (solo el superadmin, con contexto explícito)', async () => {
    const gimnasios = await comoA((tx) => tx.gimnasio.findMany());
    expect(gimnasios.map((g) => g.id)).toEqual([a.gimnasio.id]);
    const editados = await comoA((tx) =>
      tx.gimnasio.updateMany({ where: { id: a.gimnasio.id }, data: { activo: false } }),
    );
    expect(editados.count).toBe(0);
    const enBase = await migrador.prisma.gimnasio.findUniqueOrThrow({
      where: { id: a.gimnasio.id },
    });
    expect(enBase.activo).toBe(true);
    await expect(comoA((tx) => tx.gimnasio.updateMany({ data: { diasAviso: 1 } }))).rejects.toThrow(
      SIN_PERMISO,
    );
  });

  it('A ve solo usuarios de su gimnasio', async () => {
    const usuarios = await comoA((tx) => tx.usuario.findMany());
    expect(usuarios.map((u) => u.id)).toContain(a.admin.id);
    expect(usuarios.some((u) => u.gimnasioId !== a.gimnasio.id)).toBe(false);
  });

  it('un usuario no puede cambiar su propio gimnasio ni su rol', async () => {
    await expect(
      comoA((tx) =>
        tx.usuario.update({ where: { id: a.admin.id }, data: { gimnasioId: b.gimnasio.id } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      comoA((tx) => tx.usuario.update({ where: { id: a.admin.id }, data: { rol: 'superadmin' } })),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('el superadmin ve su propia fila y la de nadie más', async () => {
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const usuarios = await enContexto(app.prisma, contextoDe(superadmin.id, null), (tx) =>
      tx.usuario.findMany(),
    );
    expect(usuarios.map((u) => u.id)).toEqual([superadmin.id]);
  });
});

describe('sesiones, recuperación y auditoría', () => {
  it('un usuario no puede crear ni ver sesiones de otro usuario', async () => {
    await migrador.prisma.sesion.create({
      data: {
        usuarioId: b.admin.id,
        familiaId: b.admin.id,
        refreshTokenHash: 'b'.repeat(64),
        expiraEn: new Date(Date.now() + 60_000),
      },
    });
    await expect(comoA((tx) => tx.sesion.findMany())).resolves.toEqual([]);
    await expect(
      comoA((tx) =>
        tx.sesion.create({
          data: {
            usuarioId: b.admin.id,
            familiaId: a.admin.id,
            refreshTokenHash: 'c'.repeat(64),
            expiraEn: new Date(Date.now() + 60_000),
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('los tokens de recuperación no son accesibles para la aplicación', async () => {
    await expect(comoA((tx) => tx.tokenRecuperacion.findMany())).rejects.toThrow(SIN_PERMISO);
  });

  it('A no puede registrar auditoría a nombre de B ni leer la de B', async () => {
    await migrador.prisma.auditoria.create({
      data: { gimnasioId: b.gimnasio.id, accion: 'prueba.b', entidad: 'socio' },
    });
    await expect(
      comoA((tx) =>
        tx.auditoria.createMany({
          data: [{ gimnasioId: b.gimnasio.id, accion: 'prueba.intruso', entidad: 'socio' }],
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    const visibles = await comoA((tx) => tx.auditoria.findMany());
    expect(visibles.some((r) => r.gimnasioId !== a.gimnasio.id)).toBe(false);
  });

  it('la auditoría no se puede modificar ni borrar', async () => {
    await comoA((tx) =>
      tx.auditoria.createMany({
        data: [{ gimnasioId: a.gimnasio.id, accion: 'prueba.a', entidad: 'socio' }],
      }),
    );
    await expect(
      comoA((tx) => tx.auditoria.updateMany({ data: { accion: 'alterada' } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(comoA((tx) => tx.auditoria.deleteMany())).rejects.toThrow(SIN_PERMISO);
  });
});
