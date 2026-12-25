import { ACCIONES_AUDITORIA, fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ContextoBD } from '../../../src/lib/db/index.js';
import { buscarCarnetPorCodigo } from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Mi carnet: el código del enlace de cada socio, el interruptor por gimnasio y la búsqueda sin
 * sesión. Se prueba con el rol de la aplicación y sin filtrar por gimnasio, para demostrar que
 * protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

const FORMA_DEL_CODIGO = /^[A-Za-z0-9_-]{22}$/;
/** Con la forma correcta y sin dueño. */
const CODIGO_SIN_DUENO = 'AAAAAAAAAAAAAAAAAAAAAA';

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(contexto: ContextoBD, operacion: Operacion<T>) =>
  enContexto(app.prisma, contexto, operacion);
const comoAdmin = <T>(g: GimnasioCompleto, operacion: Operacion<T>) =>
  como(contextoDe(g.admin.id, g.gimnasio.id), operacion);
const comoSuperadmin = <T>(gimnasioId: string, operacion: Operacion<T>) =>
  como({ usuarioId: superadminId, gimnasioId, superadmin: true }, operacion);

const socioGuardado = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const encendidoDe = async (gimnasioId: string) =>
  (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: gimnasioId } })).carnetSocio;

/** Un gimnasio con la función encendida. */
async function conCarnet(): Promise<GimnasioCompleto> {
  const g = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.gimnasio.update({
    where: { id: g.gimnasio.id },
    data: { carnetSocio: true },
  });
  return g;
}

const eliminar = (g: GimnasioCompleto) =>
  comoAdmin(g, (tx) => tx.$queryRaw`SELECT eliminar_datos_socio(${g.socio.id}::uuid)`);

/** Con un pago el socio tiene historial: eliminar lo anonimiza en vez de borrarlo. */
const conPago = (g: GimnasioCompleto) =>
  migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: g.admin.id,
      vencimientoAnterior: g.membresia.vencimiento,
      vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 30 * 86_400_000),
    },
  });

describe('socios.codigo_carnet', () => {
  it('cada socio nace con el suyo, distinto de los demás y del código del QR', async () => {
    const [deA, deB] = [await socioGuardado(a.socio.id), await socioGuardado(b.socio.id)];
    expect(deA.codigoCarnet).toMatch(FORMA_DEL_CODIGO);
    expect(deA.codigoCarnet).not.toBe(deB.codigoCarnet);
    expect(deA.codigoCarnet).not.toBe(deA.codigoAcceso);
    expect(deA.carnetEnviadoEn).toBeNull();
  });

  // Con un valor por defecto que no fuera volátil, las filas que ya existen recibirían al
  // agregar la columna un mismo código.
  it('el generador es volátil, así que cada fila existente recibió el suyo', async () => {
    const [fila] = await migrador.prisma.$queryRaw<{ volatilidad: string }[]>`
      SELECT provolatile::text AS "volatilidad" FROM pg_proc
      WHERE proname = 'generar_codigo_acceso'`;
    expect(fila?.volatilidad).toBe('v');
  });

  it('no se repite ni admite otra forma', async () => {
    const deB = await socioGuardado(b.socio.id);
    await expect(
      migrador.prisma.socio.update({
        where: { id: a.socio.id },
        data: { codigoCarnet: deB.codigoCarnet },
      }),
    ).rejects.toThrow(/Unique constraint/);
    await expect(
      migrador.prisma.socio.update({ where: { id: a.socio.id }, data: { codigoCarnet: 'corto' } }),
    ).rejects.toThrow('socios_codigo_carnet_check');
  });

  it('un gimnasio cambia el de sus socios y anota que lo envió', async () => {
    const antes = await socioGuardado(a.socio.id);
    const cambiados = await comoAdmin(
      a,
      (tx) => tx.$executeRaw`
        UPDATE socios SET codigo_carnet = generar_codigo_acceso(), carnet_enviado_en = now()
        WHERE id = ${a.socio.id}::uuid`,
    );
    expect(cambiados).toBe(1);
    const despues = await socioGuardado(a.socio.id);
    expect(despues.codigoCarnet).not.toBe(antes.codigoCarnet);
    expect(despues.carnetEnviadoEn).not.toBeNull();
  });

  it('un gimnasio no lee ni cambia el código de un socio de otro', async () => {
    const antes = await socioGuardado(b.socio.id);
    const visto = await comoAdmin(a, async (tx) => ({
      leidos: await tx.socio.findMany({
        where: { id: b.socio.id },
        select: { codigoCarnet: true },
      }),
      porPrisma: (
        await tx.socio.updateMany({
          where: { id: b.socio.id },
          data: { codigoCarnet: CODIGO_SIN_DUENO },
        })
      ).count,
      porSql: await tx.$executeRaw`
        UPDATE socios SET codigo_carnet = generar_codigo_acceso(), carnet_enviado_en = now()
        WHERE id = ${b.socio.id}::uuid`,
    }));
    expect(visto).toEqual({ leidos: [], porPrisma: 0, porSql: 0 });
    await expect(socioGuardado(b.socio.id)).resolves.toMatchObject({
      codigoCarnet: antes.codigoCarnet,
      carnetEnviadoEn: null,
    });
    await expect(app.prisma.socio.findMany()).resolves.toEqual([]);
  });
});

describe('carnet_por_codigo', () => {
  it('resuelve el código del enlace, sin sesión', async () => {
    const g = await conCarnet();
    const { codigoCarnet } = await socioGuardado(g.socio.id);
    await expect(buscarCarnetPorCodigo(app.prisma, codigoCarnet)).resolves.toEqual({
      gimnasioId: g.gimnasio.id,
      socioId: g.socio.id,
      gimnasio: g.gimnasio.nombre,
    });
  });

  // Con otro tipo de columna, comparar con el parámetro recorrería los socios de todos.
  it('busca por el índice único', async () => {
    const plan = await migrador.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
      return tx.$queryRaw<{ 'QUERY PLAN': string }[]>`
        EXPLAIN SELECT id FROM socios WHERE codigo_carnet = 'AAAAAAAAAAAAAAAAAAAAAA'::text`;
    });
    expect(plan.map((fila) => fila['QUERY PLAN']).join(' ')).toMatch(/Index Cond: .*codigo_carnet/);
  });

  // La página le dice "Pasa por recepción": el enlace sigue siendo suyo.
  it('también resuelve el de un socio inactivo', async () => {
    const g = await conCarnet();
    const socio = await migrador.prisma.socio.update({
      where: { id: g.socio.id },
      data: { activo: false },
    });
    await expect(buscarCarnetPorCodigo(app.prisma, socio.codigoCarnet)).resolves.toMatchObject({
      socioId: g.socio.id,
    });
  });

  it('no resuelve un código que no existe, el del QR ni uno que se cambió', async () => {
    const g = await conCarnet();
    const antes = await socioGuardado(g.socio.id);
    await expect(buscarCarnetPorCodigo(app.prisma, CODIGO_SIN_DUENO)).resolves.toBeNull();
    await expect(buscarCarnetPorCodigo(app.prisma, antes.codigoAcceso)).resolves.toBeNull();

    await migrador.prisma.$executeRaw`
      UPDATE socios SET codigo_carnet = generar_codigo_acceso() WHERE id = ${g.socio.id}::uuid`;

    await expect(buscarCarnetPorCodigo(app.prisma, antes.codigoCarnet)).resolves.toBeNull();
    const { codigoCarnet } = await socioGuardado(g.socio.id);
    await expect(buscarCarnetPorCodigo(app.prisma, codigoCarnet)).resolves.toMatchObject({
      socioId: g.socio.id,
    });
  });

  it.each([
    ['con la función apagada', { carnetSocio: false }],
    ['con el gimnasio inactivo', { activo: false }],
  ])('no resuelve %s', async (_caso, data) => {
    const g = await conCarnet();
    await migrador.prisma.gimnasio.update({ where: { id: g.gimnasio.id }, data });
    const { codigoCarnet } = await socioGuardado(g.socio.id);
    await expect(buscarCarnetPorCodigo(app.prisma, codigoCarnet)).resolves.toBeNull();
  });

  it.each(['anonimizado', 'borrado'])('no resuelve el de un socio %s', async (tipo) => {
    const g = await conCarnet();
    if (tipo === 'anonimizado') await conPago(g);
    const { codigoCarnet } = await socioGuardado(g.socio.id);
    await eliminar(g);
    await expect(buscarCarnetPorCodigo(app.prisma, codigoCarnet)).resolves.toBeNull();
  });

  it('solo la ejecutan la aplicación y el dueño, no cualquiera', async () => {
    const [fila] = await migrador.prisma.$queryRaw<{ publico: boolean; aplicacion: boolean }[]>`
      SELECT EXISTS (
               SELECT 1 FROM pg_proc p, aclexplode(p.proacl) x
               WHERE p.proname = 'carnet_por_codigo' AND x.grantee = 0
             ) AS "publico",
             has_function_privilege('corexa_aplicacion', 'carnet_por_codigo(text)', 'EXECUTE')
               AS "aplicacion"`;
    expect(fila).toEqual({ publico: false, aplicacion: true });
  });
});

describe('restaurar_socio y el enlace del carnet', () => {
  it.each([
    ['anonimizado', 'completa'],
    ['anonimizado', 'sin las columnas del carnet'],
    ['borrado', 'completa'],
    ['borrado', 'sin las columnas del carnet'],
  ])('un socio %s con la papelera %s recibe un enlace nuevo', async (tipo, papelera) => {
    const g = await conCarnet();
    if (tipo === 'anonimizado') await conPago(g);
    const antes = await migrador.prisma.socio.update({
      where: { id: g.socio.id },
      data: { carnetEnviadoEn: new Date() },
    });
    await eliminar(g);
    // Como la que quedó guardada de un socio eliminado antes de publicar Mi carnet.
    if (papelera !== 'completa') {
      await migrador.prisma.$executeRaw`
        UPDATE socios_papelera SET socio = socio - 'codigo_carnet' - 'carnet_enviado_en'
        WHERE socio_id = ${g.socio.id}::uuid`;
    }
    const [guardado] = await migrador.prisma.$queryRaw<{ tipo: string }[]>`
      SELECT tipo FROM socios_papelera WHERE socio_id = ${g.socio.id}::uuid`;
    expect(guardado?.tipo).toBe(tipo);

    const [fila] = await migrador.prisma.$queryRaw<{ r: string }[]>`
      SELECT restaurar_socio(id) AS r FROM socios_papelera WHERE socio_id = ${g.socio.id}::uuid`;

    expect(fila?.r).toBe('restaurado');
    const despues = await socioGuardado(g.socio.id);
    expect(despues.codigoCarnet).toMatch(FORMA_DEL_CODIGO);
    expect(despues.codigoCarnet).not.toBe(antes.codigoCarnet);
    expect(despues.carnetEnviadoEn).toBeNull();
    await expect(buscarCarnetPorCodigo(app.prisma, antes.codigoCarnet)).resolves.toBeNull();
    const huella = await migrador.prisma.auditoria.findFirst({
      where: { entidadId: g.socio.id, accion: ACCIONES_AUDITORIA.SOCIO_RESTAURAR },
    });
    expect(huella?.datos).toEqual({ socioId: g.socio.id });
  });
});

describe('el interruptor carnet_socio', () => {
  it('nace apagado', async () => {
    expect(await encendidoDe(a.gimnasio.id)).toBe(false);
  });

  it('el administrador no lo puede encender, ni por SQL en su contexto', async () => {
    const cambiados = await comoAdmin(a, async (tx) => ({
      porPrisma: (
        await tx.gimnasio.updateMany({ where: { id: a.gimnasio.id }, data: { carnetSocio: true } })
      ).count,
      porSql: await tx.$executeRaw`
        UPDATE gimnasios SET carnet_socio = true WHERE id = ${a.gimnasio.id}::uuid`,
    }));
    expect(cambiados).toEqual({ porPrisma: 0, porSql: 0 });
    expect(await encendidoDe(a.gimnasio.id)).toBe(false);
  });

  it('el superadmin lo enciende en el gimnasio de su contexto, y en ningún otro', async () => {
    const cambiados = await comoSuperadmin(a.gimnasio.id, async (tx) => ({
      propio: (
        await tx.gimnasio.updateMany({ where: { id: a.gimnasio.id }, data: { carnetSocio: true } })
      ).count,
      ajeno: (
        await tx.gimnasio.updateMany({ where: { id: b.gimnasio.id }, data: { carnetSocio: true } })
      ).count,
    }));
    expect(cambiados).toEqual({ propio: 1, ajeno: 0 });
    expect(await encendidoDe(a.gimnasio.id)).toBe(true);
    expect(await encendidoDe(b.gimnasio.id)).toBe(false);
  });
});
