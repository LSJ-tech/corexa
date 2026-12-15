import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaOpcional,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type PagoSuscripcion,
  type ResumenPlataforma,
  type Suscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import {
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * El superadmin confirma o rechaza la solicitud de un gimnasio para pasar al plan Pro, y anular
 * el pago que lo trajo devuelve el plan y el precio de antes. Las solicitudes se crean directo en
 * la base (el monto ya viene calculado por la API de "Mi suscripción", que prueba su propio
 * archivo) y los planes Básico y Pro son de este archivo, sin depender de otros tests.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;
let superadminId: string;
let tokenAdmin: string;
let basicoId: string;
let proId: string;
let otroId: string;

const hoy = hoyEnChile();
const dias = (n: number): FechaISO => sumarDias(hoy, n);
const PRECIO_BASICO = 39_990;
const PRECIO_PRO = 59_990;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadminId = superadmin.id;
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  tokenAdmin = accessTokenDe(await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()));
  const sufijo = randomUUID().slice(0, 8);
  const crear = (nombre: string, precioMensual: number, funciones: string[]) =>
    migrador.prisma.planComercial
      .create({ data: { nombre: `${nombre} ${sufijo}`, precioMensual, funciones } })
      .then((plan) => plan.id);
  basicoId = await crear('Básico', PRECIO_BASICO, []);
  proId = await crear('Pro', PRECIO_PRO, ['cobro_en_linea']);
  otroId = await crear('Otro', 25_000, []);
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const pedir = (metodo: 'GET' | 'POST' | 'PUT', url: string, payload?: object, t = token) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(t), ...(payload ? { payload } : {}) });

interface OpcionesEscenario {
  /** Días que le quedan pagados desde hoy (negativo: vencida); nulo: sin pagos. */
  diasPagados?: number | null;
  diasDePrueba?: number;
  precioMensual?: number;
  tipo?: 'diferencia' | 'mensualidad' | 'sin_cobro';
  monto?: number;
}

/** Un gimnasio en Básico con una solicitud pendiente de pasar al Pro, ya calculada. */
async function escenario(opciones: OpcionesEscenario = {}) {
  const diasPagados = opciones.diasPagados === undefined ? 15 : opciones.diasPagados;
  const precioMensual = opciones.precioMensual ?? PRECIO_BASICO;
  const tipo = opciones.tipo ?? 'diferencia';
  const monto =
    opciones.monto ?? (tipo === 'diferencia' ? 10_000 : tipo === 'mensualidad' ? PRECIO_PRO : 0);
  const vigenteHasta = diasPagados === null ? null : dias(diasPagados);
  const gimnasio = await crearGimnasio(migrador.prisma);
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  await migrador.prisma.suscripcion.create({
    data: {
      gimnasioId: gimnasio.id,
      planId: basicoId,
      precioMensual,
      diaCobro: diaDe(hoy),
      pruebaHasta:
        opciones.diasDePrueba === undefined ? null : fechaADate(dias(opciones.diasDePrueba)),
      vigenteHasta: vigenteHasta === null ? null : fechaADate(vigenteHasta),
    },
  });
  const solicitud = await migrador.prisma.solicitudPlan.create({
    data: {
      gimnasioId: gimnasio.id,
      planPedidoId: proId,
      tipo,
      monto,
      meses: tipo === 'mensualidad' ? 1 : 0,
      dias: tipo === 'diferencia' ? 15 : 0,
      fechaPago: monto > 0 ? fechaADate(hoy) : null,
      referencia: monto > 0 ? 'OP-123' : null,
      planAnteriorId: basicoId,
      precioAnterior: precioMensual,
      vigenteHastaAlPedir: vigenteHasta === null ? null : fechaADate(vigenteHasta),
      pedidoPorId: admin.id,
    },
  });
  return { gimnasio, admin, solicitud, vigenteHasta };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

const datosConfirmar = (cambios: object = {}) => ({
  monto: 10_000,
  precioMensual: PRECIO_PRO,
  motivoPrecio: null,
  documento: null,
  ...cambios,
});

const urlSolicitud = (e: Escenario, accion: 'confirmar' | 'rechazar') =>
  `/v1/plataforma/gimnasios/${e.gimnasio.id}/solicitudes-plan/${e.solicitud.id}/${accion}`;
const confirmar = (e: Escenario, cambios: object = datosConfirmar(), t = token) =>
  pedir('POST', urlSolicitud(e, 'confirmar'), cambios, t);
const rechazar = (
  e: Escenario,
  cuerpo: object = { motivo: 'No vimos la transferencia.' },
  t = token,
) => pedir('POST', urlSolicitud(e, 'rechazar'), cuerpo, t);

const estadoDeLaSolicitud = (e: Escenario) =>
  migrador.prisma.solicitudPlan.findUniqueOrThrow({ where: { id: e.solicitud.id } });
const suscripcionEnBase = (e: Escenario) =>
  migrador.prisma.suscripcion.findUniqueOrThrow({ where: { gimnasioId: e.gimnasio.id } });
const pagosEnBase = (e: Escenario) =>
  migrador.prisma.pagoSuscripcion.findMany({
    where: { gimnasioId: e.gimnasio.id },
    orderBy: [{ creadoEn: 'asc' }, { id: 'asc' }],
  });
/** El único pago del gimnasio. */
async function elPago(e: Escenario) {
  const pagos = await pagosEnBase(e);
  expect(pagos).toHaveLength(1);
  const [pago] = pagos;
  if (pago === undefined) throw new Error('Falta el pago.');
  return pago;
}
const auditoria = (e: Escenario, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: e.gimnasio.id, accion } });
const mensajeDe = (respuesta: Awaited<ReturnType<typeof pedir>>) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

/** La solicitud sigue pendiente y no se escribió ni un pago ni un cambio de plan. */
async function expectNadaEscrito(e: Escenario, plan = basicoId, precio = PRECIO_BASICO) {
  expect((await estadoDeLaSolicitud(e)).estado).toBe('pendiente');
  expect((await estadoDeLaSolicitud(e)).pagoId).toBeNull();
  const suscripcion = await suscripcionEnBase(e);
  expect(suscripcion.planId).toBe(plan);
  expect(suscripcion.precioMensual).toBe(precio);
  expect(await auditoria(e, ACCIONES_AUDITORIA.SOLICITUD_PLAN_CONFIRMAR)).toHaveLength(0);
}

describe('confirmar la solicitud del Pro', () => {
  it('confirmar una diferencia cambia plan y precio, registra un pago cambio_plan de 10_000 y no mueve la vigencia', async () => {
    const e = await escenario();
    const respuesta = await confirmar(e, datosConfirmar({ documento: 'Boleta 15' }));
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { suscripcion } = respuesta.json<{ suscripcion: Suscripcion }>();
    expect(suscripcion.plan.id).toBe(proId);
    expect(suscripcion.precioMensual).toBe(PRECIO_PRO);
    expect(suscripcion.vigenteHasta).toBe(e.vigenteHasta);

    const pago = await elPago(e);
    expect(pago).toMatchObject({
      tipo: 'cambio_plan',
      monto: 10_000,
      meses: 0,
      referencia: 'OP-123',
      documento: 'Boleta 15',
      planAnteriorId: basicoId,
      precioAnterior: PRECIO_BASICO,
      diaCobroAnterior: diaDe(hoy),
      registradoPorId: superadminId,
    });
    expect(dateAFecha(pago.fechaPago)).toBe(hoy);
    expect(dateAFecha(pago.vigenteHasta)).toBe(e.vigenteHasta);
    expect(fechaOpcional(pago.vencimientoAnterior)).toBe(e.vigenteHasta);

    const solicitud = await estadoDeLaSolicitud(e);
    expect(solicitud).toMatchObject({ estado: 'confirmada', pagoId: pago.id });
    expect(solicitud.resueltoPorId).toBe(superadminId);
    expect(solicitud.resueltoEn).not.toBeNull();

    const [registro] = await auditoria(e, ACCIONES_AUDITORIA.SOLICITUD_PLAN_CONFIRMAR);
    expect(registro?.entidadId).toBe(e.solicitud.id);
    expect(registro?.datos).toMatchObject({
      precioMensual: { antes: PRECIO_BASICO, despues: PRECIO_PRO },
      monto: 10_000,
      pagoId: pago.id,
    });
  });

  it('confirmar en vencida registra una mensualidad a precio Pro que extiende la vigencia', async () => {
    const e = await escenario({ diasPagados: -10, tipo: 'mensualidad' });
    const respuesta = await confirmar(e, datosConfirmar({ monto: PRECIO_PRO }));
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { suscripcion } = respuesta.json<{ suscripcion: Suscripcion }>();
    expect(suscripcion.plan.id).toBe(proId);
    expect(suscripcion.precioMensual).toBe(PRECIO_PRO);
    expect((suscripcion.vigenteHasta ?? '') > hoy).toBe(true);
    expect(suscripcion.estado).toBe('activa');

    const pago = await elPago(e);
    expect(pago).toMatchObject({
      tipo: 'mensualidad',
      monto: PRECIO_PRO,
      meses: 1,
      planAnteriorId: basicoId,
      precioAnterior: PRECIO_BASICO,
    });
    expect(dateAFecha(pago.vigenteHasta)).toBe(suscripcion.vigenteHasta);
    expect(fechaOpcional(pago.vencimientoAnterior)).toBe(e.vigenteHasta);
    expect((await estadoDeLaSolicitud(e)).pagoId).toBe(pago.id);
  });

  it('confirmar con monto 0 cambia el plan sin registrar pago', async () => {
    // Precio especial mayor que el Pro: la diferencia no es positiva y no hay transferencia.
    const especial = await escenario({ precioMensual: 65_000, monto: 0 });
    const respuesta = await confirmar(
      especial,
      datosConfirmar({ monto: 0, precioMensual: 65_000, motivoPrecio: 'Precio acordado' }),
    );
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await pagosEnBase(especial)).toHaveLength(0);
    expect(await estadoDeLaSolicitud(especial)).toMatchObject({
      estado: 'confirmada',
      pagoId: null,
    });
    expect(await suscripcionEnBase(especial)).toMatchObject({
      planId: proId,
      precioMensual: 65_000,
      motivoPrecio: 'Precio acordado',
    });

    // En prueba tampoco paga: sin cobro, y no se acepta un monto.
    const enPrueba = await escenario({ diasPagados: null, diasDePrueba: 10, tipo: 'sin_cobro' });
    const conMonto = await confirmar(enPrueba, datosConfirmar({ monto: 5_000 }));
    expect(conMonto.statusCode).toBe(400);
    await expectNadaEscrito(enPrueba);
    const sinMonto = await confirmar(enPrueba, datosConfirmar({ monto: 0 }));
    expect(sinMonto.statusCode, sinMonto.body).toBe(200);
    expect(await pagosEnBase(enPrueba)).toHaveLength(0);
    expect(await estadoDeLaSolicitud(enPrueba)).toMatchObject({
      estado: 'confirmada',
      pagoId: null,
    });
    expect((await suscripcionEnBase(enPrueba)).planId).toBe(proId);
  });

  it('el superadmin puede ajustar monto y precio; un precio distinto del plan exige motivo', async () => {
    const e = await escenario();
    const sinMotivo = await confirmar(e, datosConfirmar({ monto: 9_000, precioMensual: 50_000 }));
    expect(sinMotivo.statusCode).toBe(400);
    expect(sinMotivo.json<{ error: { detalles?: { campo: string }[] } }>().error.detalles).toEqual(
      expect.arrayContaining([expect.objectContaining({ campo: 'motivoPrecio' })]),
    );
    await expectNadaEscrito(e);
    expect(await pagosEnBase(e)).toHaveLength(0);

    const conMotivo = await confirmar(
      e,
      datosConfirmar({
        monto: 9_000,
        precioMensual: 50_000,
        motivoPrecio: 'Descuento por convenio',
      }),
    );
    expect(conMotivo.statusCode, conMotivo.body).toBe(200);
    expect(await suscripcionEnBase(e)).toMatchObject({
      planId: proId,
      precioMensual: 50_000,
      motivoPrecio: 'Descuento por convenio',
    });
    expect(await elPago(e)).toMatchObject({ monto: 9_000, tipo: 'cambio_plan' });
    // La solicitud conserva lo que se calculó al pedir.
    expect((await estadoDeLaSolicitud(e)).monto).toBe(10_000);
  });

  it('con el precio del plan el motivo se descarta', async () => {
    const e = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: e.gimnasio.id },
      data: { motivoPrecio: 'Motivo viejo' },
    });
    const respuesta = await confirmar(e, datosConfirmar({ motivoPrecio: 'Ya no aplica' }));
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect((await suscripcionEnBase(e)).motivoPrecio).toBeNull();
  });

  it('confirmar tras otro pago, otro plan u otro precio responde 409 y no escribe nada', async () => {
    const mensaje =
      'La suscripción de este gimnasio cambió desde que pidió el Pro. Recházala para que lo pida de nuevo.';

    const pagoPosterior = await escenario();
    const pago = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${pagoPosterior.gimnasio.id}/suscripcion/pagos`,
      { meses: 1, monto: null, fechaPago: hoy, referencia: null, documento: null },
    );
    expect(pago.statusCode, pago.body).toBe(201);
    const otraVigencia = (await suscripcionEnBase(pagoPosterior)).vigenteHasta;
    const respuestaPago = await confirmar(pagoPosterior);
    expect(respuestaPago.statusCode).toBe(409);
    expect(mensajeDe(respuestaPago)).toBe(mensaje);
    await expectNadaEscrito(pagoPosterior);
    expect(await pagosEnBase(pagoPosterior)).toHaveLength(1);
    expect((await suscripcionEnBase(pagoPosterior)).vigenteHasta).toEqual(otraVigencia);

    const otroPlan = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: otroPlan.gimnasio.id },
      data: { planId: otroId },
    });
    const respuestaPlan = await confirmar(otroPlan);
    expect(respuestaPlan.statusCode).toBe(409);
    expect(mensajeDe(respuestaPlan)).toBe(mensaje);
    await expectNadaEscrito(otroPlan, otroId);
    expect(await pagosEnBase(otroPlan)).toHaveLength(0);

    const otroPrecio = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: otroPrecio.gimnasio.id },
      data: { precioMensual: 30_000 },
    });
    const respuestaPrecio = await confirmar(otroPrecio);
    expect(respuestaPrecio.statusCode).toBe(409);
    expect(mensajeDe(respuestaPrecio)).toBe(mensaje);
    await expectNadaEscrito(otroPrecio, basicoId, 30_000);
    expect(await pagosEnBase(otroPrecio)).toHaveLength(0);
  });

  it('no confirma si el plan pedido ya no está activo, ni una suscripción cancelada', async () => {
    const e = await escenario();
    const desactivado = await migrador.prisma.planComercial.create({
      data: {
        nombre: `Pro desactivado ${randomUUID().slice(0, 8)}`,
        precioMensual: PRECIO_PRO,
        funciones: ['cobro_en_linea'],
        activo: false,
      },
    });
    await migrador.prisma.solicitudPlan.update({
      where: { id: e.solicitud.id },
      data: { planPedidoId: desactivado.id },
    });
    expect((await confirmar(e)).statusCode).toBe(409);
    await expectNadaEscrito(e);

    const cancelada = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: cancelada.gimnasio.id },
      data: { canceladaEn: new Date(), motivoCancelacion: 'Prueba' },
    });
    expect((await confirmar(cancelada)).statusCode).toBe(409);
    await expectNadaEscrito(cancelada);
    expect(await pagosEnBase(cancelada)).toHaveLength(0);
  });

  it('dos confirmaciones a la vez registran un solo pago', async () => {
    const e = await escenario();
    const respuestas = await Promise.all([confirmar(e), confirmar(e)]);
    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await pagosEnBase(e)).toHaveLength(1);
    expect(await auditoria(e, ACCIONES_AUDITORIA.SOLICITUD_PLAN_CONFIRMAR)).toHaveLength(1);
    expect((await estadoDeLaSolicitud(e)).estado).toBe('confirmada');
  });
});

describe('el cobro automático al confirmar el Pro', () => {
  it('pasar a un plan que no trae cobro automático cancela las suscripciones de cobro del gimnasio', async () => {
    const e = await escenario();
    const plan = await crearPlan(migrador.prisma, e.gimnasio.id);
    const socio = await crearSocio(migrador.prisma, e.gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: e.admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, e.gimnasio.id, socio.id);
    const cobro = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado: 'activa',
    });

    // El Pro de este archivo solo trae `cobro_en_linea`.
    const respuesta = await confirmar(e);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(
      await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id: cobro.id } }),
    ).toMatchObject({ estado: 'cancelada', motivoCancelacion: 'gimnasio', desalineada: true });
  });
});

describe('rechazar y solicitudes ya resueltas', () => {
  it('rechazar exige motivo y lo guarda', async () => {
    const e = await escenario();
    expect((await rechazar(e, {})).statusCode).toBe(400);
    expect((await rechazar(e, { motivo: 'x' })).statusCode).toBe(400);
    expect((await estadoDeLaSolicitud(e)).estado).toBe('pendiente');

    const respuesta = await rechazar(e, { motivo: 'No llegó la transferencia' });
    expect(respuesta.statusCode, respuesta.body).toBe(204);
    expect(await estadoDeLaSolicitud(e)).toMatchObject({
      estado: 'rechazada',
      motivoRechazo: 'No llegó la transferencia',
      pagoId: null,
    });
    expect((await estadoDeLaSolicitud(e)).resueltoPorId).not.toBeNull();
    // No toca la suscripción ni registra pagos.
    expect(await suscripcionEnBase(e)).toMatchObject({
      planId: basicoId,
      precioMensual: PRECIO_BASICO,
    });
    expect(await pagosEnBase(e)).toHaveLength(0);
    const [registro] = await auditoria(e, ACCIONES_AUDITORIA.SOLICITUD_PLAN_RECHAZAR);
    expect(registro?.datos).toMatchObject({ motivo: 'No llegó la transferencia' });
  });

  it('confirmar o rechazar una solicitud ya resuelta responde 409', async () => {
    const confirmada = await escenario();
    expect((await confirmar(confirmada)).statusCode).toBe(200);
    const otraConfirmacion = await confirmar(confirmada);
    expect(otraConfirmacion.statusCode).toBe(409);
    expect(mensajeDe(otraConfirmacion)).toBe('Esa solicitud ya fue resuelta.');
    expect((await rechazar(confirmada)).statusCode).toBe(409);
    expect(await pagosEnBase(confirmada)).toHaveLength(1);

    const rechazada = await escenario();
    expect((await rechazar(rechazada)).statusCode).toBe(204);
    expect((await rechazar(rechazada)).statusCode).toBe(409);
    expect((await confirmar(rechazada)).statusCode).toBe(409);
    expect(await pagosEnBase(rechazada)).toHaveLength(0);
    expect((await suscripcionEnBase(rechazada)).planId).toBe(basicoId);
  });

  it('una solicitud que no existe o es de otro gimnasio responde 404', async () => {
    const e = await escenario();
    const otro = await escenario();
    const ajena = `/v1/plataforma/gimnasios/${otro.gimnasio.id}/solicitudes-plan/${e.solicitud.id}`;
    expect((await pedir('POST', `${ajena}/confirmar`, datosConfirmar())).statusCode).toBe(404);
    expect((await pedir('POST', `${ajena}/rechazar`, { motivo: 'No va' })).statusCode).toBe(404);
    const inexistente = `/v1/plataforma/gimnasios/${e.gimnasio.id}/solicitudes-plan/${randomUUID()}`;
    expect((await pedir('POST', `${inexistente}/confirmar`, datosConfirmar())).statusCode).toBe(
      404,
    );
    expect((await estadoDeLaSolicitud(e)).estado).toBe('pendiente');
  });
});

describe('anular el pago que trajo el Pro', () => {
  const anular = (e: Escenario, pagoId: string) =>
    pedir('POST', `/v1/plataforma/gimnasios/${e.gimnasio.id}/suscripcion/pagos/${pagoId}/anular`, {
      motivo: 'Se confirmó por error',
    });

  it('anular el pago cambio_plan devuelve plan y precio anteriores', async () => {
    const e = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: e.gimnasio.id },
      data: { motivoPrecio: null },
    });
    await confirmar(e, datosConfirmar({ precioMensual: 55_000, motivoPrecio: 'Convenio' }));
    const pago = await elPago(e);

    const respuesta = await anular(e, pago.id);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { suscripcion } = respuesta.json<{ suscripcion: Suscripcion }>();
    expect(suscripcion.plan.id).toBe(basicoId);
    expect(suscripcion.precioMensual).toBe(PRECIO_BASICO);
    expect(suscripcion.motivoPrecio).toBeNull();
    expect(suscripcion.vigenteHasta).toBe(e.vigenteHasta);
    expect(await suscripcionEnBase(e)).toMatchObject({
      planId: basicoId,
      precioMensual: PRECIO_BASICO,
      motivoPrecio: null,
      diaCobro: diaDe(hoy),
    });
    expect((await elPago(e)).anulado).toBe(true);
    const [registro] = await auditoria(e, ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_ANULAR);
    expect(registro?.datos).toMatchObject({
      plan: { antes: proId, despues: basicoId },
      precioMensual: { antes: 55_000, despues: PRECIO_BASICO },
    });
  });

  it('anular la mensualidad del paso a Pro de una vencida devuelve plan, precio y vigencia', async () => {
    const e = await escenario({ diasPagados: -10, tipo: 'mensualidad' });
    await confirmar(e, datosConfirmar({ monto: PRECIO_PRO }));
    const pago = await elPago(e);
    const respuesta = await anular(e, pago.id);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { suscripcion } = respuesta.json<{ suscripcion: Suscripcion }>();
    expect(suscripcion).toMatchObject({
      plan: { id: basicoId },
      precioMensual: PRECIO_BASICO,
      vigenteHasta: e.vigenteHasta,
      estado: 'vencida',
    });
  });

  it('una mensualidad común se anula como siempre, sin tocar el plan', async () => {
    const e = await escenario();
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: e.gimnasio.id },
      data: { planId: proId, precioMensual: PRECIO_PRO },
    });
    const pago = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${e.gimnasio.id}/suscripcion/pagos`,
      {
        meses: 1,
        monto: null,
        fechaPago: hoy,
        referencia: null,
        documento: null,
      },
    );
    const { pago: creado } = pago.json<{ pago: PagoSuscripcion }>();
    expect(creado.tipo).toBe('mensualidad');
    expect((await anular(e, creado.id)).statusCode).toBe(200);
    expect(await suscripcionEnBase(e)).toMatchObject({ planId: proId, precioMensual: PRECIO_PRO });
  });

  it('con una mensualidad posterior, primero hay que anular esa', async () => {
    const e = await escenario();
    await confirmar(e);
    const cambio = await elPago(e);
    const mensualidad = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${e.gimnasio.id}/suscripcion/pagos`,
      { meses: 1, monto: null, fechaPago: hoy, referencia: null, documento: null },
    );
    expect(mensualidad.statusCode, mensualidad.body).toBe(201);
    const { pago: posterior } = mensualidad.json<{ pago: PagoSuscripcion }>();

    const primero = await anular(e, cambio.id);
    expect(primero.statusCode).toBe(409);
    expect(mensajeDe(primero)).toContain('Solo se puede anular el último pago');
    expect(await suscripcionEnBase(e)).toMatchObject({ planId: proId, precioMensual: PRECIO_PRO });

    expect((await anular(e, posterior.id)).statusCode).toBe(200);
    // Con la mensualidad anulada, el cambio de plan vuelve a ser el último.
    const despues = await anular(e, cambio.id);
    expect(despues.statusCode, despues.body).toBe(200);
    expect(await suscripcionEnBase(e)).toMatchObject({
      planId: basicoId,
      precioMensual: PRECIO_BASICO,
    });
  });
});

describe('el panel de la plataforma', () => {
  it('el resumen cuenta las solicitudes por confirmar y la fila trae la pendiente', async () => {
    const antes = (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>();
    const e = await escenario();
    const resumen = (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>();
    expect(resumen.totales.solicitudesPlanPorConfirmar).toBe(
      antes.totales.solicitudesPlanPorConfirmar + 1,
    );
    const fila = resumen.filas.find((f) => f.gimnasio.id === e.gimnasio.id);
    expect(fila?.solicitudPlan).toMatchObject({
      id: e.solicitud.id,
      estado: 'pendiente',
      tipo: 'diferencia',
      monto: 10_000,
      precioMensual: PRECIO_PRO,
    });
    expect(fila?.solicitudPlan?.planNombre).toMatch(/^Pro /);

    const detalle = (await pedir('GET', `/v1/plataforma/gimnasios/${e.gimnasio.id}`)).json<{
      fila: { solicitudPlan: { id: string } | null };
    }>();
    expect(detalle.fila.solicitudPlan?.id).toBe(e.solicitud.id);

    // Resuelta, deja de contar y de aparecer; y su pago se ve con el tipo.
    await confirmar(e);
    const despues = (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>();
    expect(despues.totales.solicitudesPlanPorConfirmar).toBe(
      antes.totales.solicitudesPlanPorConfirmar,
    );
    expect(despues.filas.find((f) => f.gimnasio.id === e.gimnasio.id)?.solicitudPlan).toBeNull();
    const detalleFinal = (await pedir('GET', `/v1/plataforma/gimnasios/${e.gimnasio.id}`)).json<{
      pagos: PagoSuscripcion[];
      fila: { solicitudPlan: unknown };
    }>();
    expect(detalleFinal.fila.solicitudPlan).toBeNull();
    expect(detalleFinal.pagos.map((p) => p.tipo)).toEqual(['cambio_plan']);
  });
});

describe('permisos', () => {
  it('solo el superadmin', async () => {
    const e = await escenario();
    expect((await confirmar(e, datosConfirmar(), tokenAdmin)).statusCode).toBe(403);
    expect((await rechazar(e, { motivo: 'No va' }, tokenAdmin)).statusCode).toBe(403);
    await expectNadaEscrito(e);
    // Sin sesión tampoco.
    const sinSesion = await prueba.app.inject({
      method: 'POST',
      url: urlSolicitud(e, 'confirmar'),
      payload: datosConfirmar(),
    });
    expect(sinSesion.statusCode).toBe(401);
  });
});
