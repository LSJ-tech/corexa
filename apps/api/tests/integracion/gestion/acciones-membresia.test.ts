import { ACCIONES_AUDITORIA, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  cambiarPrecioEspecial,
  congelarMembresia,
  reactivarMembresia,
} from '../../../src/modules/socios/acciones-membresia.js';
import { MENSAJE_MEMBRESIA_CAMBIO } from '../../../src/modules/socios/membresia-bloqueada.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, crearUsuario } from '../../apoyo/fabricas.js';

/** Precio especial, congelar y reactivar como servicio (los usan la ruta directa y las solicitudes). */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

async function escenario() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    rol: 'entrenador',
  });
  const comoAdmin = <T>(op: Parameters<typeof enContexto<T>>[2]) =>
    enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), op);
  const base = { socioId: g.socio.id, gimnasioId: g.gimnasio.id, usuarioId: g.admin.id };
  return { g, entrenador, comoAdmin, base };
}

const ESPECIAL = { monto: 18_000, motivo: 'Convenio con la empresa' };

describe('con otra membresía esperada', () => {
  it('las tres acciones lanzan 409 "El plan del socio cambió…" y no cambian nada', async () => {
    const e = await escenario();
    const otra = crypto.randomUUID();
    const intentos = [
      () =>
        e.comoAdmin((tx) =>
          cambiarPrecioEspecial(tx, { ...e.base, nuevo: ESPECIAL, membresiaEsperadaId: otra }),
        ),
      () =>
        e.comoAdmin((tx) =>
          congelarMembresia(tx, {
            ...e.base,
            desde: hoyEnChile(),
            motivo: 'Viaje',
            permiteDeuda: false,
            vencimientoEsperado: undefined,
            hoy: hoyEnChile(),
            membresiaEsperadaId: otra,
          }),
        ),
      () =>
        e.comoAdmin((tx) =>
          reactivarMembresia(tx, { ...e.base, hoy: hoyEnChile(), membresiaEsperadaId: otra }),
        ),
    ];
    for (const intento of intentos) {
      await expect(intento()).rejects.toMatchObject({
        estadoHttp: 409,
        message: MENSAJE_MEMBRESIA_CAMBIO,
      });
    }
    const m = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: e.g.membresia.id },
    });
    expect(m).toMatchObject({ estado: 'activa', precioEspecial: null, congeladaDesde: null });
  });
});

describe('solicitadoPorId', () => {
  it('llega a membresia.precio_especial, membresia.congelar y membresia.reactivar', async () => {
    const e = await escenario();
    const pedido = {
      ...e.base,
      solicitadoPorId: e.entrenador.id,
      membresiaEsperadaId: e.g.membresia.id,
    };
    await e.comoAdmin((tx) => cambiarPrecioEspecial(tx, { ...pedido, nuevo: ESPECIAL }));
    await e.comoAdmin((tx) =>
      congelarMembresia(tx, {
        ...pedido,
        desde: hoyEnChile(),
        motivo: 'Viaje',
        permiteDeuda: false,
        vencimientoEsperado: undefined,
        hoy: hoyEnChile(),
      }),
    );
    await e.comoAdmin((tx) => reactivarMembresia(tx, { ...pedido, hoy: hoyEnChile() }));
    for (const accion of [
      ACCIONES_AUDITORIA.PRECIO_ESPECIAL,
      ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR,
      ACCIONES_AUDITORIA.MEMBRESIA_REACTIVAR,
    ]) {
      const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
        where: { accion, entidadId: e.g.membresia.id },
      });
      expect(auditoria.usuarioId, accion).toBe(e.g.admin.id);
      expect(auditoria.datos, accion).toMatchObject({ solicitadoPorId: e.entrenador.id });
    }
  });

  it('sin solicitadoPorId la auditoría no lo lleva', async () => {
    const e = await escenario();
    await e.comoAdmin((tx) => cambiarPrecioEspecial(tx, { ...e.base, nuevo: ESPECIAL }));
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PRECIO_ESPECIAL, entidadId: e.g.membresia.id },
    });
    expect(auditoria.datos).not.toHaveProperty('solicitadoPorId');
  });
});
