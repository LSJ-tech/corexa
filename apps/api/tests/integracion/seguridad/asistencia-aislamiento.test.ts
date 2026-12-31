import { randomBytes, randomUUID } from 'node:crypto';
import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { buscarCartelPorCodigo } from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const app = conectarComoApp();

afterAll(async () => {
  await migrador.cerrar();
  await app.cerrar();
});

const hash = () => randomUUID().replaceAll('-', '').repeat(2);

/** Gimnasio con una tablet y un ingreso. */
async function escenario() {
  const completo = await crearGimnasioCompleto(migrador.prisma);
  const { gimnasio, socio, admin } = completo;
  const dispositivo = await migrador.prisma.dispositivoAsistencia.create({
    data: { gimnasioId: gimnasio.id, nombre: 'Entrada', tokenHash: hash(), creadoPorId: admin.id },
  });
  const asistencia = await migrador.prisma.asistencia.create({
    data: {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      registradoEn: new Date(),
      fecha: fechaADate(hoyEnChile()),
      origen: 'tablet',
      dispositivoId: dispositivo.id,
      estadoCobranza: 'al_dia',
    },
  });
  return { ...completo, dispositivo, asistencia };
}

const como = <T>(
  gimnasioId: string,
  usuarioId: string,
  tarea: Parameters<typeof enContexto<T>>[2],
) => enContexto(app.prisma, { gimnasioId, usuarioId }, tarea);

describe('aislamiento de la asistencia', () => {
  it('un gimnasio no ve las tablets ni los ingresos de otro', async () => {
    const a = await escenario();
    const b = await escenario();
    const visto = await como(a.gimnasio.id, a.admin.id, async (tx) => ({
      asistencias: await tx.asistencia.findMany(),
      dispositivos: await tx.dispositivoAsistencia.findMany(),
    }));
    expect(visto.asistencias.map((x) => x.id)).toEqual([a.asistencia.id]);
    expect(visto.dispositivos.map((x) => x.id)).toEqual([a.dispositivo.id]);
    expect(JSON.stringify(visto)).not.toContain(b.gimnasio.id);
  });

  it('no se puede registrar un ingreso con el socio de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.asistencia.create({
          data: {
            gimnasioId: a.gimnasio.id,
            socioId: b.socio.id,
            registradoEn: new Date(),
            fecha: fechaADate(hoyEnChile()),
            origen: 'recepcion',
            registradoPorId: a.admin.id,
            estadoCobranza: 'al_dia',
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('no se puede guardar un ingreso con el plan de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    const conPlan = (planId: string) =>
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.asistencia.create({
          data: {
            gimnasioId: a.gimnasio.id,
            socioId: a.socio.id,
            planId,
            registradoEn: new Date(),
            fecha: fechaADate(hoyEnChile()),
            origen: 'recepcion',
            registradoPorId: a.admin.id,
            estadoCobranza: 'al_dia',
          },
        }),
      );
    await expect(conPlan(b.plan.id)).rejects.toThrow();
    await expect(conPlan(a.plan.id)).resolves.toMatchObject({ planId: a.plan.id });
  });

  it('la aplicación no puede modificar ni borrar un ingreso', async () => {
    const a = await escenario();
    const en = (tarea: Parameters<typeof como>[2]) => como(a.gimnasio.id, a.admin.id, tarea);
    await expect(
      en((tx) =>
        tx.asistencia.update({ where: { id: a.asistencia.id }, data: { alerta: 'sin_plan' } }),
      ),
    ).rejects.toThrow();
    await expect(
      en((tx) =>
        tx.asistencia.update({ where: { id: a.asistencia.id }, data: { planId: a.plan.id } }),
      ),
    ).rejects.toThrow(/permission denied|permiso/i);
    await expect(
      en((tx) => tx.asistencia.delete({ where: { id: a.asistencia.id } })),
    ).rejects.toThrow();
  });

  it('cada socio tiene un código propio con el formato del QR', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const uno = await crearSocio(migrador.prisma, gimnasio.id);
    const otro = await crearSocio(migrador.prisma, gimnasio.id);
    expect(uno.codigoAcceso).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(otro.codigoAcceso).not.toBe(uno.codigoAcceso);
  });

  it('un gimnasio sin socios y con una tablet se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.dispositivoAsistencia.create({
      data: {
        gimnasioId: gimnasio.id,
        nombre: 'Entrada',
        tokenHash: hash(),
        creadoPorId: admin.id,
      },
    });
    const [fila] = await enContexto(
      app.prisma,
      { gimnasioId: gimnasio.id, usuarioId: admin.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
  });
});

const codigoCartel = () => randomBytes(16).toString('base64url');

function crearCartel(gimnasioId: string, creadoPorId: string, desactivado = false) {
  return migrador.prisma.cartelAsistencia.create({
    data: {
      gimnasioId,
      creadoPorId,
      codigo: codigoCartel(),
      ...(desactivado ? { desactivadoEn: new Date(), desactivadoPorId: creadoPorId } : {}),
    },
  });
}

describe('aislamiento del cartel de ingreso', () => {
  it('un gimnasio no ve ni crea carteles de otro', async () => {
    const a = await escenario();
    const b = await escenario();
    const propio = await crearCartel(a.gimnasio.id, a.admin.id);
    await crearCartel(b.gimnasio.id, b.admin.id);

    const vistos = await como(a.gimnasio.id, a.admin.id, (tx) => tx.cartelAsistencia.findMany());
    expect(vistos.map((c) => c.id)).toEqual([propio.id]);
    await expect(
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.cartelAsistencia.create({
          data: { gimnasioId: b.gimnasio.id, creadoPorId: a.admin.id, codigo: codigoCartel() },
        }),
      ),
    ).rejects.toThrow();
  });

  it('un ingreso por cartel exige un cartel del mismo gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    const ajeno = await crearCartel(b.gimnasio.id, b.admin.id);
    const propio = await crearCartel(a.gimnasio.id, a.admin.id);
    const ingreso = (cartelId: string | null) =>
      como(a.gimnasio.id, a.admin.id, (tx) =>
        tx.asistencia.create({
          data: {
            gimnasioId: a.gimnasio.id,
            socioId: a.socio.id,
            registradoEn: new Date(),
            fecha: fechaADate(hoyEnChile()),
            origen: 'cartel',
            cartelId,
            estadoCobranza: 'al_dia',
          },
        }),
      );
    await expect(ingreso(ajeno.id)).rejects.toThrow();
    await expect(ingreso(null)).rejects.toThrow();
    await expect(ingreso(propio.id)).resolves.toMatchObject({ origen: 'cartel' });
  });

  it('el código solo sirve con el cartel y el gimnasio activos', async () => {
    const a = await escenario();
    const vigente = await crearCartel(a.gimnasio.id, a.admin.id);
    expect(await buscarCartelPorCodigo(app.prisma, vigente.codigo)).toMatchObject({
      id: vigente.id,
      gimnasioId: a.gimnasio.id,
      gimnasio: a.gimnasio.nombre,
    });

    const b = await escenario();
    const apagado = await crearCartel(b.gimnasio.id, b.admin.id, true);
    expect(await buscarCartelPorCodigo(app.prisma, apagado.codigo)).toBeNull();

    await migrador.prisma.gimnasio.update({
      where: { id: a.gimnasio.id },
      data: { activo: false },
    });
    expect(await buscarCartelPorCodigo(app.prisma, vigente.codigo)).toBeNull();
  });

  it('cada gimnasio tiene a lo sumo un cartel activo', async () => {
    const a = await escenario();
    await crearCartel(a.gimnasio.id, a.admin.id, true);
    await crearCartel(a.gimnasio.id, a.admin.id);
    await expect(crearCartel(a.gimnasio.id, a.admin.id)).rejects.toThrow();
  });

  it('un gimnasio sin socios y con un cartel se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await crearCartel(gimnasio.id, admin.id);
    const [fila] = await enContexto(
      app.prisma,
      { gimnasioId: gimnasio.id, usuarioId: admin.id, superadmin: true },
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );
    expect(fila?.resultado).toBe('eliminado');
  });
});
