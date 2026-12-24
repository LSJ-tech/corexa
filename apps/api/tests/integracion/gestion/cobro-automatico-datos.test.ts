import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearGimnasioCompleto,
  crearSuscripcionCobro,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * La tabla `suscripciones_cobro` y lo que la rodea (diseño 2026-12-15): sus restricciones,
 * el interruptor del cobro automático por gimnasio y qué pasa con ella al eliminar los datos de
 * un socio.
 */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

async function escenario() {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, g.socio.id);
  return { ...g, enlace };
}

const nueva = (g: Awaited<ReturnType<typeof escenario>>, extra: Record<string, unknown> = {}) => ({
  gimnasioId: g.gimnasio.id,
  membresiaId: g.membresia.id,
  enlaceId: g.enlace.id,
  correoPagador: 'socia@example.com',
  monto: 25_000,
  periodoMeses: 1,
  ...extra,
});

describe('suscripciones_cobro: restricciones', () => {
  it('una membresía tiene a lo sumo una suscripción que no esté cancelada', async () => {
    const g = await escenario();
    const primera = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      enlaceId: g.enlace.id,
    });
    await expect(
      crearSuscripcionCobro(migrador.prisma, {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        enlaceId: g.enlace.id,
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Con la primera cancelada ya cabe otra, y las canceladas pueden ser varias.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: primera.id },
      data: { estado: 'cancelada' },
    });
    const segunda = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      enlaceId: g.enlace.id,
      estado: 'activa',
    });
    await expect(
      crearSuscripcionCobro(migrador.prisma, {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        enlaceId: g.enlace.id,
        estado: 'cancelada',
      }),
    ).resolves.toBeTruthy();
    // Y con una activa vigente, otra pausada o pendiente de la misma membresía vuelve a chocar.
    await expect(
      crearSuscripcionCobro(migrador.prisma, {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        enlaceId: g.enlace.id,
        estado: 'pausada',
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(segunda.estado).toBe('activa');
  });

  it('monto_nuevo y rige_desde van juntos o ninguno', async () => {
    const g = await escenario();
    const rige = new Date('2030-01-15T00:00:00Z');
    await expect(
      migrador.prisma.suscripcionCobro.create({ data: nueva(g, { montoNuevo: 30_000 }) }),
    ).rejects.toThrow();
    await expect(
      migrador.prisma.suscripcionCobro.create({ data: nueva(g, { rigeDesde: rige }) }),
    ).rejects.toThrow();
    await expect(
      migrador.prisma.suscripcionCobro.create({
        data: nueva(g, { montoNuevo: 30_000, rigeDesde: rige }),
      }),
    ).resolves.toMatchObject({ montoNuevo: 30_000 });
  });

  it('la base rechaza un estado desconocido, montos y periodos en cero', async () => {
    const g = await escenario();
    const crear = (extra: Record<string, unknown>) =>
      migrador.prisma.suscripcionCobro.create({ data: nueva(g, extra) });
    await expect(crear({ estado: 'inventado' })).rejects.toThrow();
    await expect(crear({ monto: 0 })).rejects.toThrow();
    await expect(crear({ periodoMeses: 0 })).rejects.toThrow();
    await expect(
      crear({ montoNuevo: 0, rigeDesde: new Date('2030-01-15T00:00:00Z') }),
    ).rejects.toThrow();
    await expect(crear({})).resolves.toMatchObject({
      estado: 'pendiente',
      desalineada: false,
      proveedorSuscripcionId: null,
    });
  });

  it('un proveedor_suscripcion_id no se repite dentro del gimnasio, pero sí entre gimnasios', async () => {
    const a = await escenario();
    const b = await escenario();
    const marcar = (id: string) =>
      migrador.prisma.suscripcionCobro.update({
        where: { id },
        data: { proveedorSuscripcionId: 'preapproval-de-prueba-1' },
      });
    const sa = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
    });
    const sb = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: b.gimnasio.id,
      membresiaId: b.membresia.id,
      enlaceId: b.enlace.id,
    });
    await marcar(sa.id);
    await expect(marcar(sb.id)).resolves.toBeTruthy();

    const otra = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
      estado: 'cancelada',
    });
    await expect(marcar(otra.id)).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('cuentas_cobro.automatico_encendido', () => {
  it('nace apagado y solo se enciende con el cobro en línea encendido', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, { encendido: true });
    expect(cuenta.automaticoEncendido).toBe(false);
    await expect(
      migrador.prisma.cuentaCobro.update({
        where: { id: cuenta.id },
        data: { automaticoEncendido: true },
      }),
    ).resolves.toMatchObject({ automaticoEncendido: true });

    const apagada = await crearGimnasio(migrador.prisma);
    const sinEncender = await crearCuentaCobro(migrador.prisma, apagada.id, { conectada: true });
    await migrador.prisma.cuentaCobro.update({
      where: { id: sinEncender.id },
      data: { encendido: false },
    });
    await expect(
      migrador.prisma.cuentaCobro.update({
        where: { id: sinEncender.id },
        data: { automaticoEncendido: true },
      }),
    ).rejects.toThrow();
    const recienPedida = await crearGimnasio(migrador.prisma);
    await expect(
      migrador.prisma.cuentaCobro.create({
        data: { gimnasioId: recienPedida.id, automaticoEncendido: true },
      }),
    ).rejects.toThrow();
  });

  it('la aplicación puede cambiar el interruptor', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const cuenta = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
    await expect(
      enContexto(bdApp.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
        tx.cuentaCobro.update({
          where: { id: cuenta.id },
          data: { automaticoEncendido: true },
        }),
      ),
    ).resolves.toMatchObject({ automaticoEncendido: true });
  });
});

describe('planes_comerciales.funciones', () => {
  it('acepta cobro_automatico y rechaza una función desconocida', async () => {
    const nombre = `Plan de prueba ${Date.now()}`;
    await expect(
      migrador.prisma.planComercial.create({
        data: { nombre, precioMensual: 1000, funciones: ['cobro_en_linea', 'cobro_automatico'] },
      }),
    ).resolves.toMatchObject({ funciones: ['cobro_en_linea', 'cobro_automatico'] });
    await expect(
      migrador.prisma.planComercial.create({
        data: { nombre: `${nombre} x`, precioMensual: 1000, funciones: ['inventada'] },
      }),
    ).rejects.toThrow();
  });
});

describe('eliminar los datos de un socio con suscripción de cobro', () => {
  const eliminar = async (g: GimnasioCompleto, socioId: string): Promise<string | undefined> => {
    const filas = await enContexto(
      bdApp.prisma,
      contextoDe(g.admin.id, g.gimnasio.id),
      (tx) => tx.$queryRaw<{ r: string }[]>`SELECT eliminar_datos_socio(${socioId}::uuid) AS r`,
    );
    return filas[0]?.r;
  };

  it('deja la suscripción cancelada, por cancelar en Mercado Pago y sin correo', async () => {
    const g = await escenario();
    const s = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      enlaceId: g.enlace.id,
      estado: 'activa',
      correoPagador: 'real@example.com',
    });

    // Tiene una suscripción: cuenta como historial y el socio se anonimiza (no se borra).
    expect(await eliminar(g, g.socio.id)).toBe('anonimizado');

    const despues = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect(despues).toMatchObject({
      estado: 'cancelada',
      desalineada: true,
      correoPagador: '',
      motivoCancelacion: 'socio_eliminado',
    });
    expect(despues.canceladaEn).not.toBeNull();

    // El correo real quedó en la papelera, para restaurarlo si hace falta.
    const [papelera] = await migrador.prisma.$queryRaw<
      { redactados: { t: string; c: string; v: unknown }[] }[]
    >`SELECT redactados FROM socios_papelera WHERE socio_id = ${g.socio.id}::uuid`;
    expect(papelera?.redactados).toContainEqual(
      expect.objectContaining({
        t: 'suscripciones_cobro',
        c: 'correo_pagador',
        v: 'real@example.com',
      }),
    );
  });

  it('una suscripción ya cancelada conserva su estado y también pierde el correo', async () => {
    const g = await escenario();
    const s = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      enlaceId: g.enlace.id,
      estado: 'cancelada',
    });
    expect(await eliminar(g, g.socio.id)).toBe('anonimizado');
    const despues = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect(despues).toMatchObject({ estado: 'cancelada', desalineada: false, correoPagador: '' });
  });

  it('no toca las suscripciones de otro socio', async () => {
    const a = await escenario();
    const b = await escenario();
    const s = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: b.gimnasio.id,
      membresiaId: b.membresia.id,
      enlaceId: b.enlace.id,
      estado: 'activa',
    });
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: a.gimnasio.id,
      membresiaId: a.membresia.id,
      enlaceId: a.enlace.id,
    });
    await eliminar(a, a.socio.id);
    const otra = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id: s.id } });
    expect(otra).toMatchObject({ estado: 'activa', desalineada: false });
    expect(otra.correoPagador).not.toBe('');
  });
});
