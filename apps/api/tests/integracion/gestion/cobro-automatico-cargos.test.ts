import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  diferenciaEnDias,
  fechaADate,
  hoyEnChile,
  MOTIVOS_COBRO,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  alinearMembresia,
  revisarSuscripciones,
  sincronizarPendientes,
} from '../../../src/modules/cobro-automatico/alinear.js';
import { confirmarCargo } from '../../../src/modules/cobro-automatico/cargos.js';
import {
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
import type { PagoProveedor } from '../../../src/modules/cobro-en-linea/proveedor.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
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
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { canalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
} from '../../apoyo/fabricas.js';

/**
 * Los cargos del cobro automático: cada cargo aprobado de una suscripción de Mercado Pago se aplica
 * como un pago de un periodo, o queda por revisar sin mover el vencimiento. Todo contra el proveedor
 * simulado (`simularCargo`) y PostgreSQL real.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

const PRECIO = 25_000;
const hoy = () => hoyEnChile();
const siguiente = (dia: FechaISO) => sumarMesesConDia(dia, 1, diaDe(dia));

const dependencias = (fallas: unknown[] = [], ahora = new Date()): DependenciasSincronizacion => ({
  prisma: app.prisma,
  proveedor: prueba.pagos,
  config: prueba.config,
  ahora,
  alFallar: (error) => fallas.push(error),
});

interface Opciones {
  /** Días que faltan para el vencimiento (negativo: ya venció). */
  vencimientoEnDias?: number;
  precioEspecial?: number;
  funciones?: string[];
}

/** Un gimnasio con plan Pro, cuenta conectada, un plan mensual y un administrador con sesión. */
async function gimnasio(opciones: Opciones = {}) {
  const { gimnasio: g, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const comercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: opciones.funciones ?? ['cobro_en_linea', 'cobro_automatico'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: g.id, planId: comercial.id, precioMensual: 30_000 },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, g.id, {
    encendido: true,
    vendedorId: prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      automaticoEncendido: true,
    },
  });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const token = accessTokenDe(await login(prueba.app, admin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  return { gimnasio: g, admin, plan, token, comercial, codigoAviso: cuenta.codigoAviso };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

/** Un socio con su membresía mensual y una suscripción de cobro activa, también en el proveedor. */
async function socioConSuscripcion(g: Gimnasio, opciones: Opciones = {}) {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: socio.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  const dia = sumarDias(hoy(), opciones.vencimientoEnDias ?? 0);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento: fechaADate(dia),
      diaPago: diaDe(dia),
      ...(opciones.precioEspecial === undefined
        ? {}
        : { precioEspecial: opciones.precioEspecial, motivoPrecioEspecial: 'Convenio' }),
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
  const monto = opciones.precioEspecial ?? PRECIO;
  const fila = await crearSuscripcionCobro(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    membresiaId: membresia.id,
    enlaceId: enlace.id,
    monto,
    correoPagador: 'socio@ejemplo.cl',
  });
  // Mercado Pago solo crea inscripciones con un primer cargo futuro: se crea así y luego se fija.
  await migrador.prisma.suscripcionCobro.update({
    where: { id: fila.id },
    data: { proximoCargo: fechaADate(sumarDias(hoy(), 30)), desalineada: true },
  });
  await sincronizarSuscripcion(dependencias(), g.gimnasio.id, fila.id);
  const creada = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
    where: { id: fila.id },
  });
  const proveedorId = creada.proveedorSuscripcionId;
  if (proveedorId === null) throw new Error('No se creó la suscripción en el proveedor.');
  prueba.pagos.autorizar(proveedorId);
  await migrador.prisma.suscripcionCobro.update({
    where: { id: fila.id },
    data: { estado: 'activa', desalineada: false, proximoCargo: fechaADate(dia) },
  });
  return { socio, membresia, enlace, id: fila.id, proveedorId, dia, monto };
}
type Socio = Awaited<ReturnType<typeof socioConSuscripcion>>;

/** Mercado Pago cobra un periodo (o intenta cobrarlo). */
const cargo = (s: Socio, cambios: { estado?: PagoProveedor['estado']; monto?: number } = {}) =>
  prueba.pagos.simularCargo(s.proveedorId, { estado: cambios.estado ?? 'aprobado', ...cambios });

const confirmar = (
  g: Gimnasio,
  pago: PagoProveedor,
  opciones: { vendedorId?: string; ahora?: Date } = {},
) =>
  confirmarCargo(dependencias([], opciones.ahora), {
    gimnasioId: g.gimnasio.id,
    pago,
    vendedorId: opciones.vendedorId ?? prueba.pagos.vendedorId,
  });

const fila = (id: string) => migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });
const cobrosDe = (s: Socio) =>
  migrador.prisma.cobroEnLinea.findMany({ where: { suscripcionId: s.id }, orderBy: { id: 'asc' } });
const pagosDe = (s: Socio) =>
  migrador.prisma.pago.findMany({ where: { membresiaId: s.membresia.id }, orderBy: { id: 'asc' } });
const vencimientoDe = async (s: Socio) =>
  dateAFecha(
    (await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: s.membresia.id } }))
      .vencimiento,
  );
const auditoria = (gimnasioId: string, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId, accion }, orderBy: { id: 'asc' } });
const estadoDeCobranza = async (s: Socio) => {
  const [v] = await migrador.prisma.$queryRaw<{ estado: string }[]>`
    SELECT estado_cobranza AS "estado" FROM v_estado_socios WHERE socio_id = ${s.socio.id}::uuid`;
  return v?.estado;
};

/** Nada se aplicó: el vencimiento y los pagos quedaron como estaban. */
async function sinAplicar(s: Socio) {
  expect(await pagosDe(s)).toHaveLength(0);
  expect(await vencimientoDe(s)).toBe(s.dia);
}

/** El aviso de Mercado Pago de un cargo: sin sesión, con el id del cargo en la URL. */
const avisarCargo = (g: Gimnasio, cargoId: string, tipo = 'subscription_authorized_payment') =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/cobro-en-linea/avisos/${g.codigoAviso}?data.id=${cargoId}&type=${tipo}`,
    remoteAddress: ipNueva(),
    payload: { type: tipo, data: { id: cargoId } },
  });

describe('aplicar un cargo aprobado', () => {
  it('un cargo en el vencimiento se aplica: el vencimiento avanza un periodo y queda el aviso de pago recibido', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('aplicado');

    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    const pagos = await pagosDe(s);
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({
      monto: PRECIO,
      medio: 'link',
      referencia: `MP ${pago.id}`,
      registradoPorId: null,
      anulado: false,
    });
    const [cobro, ...otros] = await cobrosDe(s);
    expect(otros).toHaveLength(0);
    expect(cobro).toMatchObject({
      estado: 'aplicado',
      motivo: null,
      monto: PRECIO,
      periodos: 1,
      suscripcionId: s.id,
      enlaceId: s.enlace.id,
      proveedorPagoId: pago.id,
      pagoId: pagos[0]?.id,
    });
    // El aviso de "pago recibido" nace con el pago.
    const avisos = await migrador.prisma.recordatorio.findMany({
      where: { membresiaId: s.membresia.id, tipo: 'pago_recibido' },
    });
    expect(avisos).toHaveLength(1);
    // La suscripción sigue viva y su próximo cargo es el nuevo vencimiento.
    expect(await fila(s.id)).toMatchObject({
      estado: 'activa',
      proximoCargo: fechaADate(siguiente(s.dia)),
    });
  });

  it('el mismo cargo dos veces, o dos avisos a la vez, aplican un solo pago', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    const resultados = await Promise.all([confirmar(g, pago), confirmar(g, pago)]);
    expect([...resultados].sort()).toEqual(['aplicado', 'sin_cambios']);
    expect(await confirmar(g, pago)).toBe('sin_cambios');

    expect(await pagosDe(s)).toHaveLength(1);
    expect(await cobrosDe(s)).toHaveLength(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
  });

  it('el aviso del cargo (subscription_authorized_payment) lo aplica una sola vez, aunque lleguen dos a la vez', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    const respuestas = await Promise.all([avisarCargo(g, pago.id), avisarCargo(g, pago.id)]);
    expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await avisarCargo(g, pago.id)).statusCode).toBe(200);

    expect(await pagosDe(s)).toHaveLength(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado', proveedorPagoId: pago.id }]);
  });

  it('el aviso del tema payment de un cargo que aún no se aplicó no aplica nada: solo el aviso del cargo lo aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    expect((await avisarCargo(g, pago.id, 'payment')).statusCode).toBe(200);
    await sinAplicar(s);
    expect(await cobrosDe(s)).toHaveLength(0);

    expect((await avisarCargo(g, pago.id)).statusCode).toBe(200);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    // Un aviso payment de un cargo ya aplicado y sin devolver tampoco cambia nada.
    expect((await avisarCargo(g, pago.id, 'payment')).statusCode).toBe(200);
    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado', motivo: null }]);
  });

  it('el aviso de un cargo con otro código de gimnasio no aplica nada', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    expect((await avisarCargo(otro, pago.id)).statusCode).toBe(200);
    await sinAplicar(s);
    expect(await cobrosDe(s)).toHaveLength(0);
  });

  it('un cargo rechazado no cambia nada', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    expect(await confirmar(g, cargo(s, { estado: 'rechazado' }))).toBe('rechazado');
    expect(await confirmar(g, cargo(s, { estado: 'pendiente' }))).toBe('rechazado');

    await sinAplicar(s);
    expect(await cobrosDe(s)).toHaveLength(0);
    expect(await fila(s.id)).toMatchObject({
      estado: 'activa',
      proximoCargo: fechaADate(s.dia),
    });
  });

  it('el reintento 4 días después del vencimiento, con deuda de un periodo, se aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: -4 });
    expect(await estadoDeCobranza(s)).toBe('vencido');

    // El primer intento falló; el reintento sale aprobado, con otro número de pago.
    expect(await confirmar(g, cargo(s, { estado: 'rechazado' }))).toBe('rechazado');
    expect(await confirmar(g, cargo(s))).toBe('aplicado');

    // Paga el periodo que vencía: se suma al vencimiento, no a la fecha del pago.
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    expect(await pagosDe(s)).toHaveLength(1);
    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado' }]);
  });

  it('un segundo pago aprobado del mismo periodo (otro número de pago) queda por revisar y no mueve el vencimiento de nuevo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    expect(await confirmar(g, cargo(s))).toBe('aplicado');
    const repetido = cargo(s);
    expect(await confirmar(g, repetido)).toBe('por_revisar');

    expect(await pagosDe(s)).toHaveLength(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    const cobros = await cobrosDe(s);
    expect(cobros.map((c) => c.estado)).toEqual(['aplicado', 'por_revisar']);
    expect(cobros[1]).toMatchObject({
      motivo: MOTIVOS_COBRO.fueraDeFecha,
      pagoId: null,
      proveedorPagoId: repetido.id,
    });
  });
});

describe('el mismo cargo pagado dos veces', () => {
  /**
   * Hace cuántos días venció un plan cuyo periodo siguiente termina dentro de la holgura del cargo.
   * No todos los plazos existen siempre: el 29 de diciembre ningún periodo termina el 31, porque
   * noviembre tiene 30 días.
   */
  function vencimientoCasiUnPeriodoAtras(): number {
    for (const faltan of [2, 1, 3, 0]) {
      for (let atras = 25; atras <= 35; atras += 1) {
        const dia = sumarDias(hoy(), -atras);
        if (diferenciaEnDias(siguiente(dia), hoy()) === faltan) return -atras;
      }
    }
    throw new Error('No hay un vencimiento así en esa ventana.');
  }

  it('con el primer pago atrasado casi un periodo, el segundo pago aprobado del mismo cargo no se aplica al periodo siguiente', async () => {
    const g = await gimnasio();
    // El primer pago llega casi un mes tarde: el vencimiento nuevo cae dentro de la holgura del cargo.
    const atras = vencimientoCasiUnPeriodoAtras();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: atras });
    const primero = prueba.pagos.simularCargo(s.proveedorId, {
      estado: 'aprobado',
      cargoId: 'cargo-A',
    });
    expect(await confirmar(g, primero)).toBe('aplicado');
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));

    // Mercado Pago aprueba otro pago del MISMO cargo (otro número de pago).
    const segundo = prueba.pagos.simularCargo(s.proveedorId, {
      estado: 'aprobado',
      cargoId: 'cargo-A',
    });
    expect(segundo.id).not.toBe(primero.id);
    expect(await confirmar(g, segundo)).toBe('por_revisar');

    expect(await pagosDe(s)).toHaveLength(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    const cobros = await cobrosDe(s);
    expect(cobros.map((c) => c.estado)).toEqual(['aplicado', 'por_revisar']);
    expect(cobros[1]).toMatchObject({
      motivo: MOTIVOS_COBRO.cargoRepetido,
      pagoId: null,
      proveedorPagoId: segundo.id,
    });
    // El cobro aplicado conserva el número del primer pago.
    expect(cobros[0]).toMatchObject({ proveedorPagoId: primero.id });
  });
});

describe('cargos que no se aplican solos', () => {
  async function esperarPorRevisar(s: Socio, motivo: string, pago: PagoProveedor) {
    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo, pagoId: null, proveedorPagoId: pago.id, periodos: 1 },
    ]);
    // El socio sigue con su suscripción: nadie la tocó.
    expect(await fila(s.id)).toMatchObject({ proximoCargo: fechaADate(s.dia) });
  }

  it('si el socio ya pagó en recepción el mismo día, el cargo queda por revisar y el vencimiento no se mueve dos veces', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const recepcion = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${s.socio.id}/pagos`,
      headers: conToken(g.token),
      payload: {
        monto: PRECIO,
        medio: 'efectivo',
        fechaPago: hoy(),
        referencia: null,
        periodos: 1,
        vencimientoEsperado: siguiente(s.dia),
        confirmarPagoRepetido: true,
      },
    });
    expect(recepcion.statusCode, recepcion.body).toBe(201);
    // Un pago normal no mueve el próximo cargo de la suscripción.
    expect(await fila(s.id)).toMatchObject({ proximoCargo: fechaADate(s.dia) });

    const pago = cargo(s);
    expect(await confirmar(g, pago)).toBe('por_revisar');

    expect(await pagosDe(s)).toHaveLength(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.cambio, pagoId: null },
    ]);
  });

  it('un cargo de una suscripción cancelada en Corexa (la cancelación no llegó allá) nunca se aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'cancelar', new Date(), 'socio'),
    );
    // Allá sigue activa: no se sincronizó.
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.estado).toBe('activa');

    const pago = cargo(s);
    expect(await confirmar(g, pago)).toBe('por_revisar');

    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.suscripcionCancelada },
    ]);
  });

  it('un gimnasio que ya no tiene la función no aplica el cargo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.planComercial.update({
      where: { id: g.comercial.id },
      data: { funciones: ['cobro_en_linea'] },
    });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.suscripcionCancelada, pago);
  });

  it('un moroso con precio especial cuyo cargo sale al precio especial queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: -10, precioEspecial: 20_000 });
    expect(await estadoDeCobranza(s)).toBe('moroso');
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.montoNoCorresponde, pago);
  });

  it('quien debe 2 periodos queda por revisar: primero se pone al día con el enlace normal', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: -45 });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.debeVarios, pago);
  });

  it('un cargo 10 días antes del vencimiento queda fuera de fecha', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 10 });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.fueraDeFecha, pago);
  });

  it('un cargo hasta 3 días antes del vencimiento sí se aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 3 });

    expect(await confirmar(g, cargo(s))).toBe('aplicado');
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
  });

  it('un cargo 4 días antes del vencimiento (un día más que la holgura) queda fuera de fecha', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 4 });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.fueraDeFecha, pago);
  });

  it('un cargo con el monto viejo (la suscripción ya cambió de monto) queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { monto: 20_000, desalineada: true },
    });
    const pago = cargo(s, { monto: PRECIO });

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.monto, pago);
  });

  it('un cargo con decimales no es de pesos chilenos: queda por revisar como monto distinto', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s, { monto: PRECIO + 0.5 });

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.monto, pago);
  });

  it('un cargo en otra moneda queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = { ...cargo(s), moneda: 'USD' };

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.moneda, pago);
  });

  it('un cargo de la cuenta de otro vendedor queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = { ...cargo(s), vendedorId: '999' };

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.cuenta, pago);
  });

  it('con la membresía congelada el cargo queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.membresia.update({
      where: { id: s.membresia.id },
      data: { estado: 'congelada' },
    });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await esperarPorRevisar(s, MOTIVOS_COBRO.cambio, pago);
  });

  it('un cargo de la suscripción de otro gimnasio no se aplica ni deja nada en ninguno', async () => {
    const a = await gimnasio();
    const b = await gimnasio();
    const sa = await socioConSuscripcion(a);
    const pago = cargo(sa);

    // El aviso del gimnasio B trae el cargo de una suscripción de A: para B no existe.
    expect(await confirmar(b, pago)).toBe('sin_cambios');

    await sinAplicar(sa);
    expect(await cobrosDe(sa)).toHaveLength(0);
    expect(await migrador.prisma.cobroEnLinea.count({ where: { gimnasioId: b.gimnasio.id } })).toBe(
      0,
    );
    // El gimnasio de la suscripción sí lo aplica.
    expect(await confirmar(a, pago)).toBe('aplicado');
  });
});

describe('subida de monto con el cargo ya en camino', () => {
  /** La subida a $30.000 quedó anotada y el socio ya fue avisado; rige desde el cargo siguiente. */
  async function conSubidaAnotada(g: Gimnasio, s: Socio, opciones: { avisada: boolean }) {
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 30_000 } });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(siguiente(s.dia)),
        desalineada: true,
        ...(opciones.avisada
          ? { avisoSubidaReservadoEn: new Date(), avisoSubidaEn: new Date() }
          : {}),
      },
    });
  }

  it('el cargo con el monto anterior se aplica normal y después la suscripción pasa al monto nuevo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await conSubidaAnotada(g, s, { avisada: true });

    expect(await confirmar(g, cargo(s))).toBe('aplicado');

    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    expect(await pagosDe(s)).toMatchObject([{ monto: PRECIO }]);
    expect(await fila(s.id)).toMatchObject({
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
      desalineada: true,
      proximoCargo: fechaADate(siguiente(s.dia)),
    });
    // Queda anotado como subida avisada: es lo que deja a Corexa llevar el monto más alto allá.
    const cambios = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO);
    expect(cambios.at(-1)?.datos).toEqual({
      antes: PRECIO,
      despues: 30_000,
      rigeDesde: null,
      promovido: true,
    });
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.monto).toBe(PRECIO);
    // Mercado Pago recibe el monto nuevo al sincronizar, antes del cargo siguiente.
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.monto).toBe(30_000);
  });

  it('si el socio todavía no fue avisado, el cargo se aplica pero el monto más alto no rige', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await conSubidaAnotada(g, s, { avisada: false });

    expect(await confirmar(g, cargo(s))).toBe('aplicado');

    expect(await fila(s.id)).toMatchObject({
      monto: PRECIO,
      montoNuevo: 30_000,
      rigeDesde: fechaADate(siguiente(s.dia)),
    });
    // Mercado Pago nunca recibe un monto más alto sin el aviso.
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.monto).toBe(PRECIO);
  });

  it('subirlo por la ruta del precio especial y que llegue el cargo antes de rige_desde: se aplica al monto anterior', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const subir = await prueba.app.inject({
      method: 'PUT',
      url: `/v1/socios/${s.socio.id}/precio-especial`,
      headers: conToken(g.token),
      payload: { monto: 30_000, motivo: 'Convenio' },
    });
    expect(subir.statusCode, subir.body).toBe(200);
    await prueba.esperarSegundoPlano();
    expect(await fila(s.id)).toMatchObject({
      monto: PRECIO,
      montoNuevo: 30_000,
      rigeDesde: fechaADate(siguiente(s.dia)),
    });

    expect(await confirmar(g, cargo(s))).toBe('aplicado');
    expect(await pagosDe(s)).toMatchObject([{ monto: PRECIO }]);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    // El monto nuevo rige desde el periodo siguiente: ya no hay una subida pendiente y Mercado Pago
    // recibe el monto más alto antes de ese cargo.
    expect(await fila(s.id)).toMatchObject({
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
      desalineada: true,
    });
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.monto).toBe(30_000);
  });

  it('un moroso con precio especial y una subida anotada: el cargo al precio especial no se aplica, aunque aún no llegue rige_desde', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: -10, precioEspecial: 20_000 });
    expect(await estadoDeCobranza(s)).toBe('moroso');
    // Para un moroso la subida sube a lo que ya es el precio del plan.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: PRECIO,
        rigeDesde: fechaADate(sumarDias(hoy(), 20)),
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
        desalineada: true,
      },
    });
    const pago = cargo(s);
    expect(pago.monto).toBe(20_000);

    expect(await confirmar(g, pago)).toBe('por_revisar');

    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.montoNoCorresponde, proveedorPagoId: pago.id },
    ]);
    expect(await fila(s.id)).toMatchObject({ monto: 20_000, montoNuevo: PRECIO });
  });

  it('una subida cuyo aviso nunca salió todavía no rige: el cargo al monto anterior se aplica aunque ya pasó rige_desde', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 30_000 } });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { montoNuevo: 30_000, rigeDesde: fechaADate(s.dia), desalineada: true },
    });

    expect(await confirmar(g, cargo(s))).toBe('aplicado');

    expect(await pagosDe(s)).toMatchObject([{ monto: PRECIO }]);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    // Sin aviso el monto más alto no se promueve: sigue pendiente.
    expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: 30_000 });
  });

  it('una subida ya avisada y vigente: el cargo al monto anterior no se aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 30_000 } });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(s.dia),
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
        desalineada: true,
      },
    });
    const pago = cargo(s);

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.montoNoCorresponde },
    ]);
  });

  it('un cargo al monto nuevo antes de que llegue su fecha no se aplica', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await conSubidaAnotada(g, s, { avisada: true });
    // Mercado Pago ya tenía el monto nuevo (no debía): no coincide con el de la suscripción.
    const pago = cargo(s, { monto: 30_000 });

    expect(await confirmar(g, pago)).toBe('por_revisar');
    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.monto, proveedorPagoId: pago.id },
    ]);
  });
});

describe('el próximo cargo lo dice Mercado Pago', () => {
  it('un próximo cargo viejo (el cargo quedó por revisar) se actualiza con la lectura y deja regir el aumento anotado', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    // Una subida a $30.000, ya avisada, rige desde el cargo del mes siguiente.
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 30_000 } });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(siguiente(s.dia)),
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
      },
    });
    // Mercado Pago cobró y ya apunta al mes siguiente; Corexa se quedó con la fecha de antes
    // (el cargo llegó pero quedó por revisar, y nada movió `proximo_cargo`).
    const enMercadoPago = prueba.pagos.suscripciones.get(s.proveedorId);
    if (enMercadoPago === undefined) throw new Error('No existe la suscripción en el proveedor.');
    enMercadoPago.proximoCargo = siguiente(s.dia);
    expect((await fila(s.id)).proximoCargo).toEqual(fechaADate(s.dia));

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    expect(await fila(s.id)).toMatchObject({
      proximoCargo: fechaADate(siguiente(s.dia)),
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
    });
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.monto).toBe(30_000);
  });

  it('una suscripción cancelada o pausada no cambia su próximo cargo con la lectura', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'pausada' },
    });
    const enMercadoPago = prueba.pagos.suscripciones.get(s.proveedorId);
    if (enMercadoPago === undefined) throw new Error('No existe la suscripción en el proveedor.');
    enMercadoPago.proximoCargo = siguiente(s.dia);

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    expect((await fila(s.id)).proximoCargo).toEqual(fechaADate(s.dia));
  });
});

describe('Mercado Pago caído', () => {
  it('al congelar, la membresía se congela igual, la suscripción queda desalineada y la tarea la cancela después', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    prueba.pagos.fallarSiguiente(true);
    const congelar = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${s.socio.id}/congelar`,
      headers: conToken(g.token),
      payload: { desde: hoy(), motivo: 'Viaje' },
    });
    await prueba.esperarSegundoPlano();
    expect(congelar.statusCode, congelar.body).toBe(200);

    const membresia = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: s.membresia.id },
    });
    expect(membresia.estado).toBe('congelada');
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.estado).toBe('activa');

    // Un cargo que cae mientras tanto no se aplica a una membresía congelada.
    expect(await confirmar(g, cargo(s))).toBe('por_revisar');
    expect(await pagosDe(s)).toHaveLength(0);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.suscripcionCancelada },
    ]);

    const alineadas = await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(alineadas.alineadas).toBe(1);
    expect(prueba.pagos.suscripciones.get(s.proveedorId)?.estado).toBe('cancelada');
    expect((await fila(s.id)).desalineada).toBe(false);
  });
});

describe('la tarea revisa los cargos', () => {
  it('encuentra un cargo cuyo aviso no llegó y lo aplica, una sola vez', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);

    const primera = await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(primera.cargos).toBe(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado', proveedorPagoId: pago.id }]);

    const segunda = await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(segunda.cargos).toBe(0);
    expect(await pagosDe(s)).toHaveLength(1);
  });

  it('no mira cargos de hace más de 10 días', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    prueba.pagos.simularCargo(s.proveedorId, { estado: 'aprobado', fecha: sumarDias(hoy(), -11) });

    const resultado = await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(resultado.cargos).toBe(0);
    await sinAplicar(s);
  });

  it('un cargo de una suscripción cancelada en Corexa que acaba de cancelarse también se encuentra y queda por revisar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'cancelar', new Date(), 'socio'),
    );
    cargo(s);

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.suscripcionCancelada },
    ]);
  });

  it('una suscripción cancelada en Corexa hace más de 10 días cuya cancelación nunca llegó a Mercado Pago se sigue revisando', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'cancelar', new Date(), 'socio'),
    );
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { canceladaEn: new Date(Date.now() - 20 * 24 * 3_600_000) },
    });
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    // Mercado Pago la sigue cobrando.
    const pago = cargo(s);

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      {
        estado: 'por_revisar',
        motivo: MOTIVOS_COBRO.suscripcionCancelada,
        proveedorPagoId: pago.id,
      },
    ]);
  });

  it('una cancelada que sigue sin llegar a Mercado Pago se revisa desde el día en que se canceló, aunque sea hace más de 10 días', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'cancelar', new Date(), 'socio'),
    );
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { canceladaEn: new Date(Date.now() - 20 * 24 * 3_600_000) },
    });
    // Cobró 15 días atrás (después de cancelarla): antes quedaba fuera de la ventana de 10 días.
    const pago = prueba.pagos.simularCargo(s.proveedorId, {
      estado: 'aprobado',
      fecha: sumarDias(hoy(), -15),
    });

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    await sinAplicar(s);
    expect(await cobrosDe(s)).toMatchObject([
      {
        estado: 'por_revisar',
        motivo: MOTIVOS_COBRO.suscripcionCancelada,
        proveedorPagoId: pago.id,
      },
    ]);
  });

  it('un cargo ya anotado como por revisar no se vuelve a pedir a Mercado Pago, pero uno aplicado sí (por si lo devuelven)', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const aplicado = cargo(s);
    expect(await confirmar(g, aplicado)).toBe('aplicado');
    const repetido = cargo(s, { monto: 99_000 });
    expect(await confirmar(g, repetido)).toBe('por_revisar');

    const buscar = vi.spyOn(prueba.pagos, 'buscarCargos');
    try {
      await revisarSuscripciones(dependencias(), g.gimnasio.id);
      const omitidos = buscar.mock.calls[0]?.[3];
      expect(omitidos).toBeInstanceOf(Set);
      expect(omitidos?.has(repetido.id)).toBe(true);
      expect(omitidos?.has(aplicado.id)).toBe(false);
    } finally {
      buscar.mockRestore();
    }

    // Una devolución tardía del cargo aplicado se sigue detectando con la tarea.
    prueba.pagos.devolver(aplicado.id);
    await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.devuelto },
      { estado: 'por_revisar' },
    ]);
  });

  it('una suscripción cancelada hace más de 10 días y ya alineada con Mercado Pago no se revisa', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'cancelar', new Date(), 'socio'),
    );
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { canceladaEn: new Date(Date.now() - 20 * 24 * 3_600_000), desalineada: false },
    });
    cargo(s);

    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    await sinAplicar(s);
    expect(await cobrosDe(s)).toHaveLength(0);
  });

  it('un pago devuelto de un cargo ya aplicado lo deja por revisar, sin anular el pago', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = cargo(s);
    expect(await confirmar(g, pago)).toBe('aplicado');

    prueba.pagos.devolver(pago.id);
    await revisarSuscripciones(dependencias(), g.gimnasio.id);

    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.devuelto },
    ]);
    expect(await pagosDe(s)).toMatchObject([{ anulado: false }]);
    // Una vuelta más no repite nada.
    await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(await cobrosDe(s)).toHaveLength(1);
  });

  it('una falla del proveedor en una suscripción no detiene a las demás', async () => {
    const g = await gimnasio();
    const primera = await socioConSuscripcion(g);
    const segunda = await socioConSuscripcion(g);
    cargo(primera);
    cargo(segunda);

    prueba.pagos.fallarSiguiente(true);
    const fallas: unknown[] = [];
    const resultado = await revisarSuscripciones(dependencias(fallas), g.gimnasio.id);

    expect(fallas).toHaveLength(1);
    expect(resultado.cargos).toBe(2);
    expect(await vencimientoDe(primera)).toBe(siguiente(primera.dia));
    expect(await vencimientoDe(segunda)).toBe(siguiente(segunda.dia));
  });

  it('si no se pueden buscar los cargos de una suscripción, la falla se anota y la tarea sigue', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    cargo(s);
    const original = prueba.pagos.buscarCargos.bind(prueba.pagos);
    let llamadas = 0;
    prueba.pagos.buscarCargos = (...argumentos) => {
      llamadas += 1;
      if (llamadas === 1) return Promise.reject(new Error('falla interna'));
      return original(...argumentos);
    };
    try {
      const fallas: unknown[] = [];
      const resultado = await revisarSuscripciones(dependencias(fallas), g.gimnasio.id);
      expect(resultado.cargos).toBe(0);
      expect(fallas).toHaveLength(1);
      await sinAplicar(s);
      // La próxima vuelta lo encuentra.
      expect((await revisarSuscripciones(dependencias(), g.gimnasio.id)).cargos).toBe(1);
    } finally {
      prueba.pagos.buscarCargos = original;
    }
  });

  it('la tarea programada de recordatorios los aplica y los cuenta', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    cargo(s);
    // Solo este gimnasio: lo ajeno que haya quedado desalineado en la base de pruebas no importa.
    const resultado = await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: prueba.config,
      canales: canalesFake(),
      ahora: new Date(),
      bloquear: () => app.intentarBloqueo('prueba:cargos'),
      pagos: { proveedor: prueba.pagos, config: prueba.config },
    });
    expect(resultado.resumen.cargosAplicados).toBeGreaterThanOrEqual(1);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
  });

  it('un gimnasio sin suscripciones no se rompe', async () => {
    const g = await gimnasio();
    expect(await revisarSuscripciones(dependencias(), g.gimnasio.id)).toEqual({
      pendientes: 0,
      alineadas: 0,
      cargos: 0,
    });
  });
});

describe('devoluciones y contracargos de un cargo ya aplicado, mucho después', () => {
  /** Un cargo aplicado hace 20 días: la tarea ya no lo mira (solo ve los últimos 10). */
  async function cargoAplicadoHace20Dias(g: Gimnasio, s: Socio) {
    const pago = prueba.pagos.simularCargo(s.proveedorId, {
      estado: 'aprobado',
      fecha: sumarDias(hoy(), -20),
    });
    expect(await confirmar(g, pago)).toBe('aplicado');
    const hace20 = new Date(Date.now() - 20 * 24 * 3_600_000);
    await migrador.prisma.cobroEnLinea.updateMany({
      where: { suscripcionId: s.id },
      data: { creadoEn: hace20 },
    });
    return pago;
  }

  it('el aviso de una devolución a los 20 días deja el cobro por revisar y no anula el pago', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = await cargoAplicadoHace20Dias(g, s);
    prueba.pagos.devolver(pago.id);

    // La tarea ya no ve ese cargo.
    expect((await revisarSuscripciones(dependencias(), g.gimnasio.id)).cargos).toBe(0);
    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado' }]);

    // El aviso del tema payment sí: el pago se vuelve a consultar con el token del gimnasio.
    expect((await avisarCargo(g, pago.id, 'payment')).statusCode).toBe(200);

    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.devuelto, proveedorPagoId: pago.id },
    ]);
    expect(await pagosDe(s)).toMatchObject([{ anulado: false }]);
    expect(await vencimientoDe(s)).toBe(siguiente(s.dia));
    // Otro aviso igual no repite nada.
    expect((await avisarCargo(g, pago.id, 'payment')).statusCode).toBe(200);
    expect(await cobrosDe(s)).toHaveLength(1);
  });

  it('el aviso de un contracargo a los 20 días deja el cobro por revisar con su motivo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = await cargoAplicadoHace20Dias(g, s);
    prueba.pagos.contracargar(pago.id);

    expect((await avisarCargo(g, pago.id, 'payment')).statusCode).toBe(200);

    expect(await cobrosDe(s)).toMatchObject([
      { estado: 'por_revisar', motivo: MOTIVOS_COBRO.contracargo },
    ]);
    expect(await pagosDe(s)).toMatchObject([{ anulado: false }]);
  });

  it('el aviso con el código de otro gimnasio no toca el cobro', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const s = await socioConSuscripcion(g);
    const pago = await cargoAplicadoHace20Dias(g, s);
    prueba.pagos.devolver(pago.id);

    expect((await avisarCargo(otro, pago.id, 'payment')).statusCode).toBe(200);

    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado' }]);
  });

  it('el aviso de un pago que no es de ningún cargo no cambia nada', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await cargoAplicadoHace20Dias(g, s);

    expect((await avisarCargo(g, '123456789', 'payment')).statusCode).toBe(200);

    expect(await cobrosDe(s)).toMatchObject([{ estado: 'aplicado' }]);
  });
});
