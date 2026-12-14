import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  dateAFecha,
  fechaADate,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type HistorialPagos,
  type Pago,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  clavePagoRecibido,
  contextoDeSistema,
} from '../../../src/modules/recordatorios/generar.js';
import { registrarPago } from '../../../src/modules/pagos/servicio.js';

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let g: Gimnasio;

type Gimnasio = Awaited<ReturnType<typeof gimnasioConSesiones>>;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  g = await gimnasioConSesiones();
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

/** Gimnasio nuevo con un plan de 30 días y sesiones de admin y staff. */
async function gimnasioConSesiones() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin,
    staff,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

const hoy = hoyEnChile();
/** El día de hoy más (o menos) `dias`. */
const dia = (dias: number): FechaISO => sumarDias(hoy, dias);

/** Registra aunque el socio ya tenga un pago con la misma fecha. */
const REPETIDO = { confirmarPagoRepetido: true };

/** Socio con una membresía que vence en `dias` días (negativo: ya venció). */
async function socioQueVenceEn(dias: number, gimnasio: Gimnasio = g) {
  const socio = await crearSocio(migrador.prisma, gimnasio.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.gimnasio.id,
    socioId: socio.id,
    planId: gimnasio.plan.id,
    creadoPorId: gimnasio.admin.id,
  });
  await ponerVencimiento(membresia.id, dia(dias));
  return { socioId: socio.id, membresiaId: membresia.id };
}

function ponerVencimiento(membresiaId: string, vencimiento: FechaISO) {
  return migrador.prisma.membresia.update({
    where: { id: membresiaId },
    // El inicio se mueve junto: la base exige que el vencimiento sea posterior.
    data: { inicio: fechaADate(sumarDias(vencimiento, -30)), vencimiento: fechaADate(vencimiento) },
  });
}

async function vencimientoDe(membresiaId: string) {
  const membresia = await migrador.prisma.membresia.findUniqueOrThrow({
    where: { id: membresiaId },
  });
  return dateAFecha(membresia.vencimiento);
}

const pedir = (metodo: 'GET' | 'POST', url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

const datosPago = (extra: Record<string, unknown> = {}) => ({
  monto: 25_000,
  medio: 'efectivo',
  fechaPago: hoy,
  ...extra,
});

const pagar = (socioId: string, extra: Record<string, unknown> = {}, token = g.tokenStaff) =>
  pedir('POST', `/v1/socios/${socioId}/pagos`, token, datosPago(extra));

const anular = (pagoId: string, token = g.tokenAdmin) =>
  pedir('POST', `/v1/pagos/${pagoId}/anular`, token, { motivo: 'Se registró por error' });

const historial = async (socioId: string) =>
  (await pedir('GET', `/v1/socios/${socioId}/pagos`, g.tokenStaff)).json<HistorialPagos>();

async function pagoCreado(socioId: string, extra: Record<string, unknown> = {}) {
  const respuesta = await pagar(socioId, extra);
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ pago: Pago; socio: SocioDetalle }>();
}

const mensajeDe = (respuesta: Awaited<ReturnType<typeof pedir>>) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

describe('reenvío del mismo pago (claveEnvio)', () => {
  const cuantos = (membresiaId: string) => migrador.prisma.pago.count({ where: { membresiaId } });

  it('responde 200 con el pago ya registrado, sin extender otra vez ni avisar de nuevo', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const claveEnvio = randomUUID();
    const primero = await pagar(socioId, { claveEnvio });
    const segundo = await pagar(socioId, { claveEnvio });

    expect([primero.statusCode, segundo.statusCode]).toEqual([201, 200]);
    expect(segundo.json<{ pago: Pago }>().pago.id).toBe(primero.json<{ pago: Pago }>().pago.id);
    expect(await cuantos(membresiaId)).toBe(1);
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
    expect(await migrador.prisma.recordatorio.count({ where: { membresiaId } })).toBe(1);
  });

  it('dos envíos simultáneos con la misma clave registran un solo pago', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const claveEnvio = randomUUID();
    const respuestas = await Promise.all([
      pagar(socioId, { claveEnvio }),
      pagar(socioId, { claveEnvio }),
    ]);
    expect(respuestas.map((r) => r.statusCode).sort((a, b) => a - b)).toEqual([200, 201]);
    expect(await cuantos(membresiaId)).toBe(1);
  });

  it('con la misma clave y otros datos, otro socio o un pago anulado responde 409', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const otro = await socioQueVenceEn(10);
    const claveEnvio = randomUUID();
    const { pago } = await pagoCreado(socioId, { claveEnvio });

    expect((await pagar(socioId, { claveEnvio, monto: 1_000 })).statusCode).toBe(409);
    expect((await pagar(otro.socioId, { claveEnvio })).statusCode).toBe(409);
    expect((await anular(pago.id)).statusCode).toBe(200);
    expect((await pagar(socioId, { claveEnvio })).statusCode).toBe(409);
    expect(await cuantos(membresiaId)).toBe(1);
    expect(await cuantos(otro.membresiaId)).toBe(0);
  });

  it('dos claves distintas siguen pidiendo confirmar el pago repetido', async () => {
    const { socioId } = await socioQueVenceEn(10);
    await pagoCreado(socioId, { claveEnvio: randomUUID() });
    expect((await pagar(socioId, { claveEnvio: randomUUID() })).statusCode).toBe(409);
  });
});

describe('registrar un pago', () => {
  it.each([
    { estado: 'al día', vence: 10, nuevo: 40 },
    { estado: 'por vencer', vence: 2, nuevo: 32 },
    { estado: 'el mismo día del vencimiento', vence: 0, nuevo: 30 },
    { estado: 'vencido', vence: -3, nuevo: 30 },
    { estado: 'moroso', vence: -20, nuevo: 30 },
  ])('extiende la membresía: $estado', async ({ vence, nuevo }) => {
    const { socioId, membresiaId } = await socioQueVenceEn(vence);
    const { pago, socio } = await pagoCreado(socioId);

    expect(pago).toMatchObject({
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: hoy,
      referencia: null,
      vencimientoAnterior: dia(vence),
      vencimientoNuevo: dia(nuevo),
      anulado: false,
      motivoAnulacion: null,
      anuladoEn: null,
      registradoPor: { id: g.staff.id, nombre: g.staff.nombre },
    });
    expect(socio).toMatchObject({
      id: socioId,
      vencimiento: dia(nuevo),
      estadoCobranza: 'al_dia',
      membresia: { id: membresiaId, vencimiento: dia(nuevo) },
    });
    expect(await vencimientoDe(membresiaId)).toBe(dia(nuevo));
  });

  it('evalúa la vigencia en la fecha del pago, no hoy', async () => {
    const { socioId } = await socioQueVenceEn(-2);
    const { pago } = await pagoCreado(socioId, { fechaPago: dia(-3) });
    expect(pago.vencimientoNuevo).toBe(dia(28));
  });

  it('guarda el vencimiento anterior y el nuevo, y audita', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(5);
    const { pago } = await pagoCreado(socioId, {
      monto: 20_000,
      medio: 'transferencia',
      referencia: ' TRX-123 ',
    });

    const guardado = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } });
    expect(guardado).toMatchObject({
      gimnasioId: g.gimnasio.id,
      membresiaId,
      monto: 20_000,
      referencia: 'TRX-123',
      registradoPorId: g.staff.id,
      vencimientoAnterior: fechaADate(dia(5)),
      vencimientoNuevo: fechaADate(dia(35)),
    });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR, entidadId: pago.id },
    });
    expect(auditoria).toMatchObject({
      gimnasioId: g.gimnasio.id,
      usuarioId: g.staff.id,
      entidad: 'pago',
      datos: {
        socioId,
        membresiaId,
        monto: 20_000,
        vencimiento: { antes: dia(5), despues: dia(35) },
      },
    });
  });

  it('dos pagos en paralelo quedan encadenados', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    // Se retiene la membresía mientras llegan las dos solicitudes, para que compitan sí o sí.
    const { enCurso } = await migrador.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM membresias WHERE id = ${membresiaId}::uuid FOR UPDATE`;
        // Las dos van confirmadas: tienen la misma fecha y no se sabe cuál llega segunda.
        const solicitudes = Promise.all([pagar(socioId, REPETIDO), pagar(socioId, REPETIDO)]);
        await new Promise((listo) => setTimeout(listo, 500));
        // Envuelta en un objeto: devolver la promesa haría esperar antes de soltar el bloqueo.
        return { enCurso: solicitudes };
      },
      { timeout: 10_000 },
    );

    expect((await enCurso).map((r) => r.statusCode)).toEqual([201, 201]);
    const pagos = await migrador.prisma.pago.findMany({
      where: { membresiaId },
      orderBy: { id: 'asc' },
    });
    expect(
      pagos.map((p) => [dateAFecha(p.vencimientoAnterior), dateAFecha(p.vencimientoNuevo)]),
    ).toEqual([
      [dia(10), dia(40)],
      [dia(40), dia(70)],
    ]);
    expect(await vencimientoDe(membresiaId)).toBe(dia(70));
  });

  it('rechaza el monto 0 y las fechas no permitidas, sin guardar nada', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const sinMonto = await pagar(socioId, { monto: 0 });
    expect(sinMonto.statusCode).toBe(400);
    expect(sinMonto.json()).toMatchObject({ error: { detalles: [{ campo: 'monto' }] } });

    for (const [fechaPago, mensaje] of [
      [dia(1), 'La fecha de pago no puede ser futura.'],
      [dia(-8), 'La fecha de pago no puede ser de hace más de 7 días.'],
    ]) {
      const respuesta = await pagar(socioId, { fechaPago });
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json()).toMatchObject({
        error: { codigo: CODIGOS_ERROR.VALIDACION, detalles: [{ campo: 'fechaPago', mensaje }] },
      });
    }
    expect(await migrador.prisma.pago.count({ where: { membresiaId } })).toBe(0);
    expect(await vencimientoDe(membresiaId)).toBe(dia(10));
  });

  it('rechaza una fecha anterior al último pago válido; uno anulado no cuenta', async () => {
    const { socioId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId);
    const anterior = await pagar(socioId, { fechaPago: dia(-1) });
    expect(anterior.statusCode).toBe(400);
    expect(anterior.json()).toMatchObject({
      error: {
        detalles: [
          { mensaje: 'La fecha de pago no puede ser anterior al último pago registrado.' },
        ],
      },
    });
    expect((await anular(pago.id)).statusCode).toBe(200);
    expect((await pagar(socioId, { fechaPago: dia(-1) })).statusCode).toBe(201);
  });

  it('un socio sin plan vigente da 409 y uno inexistente 404', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    await migrador.prisma.membresia.update({
      where: { id: membresiaId },
      data: { estado: 'terminada' },
    });
    const respuesta = await pagar(socioId);
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Este socio no tiene un plan vigente al que sumar el pago');
    expect((await pagar('01900000-0000-7000-8000-000000000000')).statusCode).toBe(404);
  });

  it('no acepta un gimnasio en el body', async () => {
    const { socioId } = await socioQueVenceEn(10);
    expect((await pagar(socioId, { gimnasioId: g.gimnasio.id })).statusCode).toBe(400);
  });
});

describe('aviso de pago con la misma fecha', () => {
  const avisoDe = (monto: number) =>
    `Ya hay un pago de ${formatearPesos(monto)} con fecha ${formatearFecha(hoy)}. ` +
    'Si es otro pago distinto, confirma para registrarlo.';

  const auditoriaDe = (pagoId: string) =>
    migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR, entidadId: pagoId },
    });

  it('responde 409 con el pago existente y no registra nada', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    await pagoCreado(socioId);

    for (const extra of [{}, { confirmarPagoRepetido: false }]) {
      // Otro monto y otro medio: basta con que coincida la fecha.
      const respuesta = await pagar(socioId, { monto: 20_000, medio: 'tarjeta', ...extra });
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json()).toMatchObject({
        error: { codigo: CODIGOS_ERROR.PAGO_REPETIDO, mensaje: avisoDe(25_000) },
      });
    }
    expect(await migrador.prisma.pago.count({ where: { membresiaId } })).toBe(1);
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
  });

  it('confirmado se registra, y la auditoría lo anota', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago: primero } = await pagoCreado(socioId);
    const { pago: segundo } = await pagoCreado(socioId, REPETIDO);

    expect(await vencimientoDe(membresiaId)).toBe(dia(70));
    expect((await auditoriaDe(segundo.id)).datos).toMatchObject({ confirmadoComoRepetido: true });
    expect((await auditoriaDe(primero.id)).datos).not.toHaveProperty('confirmadoComoRepetido');
  });

  it('confirmar sin que haya otro pago no deja la anotación', async () => {
    const { socioId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId, REPETIDO);
    expect((await auditoriaDe(pago.id)).datos).not.toHaveProperty('confirmadoComoRepetido');
  });

  it('un pago anulado no cuenta', async () => {
    const { socioId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId);
    expect((await anular(pago.id)).statusCode).toBe(200);
    expect((await pagar(socioId)).statusCode).toBe(201);
  });

  it('cuenta los pagos de una membresía anterior del mismo socio', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    await pagoCreado(socioId);
    await migrador.prisma.membresia.update({
      where: { id: membresiaId },
      data: { estado: 'terminada' },
    });
    const nueva = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });

    const respuesta = await pagar(socioId);
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(avisoDe(25_000));
    expect(await migrador.prisma.pago.count({ where: { membresiaId: nueva.id } })).toBe(0);
  });

  it('dos envíos iguales a la vez: un pago y un aviso', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    // Se retiene la membresía mientras llegan las dos solicitudes, para que compitan sí o sí.
    const { enCurso } = await migrador.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM membresias WHERE id = ${membresiaId}::uuid FOR UPDATE`;
        const solicitudes = Promise.all([pagar(socioId), pagar(socioId)]);
        await new Promise((listo) => setTimeout(listo, 500));
        return { enCurso: solicitudes };
      },
      { timeout: 10_000 },
    );

    expect((await enCurso).map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(await migrador.prisma.pago.count({ where: { membresiaId } })).toBe(1);
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
  });
});

describe('historial de pagos', () => {
  it('lista del más nuevo al más antiguo y marca el único anulable', async () => {
    const { socioId } = await socioQueVenceEn(10);
    expect(await historial(socioId)).toEqual({ pagos: [], idAnulable: null });

    const { pago: primero } = await pagoCreado(socioId);
    const { pago: segundo } = await pagoCreado(socioId, REPETIDO);
    const antes = await historial(socioId);
    expect(antes.pagos.map((p) => p.id)).toEqual([segundo.id, primero.id]);
    expect(antes.idAnulable).toBe(segundo.id);

    await anular(segundo.id);
    const despues = await historial(socioId);
    expect(despues.pagos.map((p) => [p.id, p.anulado])).toEqual([
      [segundo.id, true],
      [primero.id, false],
    ]);
    expect(despues.idAnulable).toBe(primero.id);
  });
});

describe('anular un pago', () => {
  it('anular el último restaura el vencimiento y queda auditado', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(-20);
    const { pago } = await pagoCreado(socioId);

    const respuesta = await anular(pago.id);
    expect(respuesta.statusCode).toBe(200);
    const cuerpo = respuesta.json<{ pago: Pago; socio: SocioDetalle }>();
    expect(cuerpo.pago).toMatchObject({
      id: pago.id,
      anulado: true,
      motivoAnulacion: 'Se registró por error',
    });
    expect(cuerpo.pago.anuladoEn).not.toBeNull();
    expect(cuerpo.socio).toMatchObject({
      id: socioId,
      vencimiento: dia(-20),
      estadoCobranza: 'moroso',
    });
    expect(await vencimientoDe(membresiaId)).toBe(dia(-20));

    const guardado = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } });
    expect(guardado.anuladoPorId).toBe(g.admin.id);
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.PAGO_ANULAR, entidadId: pago.id },
    });
    expect(auditoria).toMatchObject({
      gimnasioId: g.gimnasio.id,
      usuarioId: g.admin.id,
      entidad: 'pago',
      datos: {
        motivo: 'Se registró por error',
        anulado: { antes: false, despues: true },
        vencimiento: { antes: dia(30), despues: dia(-20) },
      },
    });
  });

  it('solo en orden: anular uno anterior da 409 con la fecha del posterior', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago: a } = await pagoCreado(socioId, { fechaPago: dia(-2) });
    const { pago: b } = await pagoCreado(socioId, { fechaPago: dia(-1) });

    const rechazado = await anular(a.id);
    expect(rechazado.statusCode).toBe(409);
    expect(mensajeDe(rechazado)).toBe(
      `Primero anula el pago del ${formatearFecha(dia(-1))}, que es posterior`,
    );
    expect(await vencimientoDe(membresiaId)).toBe(dia(70));

    expect((await anular(b.id)).statusCode).toBe(200);
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
    expect((await anular(a.id)).statusCode).toBe(200);
    expect(await vencimientoDe(membresiaId)).toBe(dia(10));
  });

  it('si el vencimiento cambió después del pago, da 409 y no toca nada', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId);
    await ponerVencimiento(membresiaId, dia(55));

    const respuesta = await anular(pago.id);
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(
      'El vencimiento cambió después de este pago; no se puede anular',
    );
    expect(await vencimientoDe(membresiaId)).toBe(dia(55));
    const guardado = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } });
    expect(guardado.anulado).toBe(false);
  });

  it('anular dos veces da 409, también si llegan a la vez', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId);

    const respuestas = await Promise.all([anular(pago.id), anular(pago.id)]);
    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const otraVez = await anular(pago.id);
    expect(otraVez.statusCode).toBe(409);
    expect(mensajeDe(otraVez)).toBe('Este pago ya está anulado');
    expect(await vencimientoDe(membresiaId)).toBe(dia(10));
    expect(
      await migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.PAGO_ANULAR, entidadId: pago.id },
      }),
    ).toBe(1);
  });

  it('exige un motivo; entrenador no puede anular', async () => {
    const { socioId } = await socioQueVenceEn(10);
    const { pago } = await pagoCreado(socioId);
    expect((await anular(pago.id, g.tokenStaff)).statusCode).toBe(403);
    expect(
      (await pedir('POST', `/v1/pagos/${pago.id}/anular`, g.tokenAdmin, { motivo: 'no' }))
        .statusCode,
    ).toBe(400);
    expect((await historial(socioId)).pagos[0]?.anulado).toBe(false);
  });
});

describe('aislamiento entre gimnasios', () => {
  it('A no registra, no ve ni anula pagos de B', async () => {
    const b = await gimnasioConSesiones();
    const { socioId, membresiaId } = await socioQueVenceEn(10, b);
    const creado = await pagar(socioId, {}, b.tokenAdmin);
    expect(creado.statusCode).toBe(201);
    const { pago } = creado.json<{ pago: Pago }>();

    expect((await pagar(socioId, {}, g.tokenAdmin)).statusCode).toBe(404);
    expect((await pedir('GET', `/v1/socios/${socioId}/pagos`, g.tokenAdmin)).statusCode).toBe(404);
    expect((await anular(pago.id, g.tokenAdmin)).statusCode).toBe(404);

    expect(await migrador.prisma.pago.findMany({ where: { membresiaId } })).toMatchObject([
      { id: pago.id, anulado: false },
    ]);
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
  });
});

describe('pago en línea: sin usuario que lo registre', () => {
  const datosEnLinea = (medio: 'link' | 'efectivo') => ({
    monto: 25_000,
    medio,
    fechaPago: hoy,
    referencia: null,
    periodos: 1,
    confirmarPagoRepetido: false,
  });

  const registrarSinUsuario = (socioId: string, medio: 'link' | 'efectivo' = 'link') =>
    enContexto(app.prisma, contextoDeSistema(g.gimnasio.id), (tx) =>
      registrarPago(tx, {
        socioId,
        usuarioId: null,
        gimnasioId: g.gimnasio.id,
        datos: datosEnLinea(medio),
      }),
    );

  it('registrarPago con usuarioId null y medio link mueve el vencimiento, deja el aviso pago_recibido y audita con usuarioId null', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago, avisoId } = await registrarSinUsuario(socioId);

    expect(pago).toMatchObject({ medio: 'link', registradoPor: null, vencimientoNuevo: dia(40) });
    expect(await vencimientoDe(membresiaId)).toBe(dia(40));
    const guardado = await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } });
    expect(guardado.registradoPorId).toBeNull();
    const aviso = await migrador.prisma.recordatorio.findUniqueOrThrow({
      where: { id: avisoId ?? '' },
    });
    expect(aviso).toMatchObject({
      tipo: 'pago_recibido',
      estado: 'pendiente',
      claveIdempotencia: clavePagoRecibido(pago.id),
    });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR, entidadId: pago.id },
    });
    expect(auditoria).toMatchObject({
      gimnasioId: g.gimnasio.id,
      usuarioId: null,
      entidad: 'pago',
      datos: { socioId, membresiaId, monto: 25_000, medio: 'link' },
    });
  });

  it('sin usuario solo se registra un pago con medio link: con otro es un error de programación', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    await expect(registrarSinUsuario(socioId, 'efectivo')).rejects.toBeInstanceOf(TypeError);
    expect(await migrador.prisma.pago.count({ where: { membresiaId } })).toBe(0);
    expect(await vencimientoDe(membresiaId)).toBe(dia(10));
  });

  it('el historial muestra registradoPor null', async () => {
    const { socioId } = await socioQueVenceEn(10);
    const { pago } = await registrarSinUsuario(socioId);
    const { pagos } = await historial(socioId);
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({ id: pago.id, medio: 'link', registradoPor: null });
  });

  it('un pago en línea sin usuario se puede anular', async () => {
    const { socioId, membresiaId } = await socioQueVenceEn(10);
    const { pago } = await registrarSinUsuario(socioId);
    const respuesta = await anular(pago.id);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ pago: Pago }>().pago).toMatchObject({
      anulado: true,
      registradoPor: null,
    });
    expect(await vencimientoDe(membresiaId)).toBe(dia(10));
  });
});
