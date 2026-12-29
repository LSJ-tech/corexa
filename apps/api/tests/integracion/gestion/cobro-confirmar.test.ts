import { createHmac, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  calcularNuevoVencimiento,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type EstadoRevision,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { confirmarCobro } from '../../../src/modules/cobro-en-linea/confirmar.js';
import { ErrorProveedorPagos } from '../../../src/modules/cobro-en-linea/proveedor.js';
import { registrarPago } from '../../../src/modules/pagos/servicio.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { contextoDeSistema } from '../../../src/modules/recordatorios/generar.js';
import { crearAppDePrueba, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * Confirmar un pago en línea y aplicarlo. El aviso, la vuelta del socio y la tarea programada
 * no le creen a nadie: consultan el pago al proveedor y lo aplican con `registrarPago`.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

let direccion = 0;
/** Cada solicitud usa su propia IP: así no comparten el límite. */
const otraIp = () => {
  direccion += 1;
  return `10.31.${String(Math.floor(direccion / 250))}.${String((direccion % 250) + 1)}`;
};

const PRECIO = 25_000;
const HORA_MS = 3_600_000;

interface Opciones {
  /** Cuántos días falta para el vencimiento (negativo: ya venció). */
  vencimientoEnDias?: number;
  precioEspecial?: number;
  periodos?: number;
  /** La aplicación donde se abre el cobro (cada una tiene su proveedor simulado). */
  en?: AppDePrueba;
}

/** Un gimnasio Pro conectado, un socio con plan mensual por vencer y su cobro ya abierto. */
async function escenario(opciones: Opciones = {}) {
  const en = opciones.en ?? prueba;
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: ['cobro_en_linea'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const creada = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  const dia = sumarDias(hoyEnChile(), opciones.vencimientoEnDias ?? 1);
  const membresia = await migrador.prisma.membresia.update({
    where: { id: creada.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento: fechaADate(dia),
      ...(opciones.precioEspecial === undefined
        ? {}
        : { precioEspecial: opciones.precioEspecial, motivoPrecioEspecial: 'Convenio' }),
    },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, {
    conectada: true,
    vendedorId: en.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * HORA_MS),
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  const respuesta = await en.app.inject({
    method: 'POST',
    url: `/v1/pagar/${enlace.codigo}/cobros`,
    headers: { origin: origen },
    remoteAddress: otraIp(),
    payload: { periodos: opciones.periodos ?? 1 },
  });
  expect(respuesta.statusCode).toBe(200);
  const cobro = await migrador.prisma.cobroEnLinea.findFirstOrThrow({
    where: { membresiaId: membresia.id },
  });
  return {
    gimnasio,
    planComercial,
    admin,
    plan,
    socio,
    membresia,
    vencimiento: dia,
    cuenta,
    enlace,
    cobro,
  };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

interface OpcionesAviso {
  en?: AppDePrueba;
  cabeceras?: Record<string, string>;
  tipo?: string;
}

/** El aviso de Mercado Pago: sin sesión ni Origin, con el id del pago en la URL y el cuerpo. */
const avisar = (codigoAviso: string, pagoId: string, opciones: OpcionesAviso = {}) => {
  const tipo = opciones.tipo ?? 'payment';
  return (opciones.en ?? prueba).app.inject({
    method: 'POST',
    url: `/v1/cobro-en-linea/avisos/${codigoAviso}?data.id=${pagoId}&type=${tipo}`,
    remoteAddress: otraIp(),
    headers: opciones.cabeceras ?? {},
    payload: { action: 'payment.created', type: tipo, data: { id: pagoId } },
  });
};

const revisar = (
  codigo: string,
  cobroId: string,
  origin: string | null = origen,
  cuerpo: object = {},
) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/pagar/${codigo}/cobros/${cobroId}/revisar`,
    headers: origin === null ? {} : { origin },
    remoteAddress: otraIp(),
    payload: cuerpo,
  });

const confirmar = (e: Escenario, ahora = new Date(), pagoProveedorId?: string) =>
  confirmarCobro(
    { prisma: app.prisma, proveedor: prueba.pagos, config: prueba.config, ahora },
    {
      gimnasioId: e.gimnasio.id,
      cobroId: e.cobro.id,
      ...(pagoProveedorId === undefined ? {} : { pagoProveedorId }),
    },
  );

const cobroDe = (e: Escenario) =>
  migrador.prisma.cobroEnLinea.findUniqueOrThrow({ where: { id: e.cobro.id } });

const pagosDe = (e: Escenario) =>
  migrador.prisma.pago.findMany({
    where: { membresiaId: e.membresia.id },
    orderBy: { id: 'asc' },
  });

const membresiaDe = (e: Escenario) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });

const vencimientoDe = async (e: Escenario) => dateAFecha((await membresiaDe(e)).vencimiento);

const unMesDespues = (vencimiento: FechaISO, periodos = 1) =>
  calcularNuevoVencimiento({
    vencimiento,
    fechaPago: hoyEnChile(),
    plan: { duracionDias: 30, duracionMeses: 1 },
    diaPago: diaDe(vencimiento),
    periodos,
  });

/** Un pago en recepción, por la misma función que usa el panel. */
const pagarEnRecepcion = (e: Escenario) =>
  enContexto(app.prisma, { gimnasioId: e.gimnasio.id, usuarioId: e.admin.id }, (tx) =>
    registrarPago(tx, {
      socioId: e.socio.id,
      usuarioId: e.admin.id,
      gimnasioId: e.gimnasio.id,
      datos: {
        monto: PRECIO,
        medio: 'efectivo',
        fechaPago: hoyEnChile(),
        referencia: null,
        periodos: 1,
        confirmarPagoRepetido: false,
        vencimientoEsperado: unMesDespues(e.vencimiento),
      },
    }),
  );

async function esperarSinPago(e: Escenario, estado: string, motivo: string | null = null) {
  expect(await cobroDe(e)).toMatchObject({ estado, motivo, pagoId: null });
  expect(await pagosDe(e)).toHaveLength(0);
  expect(await vencimientoDe(e)).toBe(e.vencimiento);
}

describe('confirmar y aplicar un pago en línea', () => {
  it('un pago aprobado se aplica: mueve el vencimiento, queda medio link sin registrado_por y deja el aviso pago_recibido', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);

    const respuesta = await avisar(e.cuenta.codigoAviso, pago.id);
    expect(respuesta.statusCode).toBe(200);

    const pagos = await pagosDe(e);
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({
      medio: 'link',
      registradoPorId: null,
      monto: PRECIO,
      referencia: `MP ${pago.id}`,
      fechaPago: fechaADate(hoyEnChile()),
      claveEnvio: e.cobro.id,
      anulado: false,
    });
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
    expect(await cobroDe(e)).toMatchObject({
      estado: 'aplicado',
      motivo: null,
      pagoId: pagos[0]?.id,
      proveedorPagoId: pago.id,
    });
    const avisos = await migrador.prisma.recordatorio.findMany({
      where: { membresiaId: e.membresia.id, tipo: 'pago_recibido' },
    });
    expect(avisos).toHaveLength(1);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR },
    });
    expect(auditoria.usuarioId).toBeNull();
  });

  it('el mismo aviso dos veces aplica una sola vez', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect(await confirmar(e)).toBe('sin_cambios');

    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });

  it('aviso y revisión simultáneos (Promise.all) aplican una sola vez', async () => {
    // Varias veces: una sola pasada podría no llegar a cruzar las transacciones.
    for (let vuelta = 0; vuelta < 5; vuelta += 1) {
      const e = await escenario({ vencimientoEnDias: -70, periodos: 2 });
      const pago = prueba.pagos.aprobar(e.cobro.id);

      const [aviso, vuelta1, otro, vuelta2] = await Promise.all([
        avisar(e.cuenta.codigoAviso, pago.id),
        revisar(e.enlace.codigo, e.cobro.id),
        avisar(e.cuenta.codigoAviso, pago.id),
        confirmar(e),
      ]);
      expect(aviso.statusCode).toBe(200);
      expect(otro.statusCode).toBe(200);
      expect(vuelta1.json<EstadoRevision>()).toEqual({ estado: 'aplicado' });
      expect(['aplicado', 'sin_cambios']).toContain(vuelta2);

      expect(await pagosDe(e)).toHaveLength(1);
      expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento, 2));
      expect((await cobroDe(e)).estado).toBe('aplicado');
    }
  });

  it('pago en recepción entre medio deja el cobro por_revisar con "ya cambió el vencimiento" y no crea otro pago', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);
    await pagarEnRecepcion(e);

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);

    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      motivo: 'ya cambió el vencimiento',
      pagoId: null,
      proveedorPagoId: pago.id,
    });
    const pagos = await pagosDe(e);
    expect(pagos.map((p) => p.medio)).toEqual(['efectivo']);
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
  });

  it('cambio de plan, membresía congelada o terminada quedan por_revisar sin pago', async () => {
    const otroPlan = await escenario();
    const plan = await migrador.prisma.plan.create({
      data: {
        gimnasioId: otroPlan.gimnasio.id,
        nombre: `Trimestral ${randomUUID().slice(0, 6)}`,
        precio: 60_000,
        duracionDias: 90,
        duracionMeses: 3,
      },
    });
    const congelada = await escenario();
    const terminada = await escenario();
    await migrador.prisma.membresia.update({
      where: { id: otroPlan.membresia.id },
      data: { planId: plan.id },
    });
    await migrador.prisma.membresia.update({
      where: { id: congelada.membresia.id },
      data: { estado: 'congelada' },
    });
    await migrador.prisma.membresia.update({
      where: { id: terminada.membresia.id },
      data: { estado: 'terminada' },
    });
    // Con la anterior terminada, el plan nuevo no puede recibir el pago del cobro viejo.
    const nueva = await crearMembresia(migrador.prisma, {
      gimnasioId: terminada.gimnasio.id,
      socioId: terminada.socio.id,
      planId: terminada.plan.id,
      creadoPorId: terminada.admin.id,
    });

    for (const e of [otroPlan, congelada, terminada]) {
      const pago = prueba.pagos.aprobar(e.cobro.id);
      expect(await confirmar(e, new Date(), pago.id)).toBe('por_revisar');
      await esperarSinPago(e, 'por_revisar', 'ya cambió el vencimiento');
    }
    expect(await migrador.prisma.pago.count({ where: { membresiaId: nueva.id } })).toBe(0);
  });

  it('si registrarPago ya no acepta esos periodos, queda por_revisar con su mensaje', async () => {
    const e = await escenario({ vencimientoEnDias: -70, periodos: 3 });
    const pago = prueba.pagos.aprobar(e.cobro.id);
    // El plan pasó de meses a días con el cobro abierto: ya no se pueden pagar tres periodos.
    await migrador.prisma.plan.update({
      where: { id: e.plan.id },
      data: { duracionMeses: null },
    });

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);

    await esperarSinPago(e, 'por_revisar', 'Este socio solo puede pagar un periodo.');
    expect((await cobroDe(e)).proveedorPagoId).toBe(pago.id);
  });

  it('monto distinto, moneda distinta u otro vendedor quedan por_revisar sin pago', async () => {
    for (const [cambios, motivo] of [
      [{ monto: PRECIO - 1 }, 'monto distinto'],
      [{ moneda: 'ARS' }, 'moneda distinta'],
      [{ vendedorId: '999' }, 'otra cuenta'],
    ] as const) {
      const e = await escenario();
      const pago = prueba.pagos.aprobar(e.cobro.id, cambios);

      expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
      await esperarSinPago(e, 'por_revisar', motivo);
      expect((await revisar(e.enlace.codigo, e.cobro.id)).json<EstadoRevision>()).toEqual({
        estado: 'confirmando',
      });
    }
  });

  it('un aviso con el codigoAviso de A y un pago cuya referencia es un cobro de B no aplica nada', async () => {
    const a = await escenario();
    const b = await escenario();
    const pago = prueba.pagos.aprobar(b.cobro.id);

    const respuesta = await avisar(a.cuenta.codigoAviso, pago.id);
    expect(respuesta.statusCode).toBe(200);
    await esperarSinPago(a, 'creado');
    await esperarSinPago(b, 'creado');

    // Un código de avisos que no existe responde igual y no hace nada.
    const desconocido = await avisar('z'.repeat(22), pago.id);
    expect(desconocido.statusCode).toBe(200);
    expect(desconocido.body).toBe(respuesta.body);
    await esperarSinPago(b, 'creado');

    // Con el código de su propio gimnasio sí se aplica.
    expect((await avisar(b.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await cobroDe(b)).estado).toBe('aplicado');
  });

  it('un plan rebajado a Básico con un cobro aprobado igual se aplica', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);
    await migrador.prisma.planComercial.update({
      where: { id: e.planComercial.id },
      data: { funciones: [] },
    });
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { encendido: false },
    });

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await cobroDe(e)).estado).toBe('aplicado');
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
  });

  it('un moroso con precio especial: se aplica y pierde el especial (auditado)', async () => {
    const e = await escenario({ vencimientoEnDias: -70, periodos: 3, precioEspecial: 10_000 });
    expect(e.cobro.monto).toBe(3 * PRECIO);
    const pago = prueba.pagos.aprobar(e.cobro.id);

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);

    expect((await cobroDe(e)).estado).toBe('aplicado');
    const membresia = await membresiaDe(e);
    expect(membresia.precioEspecial).toBeNull();
    expect(membresia.motivoPrecioEspecial).toBeNull();
    expect(dateAFecha(membresia.vencimiento)).toBe(unMesDespues(e.vencimiento, 3));
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR },
    });
    expect(auditoria.datos).toMatchObject({ precioEspecial: { antes: 10_000, despues: null } });
  });

  it('rechazado queda rechazado; sin pago tras expira_en + 2 h queda vencido', async () => {
    const rechazado = await escenario();
    const pago = prueba.pagos.aprobar(rechazado.cobro.id, { estado: 'rechazado' });
    expect((await avisar(rechazado.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    await esperarSinPago(rechazado, 'rechazado');
    expect(
      (await revisar(rechazado.enlace.codigo, rechazado.cobro.id)).json<EstadoRevision>(),
    ).toEqual({ estado: 'rechazado' });

    const sinPago = await escenario();
    const limite = sinPago.cobro.expiraEn.getTime() + 2 * HORA_MS;
    expect(await confirmar(sinPago, new Date(limite - 60_000))).toBe('sin_cambios');
    await esperarSinPago(sinPago, 'creado');
    expect(await confirmar(sinPago, new Date(limite + 60_000))).toBe('vencido');
    await esperarSinPago(sinPago, 'vencido');

    // Con un pago pendiente no vence: todavía puede aprobarse.
    const pendiente = await escenario();
    prueba.pagos.aprobar(pendiente.cobro.id, { estado: 'pendiente' });
    const despues = new Date(pendiente.cobro.expiraEn.getTime() + 3 * HORA_MS);
    expect(await confirmar(pendiente, despues)).toBe('sin_cambios');
    await esperarSinPago(pendiente, 'creado');
  });

  it('un intento rechazado y después uno aprobado en el mismo cobro se aplica', async () => {
    const e = await escenario();
    const rechazado = prueba.pagos.aprobar(e.cobro.id, { estado: 'rechazado' });
    await avisar(e.cuenta.codigoAviso, rechazado.id);
    expect((await cobroDe(e)).estado).toBe('rechazado');

    const aprobado = prueba.pagos.aprobar(e.cobro.id);
    await avisar(e.cuenta.codigoAviso, aprobado.id);

    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: aprobado.id });
    expect(await pagosDe(e)).toHaveLength(1);
    // El aviso atrasado del intento rechazado ya no cambia nada.
    await avisar(e.cuenta.codigoAviso, rechazado.id);
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });

  it('un segundo pago aprobado del mismo cobro no se aplica y queda por revisar', async () => {
    const e = await escenario({ vencimientoEnDias: -70 });
    const primero = prueba.pagos.aprobar(e.cobro.id);
    await avisar(e.cuenta.codigoAviso, primero.id);
    const segundo = prueba.pagos.aprobar(e.cobro.id);
    await avisar(e.cuenta.codigoAviso, segundo.id);

    const pagos = await pagosDe(e);
    expect(pagos).toHaveLength(1);
    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      motivo: 'pago repetido',
      pagoId: pagos[0]?.id,
      proveedorPagoId: primero.id,
    });
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
  });

  it('devolución de un cobro aplicado lo deja por_revisar y no anula el pago', async () => {
    for (const [cambiar, motivo] of [
      [(id: string) => prueba.pagos.devolver(id), 'devolución en Mercado Pago'],
      [(id: string) => prueba.pagos.contracargar(id), 'contracargo'],
    ] as const) {
      const e = await escenario();
      const pago = prueba.pagos.aprobar(e.cobro.id);
      await avisar(e.cuenta.codigoAviso, pago.id);
      cambiar(pago.id);

      expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);

      const [aplicado] = await pagosDe(e);
      expect(aplicado?.anulado).toBe(false);
      expect(await cobroDe(e)).toMatchObject({
        estado: 'por_revisar',
        motivo,
        pagoId: aplicado?.id,
        proveedorPagoId: pago.id,
      });
      expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
    }
  });

  it('con MP_WEBHOOK_SECRET y firma inválida, el aviso responde 401; sin cabecera de firma se procesa igual, porque siempre se consulta a Mercado Pago', async () => {
    const secreto = 'secreto-de-prueba-del-webhook';
    const conSecreto = await crearAppDePrueba(undefined, { MP_WEBHOOK_SECRET: secreto });
    try {
      const firmar = (pagoId: string, clave: string) => {
        const ts = '1760000000';
        const v1 = createHmac('sha256', clave)
          .update(`id:${pagoId};request-id:solicitud-1;ts:${ts};`)
          .digest('hex');
        return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'solicitud-1' };
      };
      const e = await escenario({ en: conSecreto });
      const pago = conSecreto.pagos.aprobar(e.cobro.id);

      const falsa = await avisar(e.cuenta.codigoAviso, pago.id, {
        en: conSecreto,
        cabeceras: firmar(pago.id, 'otro-secreto'),
      });
      expect(falsa.statusCode).toBe(401);
      await esperarSinPago(e, 'creado');

      const buena = await avisar(e.cuenta.codigoAviso, pago.id, {
        en: conSecreto,
        cabeceras: firmar(pago.id, secreto),
      });
      expect(buena.statusCode).toBe(200);
      expect((await cobroDe(e)).estado).toBe('aplicado');

      const otro = await escenario({ en: conSecreto });
      const sinFirma = conSecreto.pagos.aprobar(otro.cobro.id);
      const respuesta = await avisar(otro.cuenta.codigoAviso, sinFirma.id, { en: conSecreto });
      expect(respuesta.statusCode).toBe(200);
      expect((await cobroDe(otro)).estado).toBe('aplicado');
    } finally {
      await conSecreto.cerrar();
    }
  });

  it('un error transitorio del proveedor responde 503 (Mercado Pago reintenta) y no cambia el cobro', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);

    prueba.pagos.fallarProximo(true);
    const fallida = await avisar(e.cuenta.codigoAviso, pago.id);
    expect(fallida.statusCode).toBe(503);
    expect(fallida.body).not.toMatch(/token|ErrorProveedor/i);
    await esperarSinPago(e, 'creado');

    // Un rechazo definitivo del proveedor no se reintenta.
    prueba.pagos.fallarProximo(false);
    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    await esperarSinPago(e, 'creado');

    // En la vuelta del socio, la falla se ve como "confirmando".
    prueba.pagos.fallarProximo(true);
    const vuelta = await revisar(e.enlace.codigo, e.cobro.id);
    expect(vuelta.statusCode).toBe(200);
    expect(vuelta.json<EstadoRevision>()).toEqual({ estado: 'confirmando' });

    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });

  it('un error interno al aplicar responde 5xx y el reintento aplica una sola vez', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);
    // Una falla de la base justo al registrar el pago de este gimnasio.
    await migrador.prisma.$executeRawUnsafe(`
      CREATE FUNCTION prueba_falla_al_pagar() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'falla interna de prueba'; END $$`);
    try {
      await migrador.prisma.$executeRawUnsafe(`
        CREATE TRIGGER prueba_falla_al_pagar BEFORE INSERT ON pagos FOR EACH ROW
        WHEN (NEW.gimnasio_id = '${e.gimnasio.id}') EXECUTE FUNCTION prueba_falla_al_pagar()`);
      const desde = prueba.lineasLog.length;

      const fallida = await avisar(e.cuenta.codigoAviso, pago.id);

      expect(fallida.statusCode).toBe(500);
      expect(fallida.body).not.toMatch(/falla interna|pagos|prisma/i);
      expect(prueba.lineasLog.slice(desde).join('')).not.toMatch(
        /token-de-prueba|refresco-de-prueba|payment\.created/,
      );
      await esperarSinPago(e, 'creado');
    } finally {
      await migrador.prisma.$executeRawUnsafe('DROP FUNCTION prueba_falla_al_pagar() CASCADE');
    }

    // Mercado Pago vuelve a avisar, y otra vez más: se aplica una sola vez.
    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect(await pagosDe(e)).toHaveLength(1);
    expect((await cobroDe(e)).estado).toBe('aplicado');
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
  });

  it('un aviso de otro tema, sin datos o con otro formato responde 200 y no hace nada', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);
    const url = `/v1/cobro-en-linea/avisos/${e.cuenta.codigoAviso}`;

    expect(
      (await avisar(e.cuenta.codigoAviso, pago.id, { tipo: 'merchant_order' })).statusCode,
    ).toBe(200);
    for (const [ruta, payload, tipo] of [
      [url, '', 'application/json'],
      [url, 'no es json', 'application/json'],
      [url, 'a=1', 'application/x-www-form-urlencoded'],
      [`${url}?topic=payment&id=../../oauth`, '', 'text/plain'],
    ] as const) {
      const respuesta = await prueba.app.inject({
        method: 'POST',
        url: ruta,
        remoteAddress: otraIp(),
        headers: { 'content-type': tipo },
        payload,
      });
      expect(respuesta.statusCode).toBe(200);
    }
    await esperarSinPago(e, 'creado');

    // El formato antiguo (`topic` e `id` en la URL) también se entiende.
    const antiguo = await prueba.app.inject({
      method: 'POST',
      url: `${url}?topic=payment&id=${pago.id}`,
      remoteAddress: otraIp(),
    });
    expect(antiguo.statusCode).toBe(200);
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });

  it('la revisión a la vuelta exige el origen del panel y un cobro de ese enlace', async () => {
    const e = await escenario();
    const otro = await escenario();
    prueba.pagos.aprobar(e.cobro.id);

    expect((await revisar(e.enlace.codigo, e.cobro.id, null)).statusCode).toBe(403);
    const inexistente = await revisar('A'.repeat(22), e.cobro.id);
    expect(inexistente.statusCode).toBe(404);
    for (const [codigo, cobroId] of [
      [otro.enlace.codigo, e.cobro.id],
      [e.enlace.codigo, otro.cobro.id],
      [e.enlace.codigo, randomUUID()],
      [e.enlace.codigo, 'no-es-un-id'],
    ] as const) {
      const respuesta = await revisar(codigo, cobroId);
      expect(respuesta.statusCode).toBe(404);
      expect(respuesta.body).toBe(inexistente.body);
    }
    await esperarSinPago(e, 'creado');

    const propia = await revisar(e.enlace.codigo, e.cobro.id);
    expect(propia.statusCode).toBe(200);
    expect(propia.json<EstadoRevision>()).toEqual({ estado: 'aplicado' });
    expect(propia.headers['cache-control']).toBe('no-store');
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('la tarea programada revisa los cobros creado de las últimas 48 h, también fuera de la ventana de envío', async () => {
    // El job recorre todos los gimnasios activos: aquí solo los de esta prueba.
    await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
    // 06:00 UTC son las 02:00 o 03:00 en Chile: nunca se envía a esa hora.
    const ahora = new Date(`${hoyEnChile()}T06:00:00Z`);
    const reciente = await escenario();
    const antiguo = await escenario();
    prueba.pagos.aprobar(reciente.cobro.id);
    prueba.pagos.aprobar(antiguo.cobro.id);
    await migrador.prisma.cobroEnLinea.update({
      where: { id: antiguo.cobro.id },
      data: { creadoEn: new Date(ahora.getTime() - 49 * HORA_MS) },
    });
    const ejecutar = () =>
      ejecutarRecordatorios({
        prisma: app.prisma,
        enlaces: ENLACES_PRUEBA,
        canales: canalesFake(),
        ahora,
        reloj: () => ahora,
        bloquear: () => app.intentarBloqueo('prueba:cobros'),
        pagos: { proveedor: prueba.pagos, config: prueba.config },
      });

    const resultado = await ejecutar();

    expect(resultado.estado).toBe('fuera_de_ventana');
    expect(resultado.resumen).toMatchObject({ cobrosRevisados: 1, errores: 0, enviados: 0 });
    expect((await cobroDe(reciente)).estado).toBe('aplicado');
    expect((await cobroDe(antiguo)).estado).toBe('creado');

    // Repetirla no aplica dos veces.
    expect((await ejecutar()).resumen.cobrosRevisados).toBe(0);
    expect(await pagosDe(reciente)).toHaveLength(1);

    // Si el proveedor falla con un gimnasio, los demás se revisan igual.
    const primero = await escenario();
    const segundo = await escenario();
    prueba.pagos.aprobar(primero.cobro.id);
    prueba.pagos.aprobar(segundo.cobro.id);
    prueba.pagos.fallarProximo(true);

    const conFalla = await ejecutar();

    expect(conFalla.resumen).toMatchObject({ cobrosRevisados: 1, errores: 0 });
    const estados = [(await cobroDe(primero)).estado, (await cobroDe(segundo)).estado];
    expect(estados.sort()).toEqual(['aplicado', 'creado']);
  });

  it('la tarea aplica una sola vez un cobro rechazado cuyo pago aprobado no avisó', async () => {
    await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
    const e = await escenario();
    const rechazado = prueba.pagos.aprobar(e.cobro.id, { estado: 'rechazado' });
    await avisar(e.cuenta.codigoAviso, rechazado.id);
    expect((await cobroDe(e)).estado).toBe('rechazado');
    const ahora = new Date(`${hoyEnChile()}T06:00:00Z`);
    const ejecutar = () =>
      ejecutarRecordatorios({
        prisma: app.prisma,
        enlaces: ENLACES_PRUEBA,
        canales: canalesFake(),
        ahora,
        reloj: () => ahora,
        bloquear: () => app.intentarBloqueo('prueba:cobros'),
        pagos: { proveedor: prueba.pagos, config: prueba.config },
      });

    // Mientras solo esté el intento rechazado, nada cambia.
    expect((await ejecutar()).resumen).toMatchObject({ cobrosRevisados: 1, errores: 0 });
    await esperarSinPago(e, 'rechazado');

    // Pagó con otra tarjeta, el aviso se perdió y el socio no volvió a la página.
    const aprobado = prueba.pagos.aprobar(e.cobro.id);
    await ejecutar();
    await ejecutar();

    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: aprobado.id });
    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vencimientoDe(e)).toBe(unMesDespues(e.vencimiento));
  });

  it('sin cobro en línea (PAGOS_MODO apagado) la tarea no revisa cobros', async () => {
    await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
    const e = await escenario();
    prueba.pagos.aprobar(e.cobro.id);
    const ahora = new Date(`${hoyEnChile()}T06:00:00Z`);

    const resultado = await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales: canalesFake(),
      ahora,
      reloj: () => ahora,
      bloquear: () => app.intentarBloqueo('prueba:cobros'),
      pagos: null,
    });

    expect(resultado.resumen.cobrosRevisados).toBe(0);
    await esperarSinPago(e, 'creado');
  });

  it('con la cuenta desconectada el cobro queda como estaba', async () => {
    const e = await escenario();
    prueba.pagos.aprobar(e.cobro.id);
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: {
        encendido: false,
        vendedorId: null,
        accessTokenCifrado: null,
        refreshTokenCifrado: null,
        tokenExpiraEn: null,
      },
    });

    expect(await confirmar(e)).toBe('sin_cambios');
    expect(
      await confirmarCobro(
        {
          prisma: app.prisma,
          proveedor: prueba.pagos,
          config: prueba.config,
          ahora: new Date(),
        },
        { gimnasioId: e.gimnasio.id, cobroId: randomUUID() },
      ),
    ).toBe('sin_cambios');
    await esperarSinPago(e, 'creado');
    await expect(
      enContexto(app.prisma, contextoDeSistema(e.gimnasio.id), (tx) => tx.pago.count()),
    ).resolves.toBe(0);
  });
});

/** El cobro venció hace 3 horas: sin un pago a la vista, pasaría a `vencido`. */
const vencerHaceHoras = (e: Escenario) =>
  migrador.prisma.cobroEnLinea.update({
    where: { id: e.cobro.id },
    data: { expiraEn: new Date(Date.now() - 3 * HORA_MS) },
  });

/** El socio vuelve de Mercado Pago con el número de su pago en la dirección. */
const volverCon = (e: Escenario, pagoProveedorId: string) =>
  revisar(e.enlace.codigo, e.cobro.id, origen, { pagoProveedorId });

describe('el id del cobro en mayúsculas', () => {
  it('es el mismo cobro: el pago aprobado de un cobro vencido hace horas se aplica', async () => {
    const directo = await escenario();
    prueba.pagos.aprobar(directo.cobro.id);
    await vencerHaceHoras(directo);

    const resultado = await confirmarCobro(
      { prisma: app.prisma, proveedor: prueba.pagos, config: prueba.config, ahora: new Date() },
      { gimnasioId: directo.gimnasio.id, cobroId: directo.cobro.id.toUpperCase() },
    );

    expect(resultado).toBe('aplicado');
    expect((await cobroDe(directo)).estado).toBe('aplicado');

    const vuelta = await escenario();
    prueba.pagos.aprobar(vuelta.cobro.id);
    await vencerHaceHoras(vuelta);
    const respuesta = await revisar(vuelta.enlace.codigo, vuelta.cobro.id.toUpperCase());
    expect(respuesta.json<EstadoRevision>()).toEqual({ estado: 'aplicado' });
    expect((await cobroDe(vuelta)).estado).toBe('aplicado');
  });
});

describe('la vuelta con el número del pago', () => {
  it('rechazada una tarjeta y aprobada otra, se aplica aunque la búsqueda todavía no la muestre', async () => {
    const e = await escenario();
    const rechazado = prueba.pagos.aprobar(e.cobro.id, { estado: 'rechazado' });
    await avisar(e.cuenta.codigoAviso, rechazado.id);
    expect((await cobroDe(e)).estado).toBe('rechazado');
    const aprobado = prueba.pagos.aprobar(e.cobro.id);
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockResolvedValue([rechazado]);

    const respuesta = await volverCon(e, aprobado.id);

    expect(respuesta.json<EstadoRevision>()).toEqual({ estado: 'aplicado' });
    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: aprobado.id });
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('con el número del intento rechazado, el aprobado que muestra la búsqueda se aplica', async () => {
    const e = await escenario();
    const rechazado = prueba.pagos.aprobar(e.cobro.id, { estado: 'rechazado' });
    const aprobado = prueba.pagos.aprobar(e.cobro.id);

    await volverCon(e, rechazado.id);

    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: aprobado.id });
  });

  it('un número ajeno, desconocido o mal escrito no cambia nada', async () => {
    const e = await escenario();
    const otro = await escenario();
    const ajenos = [
      prueba.pagos.aprobar(otro.cobro.id).id,
      prueba.pagos.aprobar(otro.cobro.id, { monto: 1 }).id,
      prueba.pagos.aprobar(otro.cobro.id, { estado: 'rechazado' }).id,
      prueba.pagos.aprobar(otro.cobro.id, { estado: 'devuelto' }).id,
      '123456',
      '../../oauth',
      'x'.repeat(41),
    ];

    for (const pagoId of ajenos) {
      const respuesta = await volverCon(e, pagoId);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json<EstadoRevision>()).toEqual({ estado: 'confirmando' });
    }

    await esperarSinPago(e, 'creado');
    await esperarSinPago(otro, 'creado');
  });

  it('un pago de otra cuenta que solo llega por la dirección no deja el cobro por revisar', async () => {
    const e = await escenario();
    const deOtraCuenta = prueba.pagos.aprobar(e.cobro.id, { vendedorId: '999' });
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockResolvedValue([]);

    await volverCon(e, deOtraCuenta.id);

    await esperarSinPago(e, 'creado');
  });

  it('un número que el proveedor rechaza consultar no impide buscar el pago del cobro', async () => {
    const e = await escenario();
    prueba.pagos.aprobar(e.cobro.id);
    vi.spyOn(prueba.pagos, 'consultarPago').mockRejectedValue(new ErrorProveedorPagos(false));

    const respuesta = await volverCon(e, '123456');

    expect(respuesta.json<EstadoRevision>()).toEqual({ estado: 'aplicado' });
  });

  it('si el proveedor no responde al consultar ese número, el cobro no se da por vencido', async () => {
    const e = await escenario();
    const aprobado = prueba.pagos.aprobar(e.cobro.id);
    await vencerHaceHoras(e);
    vi.spyOn(prueba.pagos, 'consultarPago').mockRejectedValue(new ErrorProveedorPagos(true));
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockResolvedValue([]);

    const respuesta = await volverCon(e, aprobado.id);

    expect(respuesta.json<EstadoRevision>()).toEqual({ estado: 'confirmando' });
    await esperarSinPago(e, 'creado');
  });
});

describe('avisos con el cobro en línea apagado en toda la instalación', () => {
  it('responde 503 para que Mercado Pago vuelva a avisar; lo que no es un pago sigue en 200', async () => {
    const e = await escenario();
    const pago = prueba.pagos.aprobar(e.cobro.id);
    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const aviso = await avisar(e.cuenta.codigoAviso, pago.id, { en: apagada });
      expect(aviso.statusCode).toBe(503);
      expect(aviso.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'Intenta de nuevo más tarde.',
      );
      // Un código que no existe recibe lo mismo: no se revela cuáles existen.
      expect((await avisar('A'.repeat(22), pago.id, { en: apagada })).statusCode).toBe(503);

      const otroTema = await avisar(e.cuenta.codigoAviso, pago.id, {
        en: apagada,
        tipo: 'merchant_order',
      });
      expect(otroTema.statusCode).toBe(200);
      const malId = await avisar(e.cuenta.codigoAviso, '..%2Foauth', { en: apagada });
      expect(malId.statusCode).toBe(200);
      await esperarSinPago(e, 'creado');
    } finally {
      await apagada.cerrar();
    }
    // Encendido de nuevo, el reintento se aplica; un código desconocido sigue en 200.
    expect((await avisar('A'.repeat(22), pago.id)).statusCode).toBe(200);
    expect((await avisar(e.cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });
});
