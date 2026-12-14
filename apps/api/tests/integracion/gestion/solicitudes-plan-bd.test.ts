import { randomUUID } from 'node:crypto';
import { fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * Pedir el plan Pro (diseño 2026-12-14): la tabla de solicitudes con su aislamiento, el pago de
 * cambio de plan, la función que ofrece el Pro y la baja de un gimnasio vacío con solicitud.
 * Se prueba la base con el rol de la aplicación (sujeto a RLS); el migrador solo prepara datos.
 */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();
const nombreUnico = () => `Plan ${randomUUID().slice(0, 8)}`;

/** Un gimnasio con su administrador, su plan Básico y una suscripción, más un Pro disponible. */
async function escenario() {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  const basico = await migrador.prisma.planComercial.create({
    data: { nombre: nombreUnico(), precioMensual: 39_990 },
  });
  const pro = await migrador.prisma.planComercial.create({
    data: { nombre: nombreUnico(), precioMensual: 59_990, funciones: ['cobro_en_linea'] },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: basico.id, precioMensual: 39_990 },
  });
  return { gimnasio, admin, basico, pro };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

let superadminId: string | null = null;
async function superadmin(): Promise<string> {
  superadminId ??= (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' }))
    .id;
  return superadminId;
}

const comoGimnasio = <T>(e: Escenario, operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(bdApp.prisma, { usuarioId: e.admin.id, gimnasioId: e.gimnasio.id }, operacion);

const comoSuperadmin = async <T>(
  gimnasioId: string | null,
  operacion: Parameters<typeof enContexto<T>>[2],
) =>
  enContexto(
    bdApp.prisma,
    { usuarioId: await superadmin(), gimnasioId, superadmin: true },
    operacion,
  );

/** Lo mínimo de una solicitud de diferencia, tal como la crearía la API. */
const datosSolicitud = (e: Escenario) => ({
  gimnasioId: e.gimnasio.id,
  planPedidoId: e.pro.id,
  tipo: 'diferencia',
  monto: 12_000,
  meses: 1,
  dias: 10,
  fechaPago: fechaADate(hoy),
  referencia: 'OP-1',
  planAnteriorId: e.basico.id,
  precioAnterior: 39_990,
  vigenteHastaAlPedir: fechaADate(sumarDias(hoy, 20)),
  pedidoPorId: e.admin.id,
});

/** Inserta con el rol de la aplicación (así actúa la API al pedir el Pro). */
const insertarSolicitud = (tx: Parameters<Parameters<typeof enContexto>[2]>[0], e: Escenario) =>
  tx.$executeRaw`
    INSERT INTO solicitudes_plan (gimnasio_id, plan_pedido_id, tipo, monto, meses, dias,
      fecha_pago, referencia, plan_anterior_id, precio_anterior, vigente_hasta_al_pedir, pedido_por)
    VALUES (${e.gimnasio.id}::uuid, ${e.pro.id}::uuid, 'diferencia', 12000, 1, 10,
      ${fechaADate(hoy)}::date, 'OP-1', ${e.basico.id}::uuid, 39990,
      ${fechaADate(sumarDias(hoy, 20))}::date, ${e.admin.id}::uuid)`;

const guardada = (gimnasioId: string) =>
  migrador.prisma.solicitudPlan.findMany({ where: { gimnasioId } });

describe('solicitudes_plan: aislamiento', () => {
  it('el gimnasio A no ve ni crea solicitudes del gimnasio B', async () => {
    const a = await escenario();
    const b = await escenario();
    await migrador.prisma.solicitudPlan.create({ data: datosSolicitud(b) });
    await migrador.prisma.solicitudPlan.create({ data: datosSolicitud(a) });

    const vistas = await comoGimnasio(
      a,
      (tx) => tx.$queryRaw<{ gimnasio_id: string }[]>`SELECT gimnasio_id FROM solicitudes_plan`,
    );
    expect(vistas.map((s) => s.gimnasio_id)).toEqual([a.gimnasio.id]);

    // A intenta crear una a nombre de B.
    await expect(
      comoGimnasio(
        a,
        (tx) => tx.$executeRaw`
          INSERT INTO solicitudes_plan (gimnasio_id, plan_pedido_id, tipo, monto, meses, dias,
            fecha_pago, plan_anterior_id, precio_anterior, pedido_por)
          VALUES (${b.gimnasio.id}::uuid, ${a.pro.id}::uuid, 'diferencia', 1000, 1, 0,
            ${fechaADate(hoy)}::date, ${a.basico.id}::uuid, 39990, ${a.admin.id}::uuid)`,
      ),
    ).rejects.toThrow();
    expect(await guardada(b.gimnasio.id)).toHaveLength(1);
  });

  it('el gimnasio solo crea solicitudes pendientes y no puede resolverlas', async () => {
    const e = await escenario();
    // Crear una pendiente propia sí puede.
    expect(await comoGimnasio(e, (tx) => insertarSolicitud(tx, e))).toBe(1);

    // Crearla ya confirmada no.
    const otro = await escenario();
    await expect(
      comoGimnasio(
        otro,
        (tx) => tx.$executeRaw`
          INSERT INTO solicitudes_plan (gimnasio_id, plan_pedido_id, tipo, monto, meses, dias,
            fecha_pago, plan_anterior_id, precio_anterior, pedido_por, estado, resuelto_por,
            resuelto_en)
          VALUES (${otro.gimnasio.id}::uuid, ${otro.pro.id}::uuid, 'diferencia', 1000, 1, 0,
            ${fechaADate(hoy)}::date, ${otro.basico.id}::uuid, 39990, ${otro.admin.id}::uuid,
            'confirmada', ${otro.admin.id}::uuid, now())`,
      ),
    ).rejects.toThrow();

    // Resolver la suya con su propio contexto no cambia nada (la política no le deja ver la fila
    // para modificarla).
    const filas = await comoGimnasio(
      e,
      (tx) => tx.$executeRaw`
        UPDATE solicitudes_plan SET estado = 'confirmada', resuelto_por = ${e.admin.id}::uuid,
          resuelto_en = now()
        WHERE gimnasio_id = ${e.gimnasio.id}::uuid`,
    );
    expect(filas).toBe(0);
    expect((await guardada(e.gimnasio.id)).map((s) => s.estado)).toEqual(['pendiente']);

    // El superadmin, sobre el gimnasio de su contexto, sí.
    const resuelta = await comoSuperadmin(
      e.gimnasio.id,
      async (tx) =>
        tx.$executeRaw`
          UPDATE solicitudes_plan SET estado = 'rechazada', resuelto_por = ${await superadmin()}::uuid,
            resuelto_en = now(), motivo_rechazo = 'No llegó la transferencia'
          WHERE gimnasio_id = ${e.gimnasio.id}::uuid`,
    );
    expect(resuelta).toBe(1);
    expect((await guardada(e.gimnasio.id)).map((s) => s.estado)).toEqual(['rechazada']);
  });

  it('solo hay una solicitud pendiente por gimnasio', async () => {
    const e = await escenario();
    expect(await comoGimnasio(e, (tx) => insertarSolicitud(tx, e))).toBe(1);
    await expect(comoGimnasio(e, (tx) => insertarSolicitud(tx, e))).rejects.toThrow(
      /solicitudes_plan_pendiente_key|duplicate|unique|Unique/i,
    );
    expect(await guardada(e.gimnasio.id)).toHaveLength(1);

    // Resuelta la primera, se puede pedir otra.
    await migrador.prisma.solicitudPlan.updateMany({
      where: { gimnasioId: e.gimnasio.id },
      data: {
        estado: 'rechazada',
        resueltoPorId: await superadmin(),
        resueltoEn: new Date(),
        motivoRechazo: 'Prueba',
      },
    });
    expect(await comoGimnasio(e, (tx) => insertarSolicitud(tx, e))).toBe(1);
  });

  it('la resolución exige sus datos según el estado', async () => {
    const e = await escenario();
    const id = (await migrador.prisma.solicitudPlan.create({ data: datosSolicitud(e) })).id;
    // Rechazada sin motivo: no.
    await expect(
      migrador.prisma.solicitudPlan.update({
        where: { id },
        data: { estado: 'rechazada', resueltoPorId: await superadmin(), resueltoEn: new Date() },
      }),
    ).rejects.toThrow();
    // Confirmada sin pago es válida (monto 0 no genera pago), pero con motivo no.
    await expect(
      migrador.prisma.solicitudPlan.update({
        where: { id },
        data: {
          estado: 'confirmada',
          resueltoPorId: await superadmin(),
          resueltoEn: new Date(),
          motivoRechazo: 'No va',
        },
      }),
    ).rejects.toThrow();
    await migrador.prisma.solicitudPlan.update({
      where: { id },
      data: { estado: 'confirmada', resueltoPorId: await superadmin(), resueltoEn: new Date() },
    });
  });

  it('un monto mayor que cero exige la fecha de pago', async () => {
    const e = await escenario();
    await expect(
      migrador.prisma.solicitudPlan.create({ data: { ...datosSolicitud(e), fechaPago: null } }),
    ).rejects.toThrow();
    await migrador.prisma.solicitudPlan.create({
      data: { ...datosSolicitud(e), tipo: 'sin_cobro', monto: 0, fechaPago: null },
    });
  });
});

describe('pagos_suscripcion: tipo de pago', () => {
  const datosPago = async (e: Escenario, cambios: object = {}) => ({
    gimnasioId: e.gimnasio.id,
    monto: 12_000,
    meses: 1,
    fechaPago: fechaADate(hoy),
    vigenteHasta: fechaADate(sumarDias(hoy, 30)),
    registradoPorId: await superadmin(),
    ...cambios,
  });

  it('un pago cambio_plan exige meses 0 y plan y precio anteriores', async () => {
    const e = await escenario();
    const anteriores = { planAnteriorId: e.basico.id, precioAnterior: 39_990 };
    const pago = await migrador.prisma.pagoSuscripcion.create({
      data: await datosPago(e, { tipo: 'cambio_plan', meses: 0, ...anteriores }),
    });
    expect(pago.tipo).toBe('cambio_plan');

    for (const cambios of [
      { tipo: 'cambio_plan', meses: 1, ...anteriores },
      { tipo: 'cambio_plan', meses: 0, planAnteriorId: e.basico.id },
      { tipo: 'cambio_plan', meses: 0, precioAnterior: 39_990 },
      { tipo: 'cambio_plan', meses: 0 },
    ]) {
      await expect(
        migrador.prisma.pagoSuscripcion.create({ data: await datosPago(e, cambios) }),
      ).rejects.toThrow();
    }
  });

  it('una mensualidad exige meses de 1 a 24 y puede llevar plan y precio anteriores', async () => {
    const e = await escenario();
    const normal = await migrador.prisma.pagoSuscripcion.create({ data: await datosPago(e) });
    expect(normal.tipo).toBe('mensualidad');
    await migrador.prisma.pagoSuscripcion.create({
      data: await datosPago(e, { meses: 24, planAnteriorId: e.basico.id, precioAnterior: 39_990 }),
    });
    for (const meses of [0, 25]) {
      await expect(
        migrador.prisma.pagoSuscripcion.create({ data: await datosPago(e, { meses }) }),
      ).rejects.toThrow();
    }
    await expect(
      migrador.prisma.pagoSuscripcion.create({
        data: await datosPago(e, { tipo: 'otro' }),
      }),
    ).rejects.toThrow();
  });
});

describe('plan_pro_ofrecido', () => {
  const ofrecido = (e: Escenario) =>
    comoGimnasio(
      e,
      (tx) =>
        tx.$queryRaw<{ id: string; nombre: string; precio_mensual: number }[]>`
          SELECT id, nombre, precio_mensual FROM plan_pro_ofrecido()`,
    );

  it('devuelve el Pro activo más barato', async () => {
    const e = await escenario();
    const pro = (precioMensual: number, activo = true) =>
      migrador.prisma.planComercial.create({
        data: { nombre: nombreUnico(), precioMensual, activo, funciones: ['cobro_en_linea'] },
      });
    // Un Pro inactivo más barato que todos, el Pro elegido y uno más caro.
    await pro(1, false);
    const elegido = await pro(2);
    await pro(900_000);

    const filas = await ofrecido(e);
    expect(filas).toEqual([{ id: elegido.id, nombre: elegido.nombre, precio_mensual: 2 }]);
  });

  it('sin contexto de gimnasio no devuelve nada', async () => {
    await escenario();
    const sinGimnasio = await comoSuperadmin(
      null,
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id FROM plan_pro_ofrecido()`,
    );
    expect(sinGimnasio).toEqual([]);
  });
});

describe('eliminar_gimnasio_vacio con solicitudes de plan', () => {
  it('borra también sus solicitudes de plan', async () => {
    const e = await escenario();
    await migrador.prisma.solicitudPlan.create({ data: datosSolicitud(e) });
    const resultado = await comoSuperadmin(
      e.gimnasio.id,
      (tx) => tx.$queryRaw<{ r: string }[]>`SELECT eliminar_gimnasio_vacio() AS r`,
    );
    expect(resultado[0]?.r).toBe('eliminado');
    expect(await guardada(e.gimnasio.id)).toHaveLength(0);
    expect(await migrador.prisma.gimnasio.count({ where: { id: e.gimnasio.id } })).toBe(0);
  });
});
