import { calcularDigitoVerificador, esRutValido, fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, rutFicticio, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/**
 * RUT pendiente (diseño 2026-12-06): la base entrega los RUT provisorios, impide marcar como
 * pendiente un RUT real y conserva la marca al eliminar y restaurar.
 */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

async function generar(g: GimnasioCompleto, cantidad: number): Promise<string[]> {
  const filas = await enContexto(
    bdApp.prisma,
    contextoDe(g.admin.id, g.gimnasio.id),
    (tx) => tx.$queryRaw<{ ruts: string[] }[]>`
      SELECT generar_ruts_pendientes(${cantidad}::int) AS ruts`,
  );
  return filas[0]?.ruts ?? [];
}

/** Deja al socio del gimnasio como si hubiera llegado por una importación sin RUT. */
async function dejarPendiente(g: GimnasioCompleto): Promise<string> {
  const [rut = ''] = await generar(g, 1);
  await migrador.prisma.socio.update({
    where: { id: g.socio.id },
    data: { rut, rutPendiente: true },
  });
  return rut;
}

async function eliminar(g: GimnasioCompleto): Promise<string | undefined> {
  const filas = await enContexto(
    bdApp.prisma,
    contextoDe(g.admin.id, g.gimnasio.id),
    (tx) => tx.$queryRaw<{ r: string }[]>`SELECT eliminar_datos_socio(${g.socio.id}::uuid) AS r`,
  );
  return filas[0]?.r;
}

async function restaurar(socioId: string): Promise<string | undefined> {
  const filas = await migrador.prisma.$queryRaw<{ r: string }[]>`
    SELECT restaurar_socio(id) AS r FROM socios_papelera WHERE socio_id = ${socioId}::uuid`;
  return filas[0]?.r;
}

const socioGuardado = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });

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

describe('generar_ruts_pendientes', () => {
  it('genera RUT provisorios únicos, con la forma 8NNNNNNN-D y dígito verificador incorrecto', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);

    const ruts = await generar(g, 50);

    expect(new Set(ruts).size).toBe(50);
    for (const rut of ruts) {
      expect(rut).toMatch(/^8\d{7}-[0-9K]$/);
      expect(esRutValido(rut)).toBe(false);
    }
  });

  it('rechaza una cantidad fuera de 1..2000', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);

    await expect(generar(g, 0)).rejects.toThrow(/1 y 2000/);
    await expect(generar(g, 2001)).rejects.toThrow(/1 y 2000/);
  });
});

describe('columna rut_pendiente', () => {
  it('el CHECK rechaza rut_pendiente con un RUT real', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);

    await expect(
      migrador.prisma.socio.update({
        where: { id: g.socio.id },
        data: { rut: rutFicticio(), rutPendiente: true },
      }),
    ).rejects.toThrow(/socios_rut_pendiente_check/);

    const provisorio = await dejarPendiente(g);
    expect(await socioGuardado(g.socio.id)).toMatchObject({
      rut: provisorio,
      rutPendiente: true,
    });
  });

  it.each(['80000001', '81234567', '88888888'])(
    'el CHECK rechaza marcar como pendiente un RUT real que empieza con 8 (%s)',
    async (cuerpo) => {
      const g = await crearGimnasioCompleto(migrador.prisma);
      const real = `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`;

      await expect(
        migrador.prisma.socio.update({
          where: { id: g.socio.id },
          data: { rut: real, rutPendiente: true },
        }),
      ).rejects.toThrow(/socios_rut_pendiente_check/);
    },
  );

  it('la aplicación puede completar el RUT y apagar la marca', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await dejarPendiente(g);
    const real = rutFicticio();

    await enContexto(bdApp.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      tx.socio.update({ where: { id: g.socio.id }, data: { rut: real, rutPendiente: false } }),
    );

    expect(await socioGuardado(g.socio.id)).toMatchObject({ rut: real, rutPendiente: false });
  });
});

describe('eliminar y restaurar un socio con RUT pendiente', () => {
  it('eliminar_datos_socio anonimiza y apaga rut_pendiente', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await dejarPendiente(g);
    await conPago(g);

    expect(await eliminar(g)).toBe('anonimizado');

    const socio = await socioGuardado(g.socio.id);
    expect(socio.rutPendiente).toBe(false);
    expect(socio.rut).toMatch(/^9/);
  });

  it('restaurar_socio devuelve rut_pendiente a un socio anonimizado', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const provisorio = await dejarPendiente(g);
    await conPago(g);
    await eliminar(g);

    expect(await restaurar(g.socio.id)).toBe('restaurado');

    expect(await socioGuardado(g.socio.id)).toMatchObject({
      rut: provisorio,
      rutPendiente: true,
    });
  });

  it('restaurar_socio devuelve rut_pendiente a un socio borrado', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const provisorio = await dejarPendiente(g);
    expect(await eliminar(g)).toBe('borrado');

    expect(await restaurar(g.socio.id)).toBe('restaurado');

    expect(await socioGuardado(g.socio.id)).toMatchObject({
      rut: provisorio,
      rutPendiente: true,
    });
  });

  it.each([
    ['borrado', false],
    ['anonimizado', true],
  ])('restaura una papelera anterior a la migración (%s)', async (tipo, conHistorial) => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    if (conHistorial) await conPago(g);
    expect(await eliminar(g)).toBe(tipo);
    await migrador.prisma.$executeRaw`
      UPDATE socios_papelera SET socio = socio - 'rut_pendiente'
      WHERE socio_id = ${g.socio.id}::uuid`;

    expect(await restaurar(g.socio.id)).toBe('restaurado');

    expect(await socioGuardado(g.socio.id)).toMatchObject({
      rut: g.socio.rut,
      rutPendiente: false,
    });
  });
});
