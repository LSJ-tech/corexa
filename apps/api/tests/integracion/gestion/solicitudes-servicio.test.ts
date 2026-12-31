import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  sumarDias,
  TIPOS_SOLICITUD,
} from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { ErrorApp } from '../../../src/lib/errores.js';
import {
  contarPendientes,
  crearSolicitud,
  listarSolicitudes,
} from '../../../src/modules/solicitudes/servicio.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasioCompleto,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/** Crear, listar y contar solicitudes de aprobación (servicio, sin pasar por las rutas). */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const FECHA_PAGO = sumarDias(hoyEnChile(), -2);
const VENCIMIENTO_ANTERIOR = sumarDias(FECHA_PAGO, -30);
const AHORA = new Date('2026-12-05T15:00:00Z');
const minutos = (n: number) => new Date(AHORA.getTime() + n * 60_000);

interface Escenario {
  g: GimnasioCompleto;
  entrenador: { id: string };
  otroEntrenador: { id: string };
  pagoId: string;
}

async function escenario(bloqueo = true): Promise<Escenario> {
  const g = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.gimnasio.update({
    where: { id: g.gimnasio.id },
    data: { bloquearIngresoConDeuda: bloqueo },
  });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    rol: 'entrenador',
  });
  const otroEntrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    rol: 'entrenador',
  });
  const pago = await migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(FECHA_PAGO),
      registradoPorId: g.admin.id,
      vencimientoAnterior: fechaADate(VENCIMIENTO_ANTERIOR),
      vencimientoNuevo: fechaADate(FECHA_PAGO),
    },
  });
  return { g, entrenador, otroEntrenador, pagoId: pago.id };
}

const como = <T>(e: Escenario, usuarioId: string, operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, contextoDe(usuarioId, e.g.gimnasio.id), operacion);

const pedirAnulacion = (e: Escenario, usuarioId = e.entrenador.id, ahora = AHORA) =>
  como(e, usuarioId, (tx) =>
    crearSolicitud(tx, {
      gimnasioId: e.g.gimnasio.id,
      usuarioId,
      datos: { tipo: 'anular_pago', pagoId: e.pagoId, motivo: 'Cobro doble por error' },
      ahora,
    }),
  );

const pedirIngreso = (e: Escenario, usuarioId = e.entrenador.id, ahora = AHORA) =>
  como(e, usuarioId, (tx) =>
    crearSolicitud(tx, {
      gimnasioId: e.g.gimnasio.id,
      usuarioId,
      datos: { tipo: 'autorizar_ingreso', socioId: e.g.socio.id, motivo: 'Dice que pagó ayer' },
      ahora,
    }),
  );

const estado = (error: unknown) => (error instanceof ErrorApp ? error.estadoHttp : null);
const fallo = async (promesa: Promise<unknown>) =>
  estado(
    await promesa.then(
      () => null,
      (e: unknown) => e,
    ),
  );

describe('crear una solicitud', () => {
  it('anular un pago: queda pendiente, con el resumen y vence en 24 horas', async () => {
    const e = await escenario();
    const s = await pedirAnulacion(e);
    expect(s).toMatchObject({
      tipo: 'anular_pago',
      estado: 'pendiente',
      motivo: 'Cobro doble por error',
      solicitante: { id: e.entrenador.id },
      resolvio: null,
      socio: { id: e.g.socio.id },
      pago: { monto: 25_000, fechaPago: FECHA_PAGO, vencimientoAnterior: VENCIMIENTO_ANTERIOR },
    });
    expect(new Date(s.venceEn).getTime() - AHORA.getTime()).toBe(24 * 60 * 60_000);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.SOLICITUD_CREAR, entidadId: s.id },
    });
    expect(auditoria.usuarioId).toBe(e.entrenador.id);
    expect(JSON.stringify(auditoria.datos)).not.toContain('Cobro doble');
  });

  it('autorizar un ingreso: vence en 10 minutos', async () => {
    const e = await escenario();
    const s = await pedirIngreso(e);
    expect(s).toMatchObject({ tipo: 'autorizar_ingreso', pago: null, socio: { id: e.g.socio.id } });
    expect(new Date(s.venceEn).getTime() - AHORA.getTime()).toBe(10 * 60_000);
  });

  it('autorizar un ingreso sin el bloqueo encendido no hace falta: 409', async () => {
    const e = await escenario(false);
    expect(await fallo(pedirIngreso(e))).toBe(409);
  });

  it('no se puede pedir sobre un pago anulado, uno que no existe ni uno de otro gimnasio', async () => {
    const e = await escenario();
    const otro = await escenario();
    await migrador.prisma.pago.update({
      where: { id: e.pagoId },
      data: { anulado: true, motivoAnulacion: 'x', anuladoPorId: e.g.admin.id, anuladoEn: AHORA },
    });
    expect(await fallo(pedirAnulacion(e))).toBe(409);
    const ajeno = await como(e, e.entrenador.id, (tx) =>
      crearSolicitud(tx, {
        gimnasioId: e.g.gimnasio.id,
        usuarioId: e.entrenador.id,
        datos: { tipo: 'anular_pago', pagoId: otro.pagoId, motivo: 'Cobro doble por error' },
        ahora: AHORA,
      }).then(
        () => null,
        (error: unknown) => estado(error),
      ),
    );
    expect(ajeno).toBe(404);
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { entidadId: otro.pagoId } }),
    ).toBe(0);
  });

  it('el mismo pedido dos veces seguidas: la segunda recibe 409 y no crea otra fila', async () => {
    const e = await escenario();
    await pedirAnulacion(e);
    expect(await fallo(pedirAnulacion(e, e.otroEntrenador.id))).toBe(409);
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { entidadId: e.pagoId } }),
    ).toBe(1);
  });

  it('dos pedidos simultáneos: solo uno se crea', async () => {
    const e = await escenario();
    const resultados = await Promise.allSettled([pedirIngreso(e), pedirIngreso(e)]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await migrador.prisma.solicitudAprobacion.count({ where: { entidadId: e.g.socio.id } }),
    ).toBe(1);
  });

  it('si la anterior venció, se puede pedir otra y la vieja queda vencida', async () => {
    const e = await escenario();
    const vieja = await pedirIngreso(e);
    const nueva = await pedirIngreso(e, e.entrenador.id, minutos(11));
    expect(nueva.id).not.toBe(vieja.id);
    const fila = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: vieja.id },
    });
    expect(fila.estado).toBe('vencida');
  });
});

describe('listar y contar', () => {
  it('el entrenador ve solo las suyas; quien resuelve ve todas', async () => {
    const e = await escenario();
    const propia = await pedirAnulacion(e);
    const ajena = await pedirIngreso(e, e.otroEntrenador.id);
    const lista = (usuarioId: string, veTodas: boolean) =>
      como(e, usuarioId, (tx) =>
        listarSolicitudes(tx, { usuarioId, veTodas, estado: 'pendientes', ahora: AHORA }),
      );
    expect((await lista(e.entrenador.id, false)).map((s) => s.id)).toEqual([propia.id]);
    const deAdmin = (await lista(e.g.admin.id, true)).map((s) => s.id);
    expect(deAdmin).toEqual(expect.arrayContaining([propia.id, ajena.id]));
  });

  it('una vencida no cuenta ni aparece entre las pendientes, pero sí entre las resueltas', async () => {
    const e = await escenario();
    const s = await pedirIngreso(e);
    const despues = minutos(11);
    const total = await como(e, e.g.admin.id, (tx) =>
      contarPendientes(tx, despues, TIPOS_SOLICITUD),
    );
    expect(total).toBe(0);
    const pendientes = await como(e, e.g.admin.id, (tx) =>
      listarSolicitudes(tx, {
        usuarioId: e.g.admin.id,
        veTodas: true,
        estado: 'pendientes',
        ahora: despues,
      }),
    );
    expect(pendientes.map((x) => x.id)).not.toContain(s.id);
    const resueltas = await como(e, e.g.admin.id, (tx) =>
      listarSolicitudes(tx, {
        usuarioId: e.g.admin.id,
        veTodas: true,
        estado: 'resueltas',
        ahora: despues,
      }),
    );
    expect(resueltas.find((x) => x.id === s.id)?.estado).toBe('vencida');
  });

  it('cuenta solo las pendientes del gimnasio', async () => {
    const e = await escenario();
    const otro = await escenario();
    await pedirAnulacion(e);
    await pedirIngreso(e);
    await pedirAnulacion(otro);
    expect(await como(e, e.g.admin.id, (tx) => contarPendientes(tx, AHORA, TIPOS_SOLICITUD))).toBe(
      2,
    );
  });

  it('si el socio ya no existe, la lista no falla y no muestra su nombre', async () => {
    const e = await escenario();
    const s = await pedirIngreso(e);
    await migrador.prisma.solicitudAprobacion.update({
      where: { id: s.id },
      data: { socioId: '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b' },
    });
    const lista = await como(e, e.g.admin.id, (tx) =>
      listarSolicitudes(tx, {
        usuarioId: e.g.admin.id,
        veTodas: true,
        estado: 'pendientes',
        ahora: AHORA,
      }),
    );
    expect(lista.find((x) => x.id === s.id)?.socio).toBeNull();
  });
});
