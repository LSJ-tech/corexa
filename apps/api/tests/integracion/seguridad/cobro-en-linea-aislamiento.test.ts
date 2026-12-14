import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  buscarCuentaPorCodigoAviso,
  buscarEnlacePorCodigo,
} from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
} from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const app = conectarComoApp();

afterAll(async () => {
  await migrador.cerrar();
  await app.cerrar();
});

const como = <T>(
  gimnasioId: string,
  usuarioId: string,
  tarea: Parameters<typeof enContexto<T>>[2],
) => enContexto(app.prisma, { gimnasioId, usuarioId }, tarea);

/** Gimnasio con una cuenta conectada, un enlace y un cobro creado. */
async function escenario() {
  const completo = await crearGimnasioCompleto(migrador.prisma);
  const { gimnasio, socio, membresia, plan } = completo;
  const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, { conectada: true });
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  const cobro = await migrador.prisma.cobroEnLinea.create({
    data: {
      gimnasioId: gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      planId: plan.id,
      monto: plan.precio,
      periodos: 1,
      vencimientoBase: membresia.vencimiento,
      expiraEn: new Date(Date.now() + 3_600_000),
    },
  });
  return { ...completo, cuenta, enlace, cobro };
}

describe('aislamiento del cobro en línea', () => {
  it('el gimnasio A no lista, ve ni modifica cuentas, enlaces ni cobros de B', async () => {
    const a = await escenario();
    const b = await escenario();

    const visto = await como(a.gimnasio.id, a.admin.id, async (tx) => ({
      cuentas: await tx.cuentaCobro.findMany(),
      enlaces: await tx.enlacePago.findMany(),
      cobros: await tx.cobroEnLinea.findMany(),
    }));
    expect(visto.cuentas.map((x) => x.id)).toEqual([a.cuenta.id]);
    expect(visto.enlaces.map((x) => x.id)).toEqual([a.enlace.id]);
    expect(visto.cobros.map((x) => x.id)).toEqual([a.cobro.id]);
    expect(JSON.stringify(visto)).not.toContain(b.gimnasio.id);

    // Modificar lo de B no cambia nada: la fila no es visible para A.
    const editados = await como(a.gimnasio.id, a.admin.id, async (tx) => ({
      cuentas: await tx.cuentaCobro.updateMany({
        where: { id: b.cuenta.id },
        data: { encendido: false },
      }),
      enlaces: await tx.enlacePago.updateMany({
        where: { id: b.enlace.id },
        data: { revocadoEn: new Date() },
      }),
      cobros: await tx.cobroEnLinea.updateMany({
        where: { id: b.cobro.id },
        data: { estado: 'rechazado' },
      }),
    }));
    expect(editados.cuentas.count).toBe(0);
    expect(editados.enlaces.count).toBe(0);
    expect(editados.cobros.count).toBe(0);
    const enBase = await migrador.prisma.cobroEnLinea.findUniqueOrThrow({
      where: { id: b.cobro.id },
    });
    expect(enBase.estado).toBe('creado');

    // Tampoco puede crear filas a nombre de B.
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.cuentaCobro.create({ data: { gimnasioId: b.gimnasio.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.enlacePago.create({ data: { gimnasioId: b.gimnasio.id, socioId: b.socio.id } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('un cobro no puede apuntar a la membresía, el enlace ni el plan de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    const propios = {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
      planId: a.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: fechaADate(hoyEnChile()),
      expiraEn: new Date(Date.now() + 3_600_000),
    };
    const crear = (cambio: Partial<typeof propios>) =>
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.cobroEnLinea.create({ data: { ...propios, ...cambio } }),
      );
    await expect(crear({ membresiaId: b.membresia.id })).rejects.toThrow();
    await expect(crear({ enlaceId: b.enlace.id })).rejects.toThrow();
    await expect(crear({ planId: b.plan.id })).rejects.toThrow();
    await expect(crear({})).resolves.toMatchObject({ estado: 'creado' });
  });

  it('sin contexto no se ve nada', async () => {
    await escenario();
    await expect(app.prisma.cuentaCobro.findMany()).resolves.toEqual([]);
    await expect(app.prisma.enlacePago.findMany()).resolves.toEqual([]);
    await expect(app.prisma.cobroEnLinea.findMany()).resolves.toEqual([]);
  });

  it('la aplicación no puede borrar filas de las tres tablas', async () => {
    const a = await escenario();
    const en = (tarea: Parameters<typeof como>[2]) => como(a.gimnasio.id, a.admin.id, tarea);
    await expect(en((tx) => tx.cuentaCobro.delete({ where: { id: a.cuenta.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
    await expect(en((tx) => tx.enlacePago.delete({ where: { id: a.enlace.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
    await expect(en((tx) => tx.cobroEnLinea.delete({ where: { id: a.cobro.id } }))).rejects.toThrow(
      SIN_PERMISO,
    );
  });

  it('la aplicación solo actualiza las columnas que cambian con el cobro', async () => {
    const a = await escenario();
    const en = (tarea: Parameters<typeof como>[2]) => como(a.gimnasio.id, a.admin.id, tarea);
    await expect(
      en((tx) => tx.cobroEnLinea.update({ where: { id: a.cobro.id }, data: { monto: 1 } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) => tx.cuentaCobro.update({ where: { id: a.cuenta.id }, data: { codigoAviso: 'x' } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) => tx.enlacePago.update({ where: { id: a.enlace.id }, data: { codigo: 'x' } })),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.cobroEnLinea.update({
          where: { id: a.cobro.id },
          data: { estado: 'por_revisar', motivo: 'ya cambió el vencimiento' },
        }),
      ),
    ).resolves.toMatchObject({ estado: 'por_revisar' });
  });

  it('la base rechaza un estado desconocido, un monto en cero y una cuenta encendida sin tokens', async () => {
    const a = await escenario();
    const datos = {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
      planId: a.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: a.membresia.vencimiento,
      expiraEn: new Date(),
    };
    await expect(
      migrador.prisma.cobroEnLinea.create({ data: { ...datos, estado: 'inventado' } }),
    ).rejects.toThrow();
    await expect(
      migrador.prisma.cobroEnLinea.create({ data: { ...datos, monto: 0 } }),
    ).rejects.toThrow();
    await expect(
      migrador.prisma.cobroEnLinea.create({ data: { ...datos, periodos: 0 } }),
    ).rejects.toThrow();

    const sinTokens = await crearGimnasio(migrador.prisma);
    await expect(
      migrador.prisma.cuentaCobro.create({ data: { gimnasioId: sinTokens.id, encendido: true } }),
    ).rejects.toThrow();
    await expect(
      crearCuentaCobro(migrador.prisma, sinTokens.id, { encendido: true }),
    ).resolves.toMatchObject({ encendido: true });
  });

  it('un proveedor_pago_id no se repite dentro del gimnasio, pero sí entre gimnasios', async () => {
    const a = await escenario();
    const b = await escenario();
    const marcar = (id: string, proveedorPagoId: string) =>
      migrador.prisma.cobroEnLinea.update({ where: { id }, data: { proveedorPagoId } });
    await marcar(a.cobro.id, '1234567890');
    await expect(marcar(b.cobro.id, '1234567890')).resolves.toMatchObject({
      proveedorPagoId: '1234567890',
    });
    const otro = await migrador.prisma.cobroEnLinea.create({
      data: {
        gimnasioId: a.gimnasio.id,
        membresiaId: a.membresia.id,
        enlaceId: a.enlace.id,
        planId: a.plan.id,
        monto: 25_000,
        periodos: 1,
        vencimientoBase: a.membresia.vencimiento,
        expiraEn: new Date(),
      },
    });
    await expect(marcar(otro.id, '1234567890')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('cada socio tiene a lo sumo un enlace activo', async () => {
    const a = await escenario();
    await expect(crearEnlacePago(migrador.prisma, a.gimnasio.id, a.socio.id)).rejects.toMatchObject(
      {
        code: 'P2002',
      },
    );
    await migrador.prisma.enlacePago.update({
      where: { id: a.enlace.id },
      data: { revocadoEn: new Date() },
    });
    await expect(crearEnlacePago(migrador.prisma, a.gimnasio.id, a.socio.id)).resolves.toBeTruthy();
  });

  it('los códigos tienen el formato del enlace y no se repiten', async () => {
    const a = await escenario();
    const b = await escenario();
    expect(a.enlace.codigo).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a.cuenta.codigoAviso).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(b.enlace.codigo).not.toBe(a.enlace.codigo);
    expect(b.cuenta.codigoAviso).not.toBe(a.cuenta.codigoAviso);
  });
});

describe('búsqueda por código sin contexto', () => {
  it('buscarEnlacePorCodigo no devuelve un enlace revocado ni de un gimnasio inactivo', async () => {
    const a = await escenario();
    expect(await buscarEnlacePorCodigo(app.prisma, a.enlace.codigo)).toEqual({
      enlaceId: a.enlace.id,
      gimnasioId: a.gimnasio.id,
      socioId: a.socio.id,
      gimnasio: a.gimnasio.nombre,
    });
    expect(await buscarEnlacePorCodigo(app.prisma, 'A'.repeat(22))).toBeNull();

    const b = await escenario();
    await migrador.prisma.enlacePago.update({
      where: { id: b.enlace.id },
      data: { revocadoEn: new Date() },
    });
    expect(await buscarEnlacePorCodigo(app.prisma, b.enlace.codigo)).toBeNull();

    await migrador.prisma.gimnasio.update({
      where: { id: a.gimnasio.id },
      data: { activo: false },
    });
    expect(await buscarEnlacePorCodigo(app.prisma, a.enlace.codigo)).toBeNull();
  });

  it('buscarCuentaPorCodigoAviso sirve aunque esté apagada, pero no sin vendedor ni con el gimnasio inactivo', async () => {
    const a = await escenario();
    expect(await buscarCuentaPorCodigoAviso(app.prisma, a.cuenta.codigoAviso)).toEqual({
      gimnasioId: a.gimnasio.id,
    });

    // Apagada por el gimnasio: Mercado Pago todavía puede avisar de pagos ya hechos.
    await migrador.prisma.cuentaCobro.update({
      where: { id: a.cuenta.id },
      data: { encendido: false },
    });
    expect(await buscarCuentaPorCodigoAviso(app.prisma, a.cuenta.codigoAviso)).toEqual({
      gimnasioId: a.gimnasio.id,
    });

    const b = await escenario();
    await migrador.prisma.cuentaCobro.update({
      where: { id: b.cuenta.id },
      data: {
        encendido: false,
        vendedorId: null,
        accessTokenCifrado: null,
        refreshTokenCifrado: null,
        tokenExpiraEn: null,
      },
    });
    expect(await buscarCuentaPorCodigoAviso(app.prisma, b.cuenta.codigoAviso)).toBeNull();

    await migrador.prisma.gimnasio.update({
      where: { id: a.gimnasio.id },
      data: { activo: false },
    });
    expect(await buscarCuentaPorCodigoAviso(app.prisma, a.cuenta.codigoAviso)).toBeNull();
  });
});

describe('eliminar un gimnasio vacío', () => {
  it('un gimnasio sin socios, con cuenta de cobro, se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await crearCuentaCobro(migrador.prisma, gimnasio.id, { conectadaPorId: admin.id });
    const [fila] = await enContexto(
      app.prisma,
      { gimnasioId: gimnasio.id, usuarioId: admin.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
  });
});
