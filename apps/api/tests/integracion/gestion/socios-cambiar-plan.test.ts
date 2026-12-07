import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  vencimientoInicial,
  type FechaISO,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/** Cambiar el plan y la fecha de inicio desde la ficha (diseño 2026-12-06, entrega 2). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const llamar = (metodo: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

const crearTrimestral = (gimnasioId: string) =>
  migrador.prisma.plan.create({
    data: {
      gimnasioId,
      nombre: `Trimestral ${gimnasioId.slice(-6)}`,
      precio: 60_000,
      duracionDias: 90,
      duracionMeses: 3,
    },
  });
const TRIMESTRAL = { duracionDias: 90, duracionMeses: 3 };

/** Un socio con plan de 30 días que parte hoy, y un plan trimestral al que pasarlo. */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.update({
    where: { id: entrenador.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  return {
    gimnasio,
    admin,
    plan,
    trimestral: await crearTrimestral(gimnasio.id),
    socio,
    membresia,
    inicio: dateAFecha(membresia.inicio),
    vencimiento: dateAFecha(membresia.vencimiento),
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenEntrenador: accessTokenDe(await login(prueba.app, entrenador.email)),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const cambiar = (
  e: Escenario,
  cambios: {
    planId?: string;
    inicio?: FechaISO;
    vencimientoEsperado: FechaISO;
    precioEspecial?: number;
  },
  token = e.token,
) =>
  llamar('PUT', `/v1/socios/${e.socio.id}/membresia`, token, {
    planId: e.plan.id,
    inicio: e.inicio,
    ...cambios,
  });
/** Pasar al trimestral teniendo pagos: el vencimiento no se mueve. */
const aTrimestral = (e: Escenario, vencimiento: FechaISO = e.vencimiento) =>
  cambiar(e, { planId: e.trimestral.id, vencimientoEsperado: vencimiento });

const conPrecioEspecial = (e: Escenario) =>
  migrador.prisma.membresia.update({
    where: { id: e.membresia.id },
    data: { precioEspecial: 20_000, motivoPrecioEspecial: 'Convenio' },
  });

const pagar = (e: Escenario, cambios: object = {}) =>
  llamar('POST', `/v1/socios/${e.socio.id}/pagos`, e.token, {
    monto: e.plan.precio,
    medio: 'efectivo',
    fechaPago: hoyEnChile(),
    ...cambios,
  });
const idDelPago = (r: { json: () => unknown }) => (r.json() as { pago: { id: string } }).pago.id;
const anular = (e: Escenario, pagoId: string) =>
  llamar('POST', `/v1/pagos/${pagoId}/anular`, e.token, { motivo: 'Se registró por error' });

const fila = (e: Escenario) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
const fijarFechas = (e: Escenario, inicio: FechaISO, vencimiento: FechaISO) =>
  migrador.prisma.membresia.update({
    where: { id: e.membresia.id },
    data: { inicio: fechaADate(inicio), vencimiento: fechaADate(vencimiento) },
  });
const ficha = async (e: Escenario) =>
  (await llamar('GET', `/v1/socios/${e.socio.id}`, e.token)).json<{ socio: SocioDetalle }>().socio;

describe('cambiar el plan y la fecha de inicio', () => {
  it('sin pagos: cambia plan e inicio y recalcula el vencimiento', async () => {
    const e = await escenario();
    const inicio = sumarDias(hoyEnChile(), -10);
    const vencimiento = vencimientoInicial(inicio, TRIMESTRAL);

    const r = await cambiar(e, {
      planId: e.trimestral.id,
      inicio,
      vencimientoEsperado: vencimiento,
    });

    expect(r.statusCode).toBe(200);
    expect(r.json<{ socio: SocioDetalle }>().socio.membresia).toMatchObject({
      inicio,
      vencimiento,
      plan: { id: e.trimestral.id },
    });
    await expect(fila(e)).resolves.toMatchObject({
      planId: e.trimestral.id,
      inicio: fechaADate(inicio),
      vencimiento: fechaADate(vencimiento),
      diaPago: diaDe(inicio),
    });
  });

  it('con pagos al día: cambia el plan sin mover el vencimiento', async () => {
    const e = await escenario();
    await pagar(e);
    const vigente = dateAFecha((await fila(e)).vencimiento);

    const r = await aTrimestral(e, vigente);

    expect(r.statusCode).toBe(200);
    await expect(fila(e)).resolves.toMatchObject({
      planId: e.trimestral.id,
      vencimiento: fechaADate(vigente),
      precioEspecial: null,
    });
  });

  it('a un plan que dura lo mismo, el precio especial queda', async () => {
    const e = await escenario();
    await conPrecioEspecial(e);
    const otro = await migrador.prisma.plan.create({
      data: { gimnasioId: e.gimnasio.id, nombre: 'Otro de 30', precio: 40_000, duracionDias: 30 },
    });

    const r = await cambiar(e, { planId: otro.id, vencimientoEsperado: e.vencimiento });

    expect(r.statusCode).toBe(200);
    await expect(fila(e)).resolves.toMatchObject({
      planId: otro.id,
      precioEspecial: 20_000,
      motivoPrecioEspecial: 'Convenio',
    });
  });

  it('a otra duración hay que confirmar el precio especial: sin él, 400 y nada cambia', async () => {
    const e = await escenario();
    await conPrecioEspecial(e);

    const r = await aTrimestral(e, vencimientoInicial(e.inicio, TRIMESTRAL));

    expect(r.statusCode).toBe(400);
    const { error } = r.json<{ error: { detalles: { campo: string; mensaje: string }[] } }>();
    expect(error.detalles).toEqual([
      {
        campo: 'precioEspecial',
        mensaje: 'Este socio tiene precio especial: confírmalo para la nueva duración.',
      },
    ]);
    await expect(fila(e)).resolves.toMatchObject({ planId: e.plan.id, precioEspecial: 20_000 });
  });

  it.each([20_000, 55_000])('a otra duración queda el monto confirmado: %i', async (monto) => {
    const e = await escenario();
    await conPrecioEspecial(e);

    const r = await cambiar(e, {
      planId: e.trimestral.id,
      vencimientoEsperado: vencimientoInicial(e.inicio, TRIMESTRAL),
      precioEspecial: monto,
    });

    expect(r.statusCode).toBe(200);
    await expect(fila(e)).resolves.toMatchObject({
      precioEspecial: monto,
      motivoPrecioEspecial: 'Convenio',
    });
    const [registro] = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.MEMBRESIA_EDITAR },
    });
    expect(registro?.datos).toMatchObject({
      antes: { precioEspecial: 20_000 },
      despues: { precioEspecial: monto },
    });
  });

  it('no se puede poner un precio especial a quien no lo tiene', async () => {
    const e = await escenario();

    const r = await cambiar(e, {
      planId: e.trimestral.id,
      vencimientoEsperado: vencimientoInicial(e.inicio, TRIMESTRAL),
      precioEspecial: 1_000,
    });

    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('Este socio no tiene precio especial. Recarga la página.');
  });

  it('corregir solo el inicio conserva el precio especial', async () => {
    const e = await escenario();
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { precioEspecial: 20_000, motivoPrecioEspecial: 'Convenio' },
    });
    const inicio = sumarDias(e.inicio, -5);

    const r = await cambiar(e, { inicio, vencimientoEsperado: sumarDias(inicio, 30) });

    expect(r.statusCode).toBe(200);
    await expect(fila(e)).resolves.toMatchObject({ precioEspecial: 20_000 });
  });

  it('con pagos y vencida: 409 con el mensaje, y nada cambia', async () => {
    const e = await escenario();
    await pagar(e);
    const vence = sumarDias(hoyEnChile(), -10);
    await fijarFechas(e, sumarDias(vence, -30), vence);

    const r = await cambiar(e, {
      planId: e.trimestral.id,
      inicio: sumarDias(vence, -30),
      vencimientoEsperado: vence,
    });

    expect(r.statusCode).toBe(409);
    expect(r.body).toContain(
      'Primero registra el pago de lo atrasado; después se puede cambiar el plan.',
    );
    await expect(fila(e)).resolves.toMatchObject({ planId: e.plan.id });
  });

  it('congelada: 409', async () => {
    const e = await escenario();
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: {
        estado: 'congelada',
        congeladaDesde: fechaADate(hoyEnChile()),
        motivoCongelamiento: 'Viaje',
      },
    });

    const r = await aTrimestral(e);

    expect(r.statusCode).toBe(409);
    expect(r.body).toContain('La membresía está congelada.');
  });

  it.each([
    ['sin cambios', 0, 'planId', 'No hay cambios para guardar.'],
    ['inicio después del vencimiento', 40, 'inicio', 'La fecha de inicio no puede ser posterior'],
  ])('%s: 400 en su campo', async (_caso, dias, campo, mensaje) => {
    const e = await escenario();
    await pagar(e);
    const vigente = dateAFecha((await fila(e)).vencimiento);

    const r = await cambiar(e, {
      inicio: sumarDias(e.inicio, dias * 2),
      vencimientoEsperado: vigente,
    });

    expect(r.statusCode).toBe(400);
    const { error } = r.json<{ error: { detalles: { campo: string; mensaje: string }[] } }>();
    expect(error.detalles[0]?.campo).toBe(campo);
    expect(error.detalles[0]?.mensaje).toContain(mensaje);
  });

  it('el entrenador recibe 403', async () => {
    const e = await escenario();
    const r = await cambiar(
      e,
      { planId: e.trimestral.id, vencimientoEsperado: e.vencimiento },
      e.tokenEntrenador,
    );
    expect(r.statusCode).toBe(403);
  });

  it('otro gimnasio recibe 404', async () => {
    const e = await escenario();
    const otro = await escenario();

    const r = await cambiar(
      e,
      { planId: otro.plan.id, vencimientoEsperado: e.vencimiento },
      otro.token,
    );

    expect(r.statusCode).toBe(404);
    expect(r.body).toContain('No encontramos ese socio.');
  });

  it('un plan inactivo o de otro gimnasio no se puede elegir', async () => {
    const e = await escenario();
    const otro = await escenario();
    await migrador.prisma.plan.update({ where: { id: e.trimestral.id }, data: { activo: false } });

    for (const planId of [e.trimestral.id, otro.plan.id]) {
      const r = await cambiar(e, { planId, vencimientoEsperado: e.vencimiento });
      expect(r.statusCode).toBe(400);
      expect(r.body).toContain('Elige un plan activo.');
    }
  });

  it('con el plan vigente desactivado se puede corregir solo el inicio', async () => {
    const e = await escenario();
    await migrador.prisma.plan.update({ where: { id: e.plan.id }, data: { activo: false } });
    const inicio = sumarDias(e.inicio, -3);

    const r = await cambiar(e, { inicio, vencimientoEsperado: sumarDias(inicio, 30) });

    expect(r.statusCode).toBe(200);
  });

  it('si el vencimiento esperado no coincide: 409', async () => {
    const e = await escenario();

    const r = await cambiar(e, {
      planId: e.trimestral.id,
      vencimientoEsperado: sumarDias(e.vencimiento, 1),
    });

    expect(r.statusCode).toBe(409);
    expect(r.body).toContain(
      'El nuevo vencimiento no es el que muestra tu pantalla. Recarga la página y revisa antes de guardar.',
    );
    await expect(fila(e)).resolves.toMatchObject({ planId: e.plan.id });
  });

  it('queda auditado con antes y después', async () => {
    const e = await escenario();
    const vencimiento = vencimientoInicial(e.inicio, TRIMESTRAL);

    await cambiar(e, { planId: e.trimestral.id, vencimientoEsperado: vencimiento });

    const [registro] = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.MEMBRESIA_EDITAR },
    });
    expect(registro).toMatchObject({
      usuarioId: e.admin.id,
      entidad: 'membresia',
      entidadId: e.membresia.id,
      datos: {
        socioId: e.socio.id,
        antes: { planId: e.plan.id, inicio: e.inicio, vencimiento: e.vencimiento },
        despues: { planId: e.trimestral.id, inicio: e.inicio, vencimiento },
      },
    });
  });

  it('anular el último pago después del cambio devuelve el vencimiento anterior', async () => {
    const e = await escenario();
    const pagoId = idDelPago(await pagar(e));
    await aTrimestral(e, dateAFecha((await fila(e)).vencimiento));

    const r = await anular(e, pagoId);

    expect(r.statusCode).toBe(200);
    await expect(fila(e)).resolves.toMatchObject({
      planId: e.trimestral.id,
      vencimiento: fechaADate(e.vencimiento),
    });
  });

  it('un pago calculado con el plan anterior recibe 409', async () => {
    const e = await escenario();
    await aTrimestral(e, vencimientoInicial(e.inicio, TRIMESTRAL));
    await fijarFechas(e, e.inicio, e.vencimiento);

    const r = await pagar(e, { vencimientoEsperado: sumarDias(e.vencimiento, 30) });

    expect(r.statusCode).toBe(409);
  });

  it.each([
    ['y dura distinto', 90],
    ['aunque dure lo mismo', 30],
  ])('un cobro preparado con otro plan por días recibe 409 (%s)', async (_caso, duracionDias) => {
    const e = await escenario();
    const otro = await migrador.prisma.plan.create({
      data: { gimnasioId: e.gimnasio.id, nombre: 'Otro por días', precio: 40_000, duracionDias },
    });
    const vencimiento = sumarDias(e.inicio, duracionDias);
    await cambiar(e, { planId: otro.id, vencimientoEsperado: vencimiento });

    const viejo = await pagar(e, { planEsperadoId: e.plan.id });

    expect(viejo.statusCode).toBe(409);
    expect(viejo.body).toContain('El plan del socio cambió. Revisa los datos antes de cobrar.');
    await expect(fila(e)).resolves.toMatchObject({ vencimiento: fechaADate(vencimiento) });
    expect((await pagar(e, { planEsperadoId: otro.id })).statusCode).toBe(201);
  });

  it('reenviar un pago ya registrado responde igual aunque después cambie el plan', async () => {
    const e = await escenario();
    const envio = { planEsperadoId: e.plan.id, claveEnvio: randomUUID() };
    const pagoId = idDelPago(await pagar(e, envio));
    await aTrimestral(e, dateAFecha((await fila(e)).vencimiento));

    const reenvio = await pagar(e, envio);

    expect(reenvio.statusCode).toBe(200);
    expect(idDelPago(reenvio)).toBe(pagoId);
  });

  it('la ficha dice si la membresía tiene pagos', async () => {
    const e = await escenario();
    expect((await ficha(e)).membresia?.tienePagos).toBe(false);

    const pagoId = idDelPago(await pagar(e));
    expect((await ficha(e)).membresia?.tienePagos).toBe(true);

    await anular(e, pagoId);
    expect((await ficha(e)).membresia?.tienePagos).toBe(false);
  });
});

describe('las solicitudes de precio especial del plan anterior', () => {
  const pedirPrecio = async (e: Escenario) =>
    (
      await llamar('POST', '/v1/solicitudes', e.tokenEntrenador, {
        tipo: 'precio_especial',
        socioId: e.socio.id,
        monto: 18_000,
        motivo: 'Convenio',
      })
    ).json<{ solicitud: { id: string } }>().solicitud.id;
  const aprobar = (e: Escenario, id: string) =>
    llamar('POST', `/v1/solicitudes/${id}/resolver`, e.token, { decision: 'aprobar' });
  const solicitudEn = (id: string) =>
    migrador.prisma.solicitudAprobacion.findUniqueOrThrow({ where: { id } });

  it('queda no aplicable, y no muestra el plan nuevo como si fuera el pedido', async () => {
    const e = await escenario();
    const id = await pedirPrecio(e);
    await aTrimestral(e, vencimientoInicial(e.inicio, TRIMESTRAL));

    const lista = (await llamar('GET', '/v1/solicitudes?estado=pendientes', e.token)).json<{
      solicitudes: { id: string; detalle: unknown }[];
    }>();
    expect(lista.solicitudes.find((s) => s.id === id)?.detalle).toEqual({
      clase: 'precio',
      nuevo: 18_000,
      plan: null,
      actual: null,
    });

    expect((await aprobar(e, id)).statusCode).toBe(200);
    await expect(solicitudEn(id)).resolves.toMatchObject({ estado: 'no_aplicable' });
    await expect(fila(e)).resolves.toMatchObject({ precioEspecial: null });
  });

  it('una pedida antes (sin plan guardado) no se aplica si la membresía ya se editó', async () => {
    const e = await escenario();
    const id = await pedirPrecio(e);
    await migrador.prisma.solicitudAprobacion.update({
      where: { id },
      data: { datos: { monto: 18_000, membresiaId: e.membresia.id } },
    });
    await aTrimestral(e, vencimientoInicial(e.inicio, TRIMESTRAL));

    await aprobar(e, id);

    await expect(solicitudEn(id)).resolves.toMatchObject({ estado: 'no_aplicable' });
    await expect(fila(e)).resolves.toMatchObject({ precioEspecial: null });
  });

  it('una pedida antes de este cambio (sin plan guardado) se aprueba igual', async () => {
    const e = await escenario();
    const id = await pedirPrecio(e);
    await migrador.prisma.solicitudAprobacion.update({
      where: { id },
      data: { datos: { monto: 18_000, membresiaId: e.membresia.id } },
    });

    await aprobar(e, id);

    await expect(solicitudEn(id)).resolves.toMatchObject({ estado: 'aprobada' });
    await expect(fila(e)).resolves.toMatchObject({ precioEspecial: 18_000 });
  });
});
