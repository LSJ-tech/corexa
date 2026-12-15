import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearEnlacePago,
  crearGimnasioCompleto,
  crearSuscripcionCobro,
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

/** Gimnasio con un socio que tiene enlace de pago y una suscripción de cobro. */
async function escenario() {
  const completo = await crearGimnasioCompleto(migrador.prisma);
  const enlace = await crearEnlacePago(migrador.prisma, completo.gimnasio.id, completo.socio.id);
  const suscripcion = await crearSuscripcionCobro(migrador.prisma, {
    gimnasioId: completo.gimnasio.id,
    membresiaId: completo.membresia.id,
    enlaceId: enlace.id,
  });
  return { ...completo, enlace, suscripcion };
}

describe('aislamiento del cobro automático', () => {
  it('el gimnasio A no lista, ve ni modifica las suscripciones de B', async () => {
    const a = await escenario();
    const b = await escenario();

    const vistas = await como(a.gimnasio.id, a.admin.id, (tx) => tx.suscripcionCobro.findMany());
    expect(vistas.map((x) => x.id)).toEqual([a.suscripcion.id]);
    expect(JSON.stringify(vistas)).not.toContain(b.gimnasio.id);

    // Modificar la de B no cambia nada: la fila no es visible para A.
    const editadas = await como(a.gimnasio.id, a.admin.id, (tx) =>
      tx.suscripcionCobro.updateMany({
        where: { id: b.suscripcion.id },
        data: { estado: 'activa' },
      }),
    );
    expect(editadas.count).toBe(0);
    const enBase = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
      where: { id: b.suscripcion.id },
    });
    expect(enBase.estado).toBe('pendiente');
  });

  it('el gimnasio A no puede crear suscripciones a nombre de B', async () => {
    const a = await escenario();
    const b = await escenario();
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.suscripcionCobro.create({
          data: {
            gimnasioId: b.gimnasio.id,
            membresiaId: b.membresia.id,
            enlaceId: b.enlace.id,
            correoPagador: 'x@example.com',
            monto: 25_000,
            periodoMeses: 1,
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('una suscripción no puede apuntar a la membresía ni al enlace de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    const propios = {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
      correoPagador: 'x@example.com',
      monto: 25_000,
      periodoMeses: 1,
      // Cancelada: así no choca con el índice de la suscripción vigente que ya tiene la membresía.
      estado: 'cancelada',
    };
    const crear = (cambio: Partial<typeof propios>) =>
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.suscripcionCobro.create({ data: { ...propios, ...cambio } }),
      );
    await expect(crear({ membresiaId: b.membresia.id })).rejects.toThrow();
    await expect(crear({ enlaceId: b.enlace.id })).rejects.toThrow();
    await expect(crear({})).resolves.toMatchObject({ estado: 'cancelada' });
  });

  it('un cobro en línea no puede apuntar a la suscripción de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    const datos = {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
      planId: a.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: a.membresia.vencimiento,
      expiraEn: new Date(Date.now() + 3_600_000),
    };
    await expect(
      migrador.prisma.cobroEnLinea.create({ data: { ...datos, suscripcionId: b.suscripcion.id } }),
    ).rejects.toThrow();
    await expect(
      migrador.prisma.cobroEnLinea.create({ data: { ...datos, suscripcionId: a.suscripcion.id } }),
    ).resolves.toMatchObject({ suscripcionId: a.suscripcion.id });
  });

  it('sin contexto no se ve ninguna suscripción', async () => {
    await escenario();
    await expect(app.prisma.suscripcionCobro.findMany()).resolves.toEqual([]);
  });

  it('la aplicación no puede borrar suscripciones', async () => {
    const a = await escenario();
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.suscripcionCobro.delete({ where: { id: a.suscripcion.id } }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
  });

  it('la aplicación solo actualiza las columnas que cambian con la suscripción', async () => {
    const a = await escenario();
    const b = await escenario();
    const en = (tarea: Parameters<typeof como>[2]) => como(a.gimnasio.id, a.admin.id, tarea);
    await expect(
      en((tx) =>
        tx.suscripcionCobro.update({
          where: { id: a.suscripcion.id },
          data: { membresiaId: b.membresia.id },
        }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.suscripcionCobro.update({
          where: { id: a.suscripcion.id },
          data: { enlaceId: b.enlace.id },
        }),
      ),
    ).rejects.toThrow(SIN_PERMISO);
    await expect(
      en((tx) =>
        tx.suscripcionCobro.update({
          where: { id: a.suscripcion.id },
          data: { estado: 'activa', desalineada: true, proveedorSuscripcionId: 'abc123' },
        }),
      ),
    ).resolves.toMatchObject({ estado: 'activa', desalineada: true });
  });
});
