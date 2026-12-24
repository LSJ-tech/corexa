import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  MOTIVOS_COBRO,
  sumarDias,
  type DetalleGimnasioPlataforma,
  type FechaISO,
  type MiSuscripcion,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MS_ESPERA_SIN_PAGO } from '../../../src/modules/cobro-en-linea/cobros.js';
import type { PagoProveedor } from '../../../src/modules/cobro-en-linea/proveedor.js';
import { confirmarCobroCorexa } from '../../../src/modules/pago-corexa/confirmar.js';
import { conToken, crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import {
  abrirCobro,
  conectarCuentaCorexa,
  crearGimnasioConSuscripcion,
  iniciarSesion,
  PRECIO_COREXA,
  revisarPago,
  unMesMas,
  type DatosSuscripcion,
} from '../../apoyo/pago-corexa.js';

/**
 * Confirmar el pago de la mensualidad de COREXA: se consulta a Mercado Pago y se aplica con
 * `registrarPagoSuscripcion`. Lo que no coincide queda por revisar; nada se anula solo.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;

async function limpiar() {
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

beforeEach(async () => {
  await limpiar();
  await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await limpiar();
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

async function escenario(datos?: DatosSuscripcion) {
  const e = await crearGimnasioConSuscripcion(prueba, migrador.prisma, datos);
  const cobro = await abrirCobro(prueba, migrador.prisma, e);
  return { ...e, cobro };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

const aprobar = (e: Escenario, cambios?: Partial<PagoProveedor>) =>
  prueba.pagos.aprobar(`corexa-${e.cobro.id}`, cambios);

const confirmar = (e: Escenario, pagoProveedorId?: string, ahora = new Date()) =>
  confirmarCobroCorexa(
    { prisma: app.prisma, proveedor: prueba.pagos, config: prueba.config, ahora },
    {
      gimnasioId: e.gimnasio.id,
      cobroId: e.cobro.id,
      ...(pagoProveedorId === undefined ? {} : { pagoProveedorId }),
    },
  );

const cobroDe = (e: Escenario) =>
  migrador.prisma.cobroCorexa.findUniqueOrThrow({ where: { id: e.cobro.id } });
const pagosDe = (e: Escenario) =>
  migrador.prisma.pagoSuscripcion.findMany({
    where: { gimnasioId: e.gimnasio.id },
    orderBy: { id: 'asc' },
  });
const vigenteDe = async (e: Escenario) => {
  const { vigenteHasta } = await migrador.prisma.suscripcion.findUniqueOrThrow({
    where: { gimnasioId: e.gimnasio.id },
  });
  return vigenteHasta === null ? null : dateAFecha(vigenteHasta);
};
const cambiarSuscripcion = (e: Escenario, data: object) =>
  migrador.prisma.suscripcion.update({ where: { gimnasioId: e.gimnasio.id }, data });

async function esperarPorRevisar(e: Escenario, motivo: string, pago: PagoProveedor) {
  const vigente = await vigenteDe(e);
  expect(await confirmar(e)).toBe('por_revisar');
  expect(await cobroDe(e)).toMatchObject({
    estado: 'por_revisar',
    motivo,
    proveedorPagoId: pago.id,
    pagoId: null,
  });
  expect(await pagosDe(e)).toHaveLength(0);
  expect(await vigenteDe(e)).toBe(vigente);
}

describe('aplicar un pago aprobado', () => {
  it('extiende la vigencia y deja un pago en línea, sin "registrado por" y auditado', async () => {
    const e = await escenario();
    const pago = aprobar(e);

    expect(await confirmar(e)).toBe('aplicado');

    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
    const [registrado] = await pagosDe(e);
    expect(registrado).toMatchObject({
      monto: PRECIO_COREXA,
      meses: 1,
      enLinea: true,
      registradoPorId: null,
      referencia: `Mercado Pago ${pago.id}`,
      claveEnvio: e.cobro.id,
    });
    expect(await cobroDe(e)).toMatchObject({
      estado: 'aplicado',
      motivo: null,
      pagoId: registrado?.id,
      proveedorPagoId: pago.id,
    });
    const auditado = await migrador.prisma.auditoria.findMany({
      where: {
        gimnasioId: e.gimnasio.id,
        accion: ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_REGISTRAR,
      },
    });
    expect(auditado).toEqual([
      expect.objectContaining({ usuarioId: null, entidadId: registrado?.id }),
    ]);
  });

  it('el gimnasio y el superadmin lo ven como pago en línea', async () => {
    const e = await escenario();
    aprobar(e);
    await confirmar(e);
    const superadmin = await iniciarSesion(prueba, migrador.prisma, null, 'superadmin');
    const leer = (url: string, token: string) =>
      prueba.app.inject({ method: 'GET', url, remoteAddress: ipNueva(), headers: conToken(token) });

    const mia = (await leer('/v1/suscripcion', e.admin.token)).json<MiSuscripcion>();
    const detalle = (
      await leer(`/v1/plataforma/gimnasios/${e.gimnasio.id}`, superadmin.token)
    ).json<DetalleGimnasioPlataforma>();

    expect(mia.pagos.map((pago) => pago.enLinea)).toEqual([true]);
    expect(detalle.pagos.map((pago) => pago.enLinea)).toEqual([true]);
  });

  it('confirmar dos veces a la vez, y otra más después, crea un solo pago', async () => {
    const e = await escenario();
    const pago = aprobar(e);

    const resultados = await Promise.all([confirmar(e), confirmar(e, pago.id)]);
    expect(resultados.sort()).toEqual(['aplicado', 'sin_cambios']);
    expect(await confirmar(e)).toBe('sin_cambios');

    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
  });

  it('abierto a las 23:50 y aprobado después de medianoche cubre lo mismo que se mostró', async () => {
    // 23:50 del 24-01 en Chile.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-25T02:50:00Z') });
    await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId);
    const e = await escenario({ vigenteHasta: '2027-01-05' as FechaISO });
    expect(dateAFecha(e.cobro.fecha)).toBe('2027-01-24');
    vi.setSystemTime(new Date('2027-01-25T03:10:00Z'));
    expect(hoyEnChile()).toBe('2027-01-25');
    aprobar(e);

    expect(await confirmar(e)).toBe('aplicado');

    const [registrado] = await pagosDe(e);
    expect(registrado?.monto).toBe(e.cobro.monto);
    expect(dateAFecha(registrado?.fechaPago as Date)).toBe('2027-01-24');
    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
  });

  it('rechazado y después aprobado con otra tarjeta: se aplica', async () => {
    const e = await escenario();
    aprobar(e, { estado: 'rechazado' });
    expect(await confirmar(e)).toBe('rechazado');
    expect((await cobroDe(e)).estado).toBe('rechazado');
    aprobar(e);

    expect(await confirmar(e)).toBe('aplicado');
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('con los pagos apagados después de abrir, se aplica igual', async () => {
    const e = await escenario();
    await migrador.prisma.cuentaCorexa.update({ where: { id: 1 }, data: { encendido: false } });
    aprobar(e);

    expect(await confirmar(e)).toBe('aplicado');
  });

  it('con un número de pago que la búsqueda todavía no muestra, se aplica', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockResolvedValue([]);

    expect(await confirmar(e, pago.id)).toBe('aplicado');
  });
});

describe('lo que queda por revisar', () => {
  it.each([
    ['otro monto', { monto: 1 }, MOTIVOS_COBRO.monto],
    ['otra moneda', { moneda: 'USD' }, MOTIVOS_COBRO.moneda],
    ['otra cuenta', { vendedorId: '222' }, MOTIVOS_COBRO.cuenta],
  ])('%s', async (_caso, cambios, motivo) => {
    const e = await escenario();
    await esperarPorRevisar(e, motivo, aprobar(e, cambios));
  });

  it('el superadmin confirmó una transferencia mientras pagaba', async () => {
    const e = await escenario();
    await cambiarSuscripcion(e, { vigenteHasta: e.cobro.cubreHasta });
    await esperarPorRevisar(e, MOTIVOS_COBRO.cambio, aprobar(e));
  });

  it.each([
    ['cambió el precio', { precioMensual: 45_000 }],
    ['la suspendieron', { suspendidaEn: new Date(), motivoSuspension: 'Prueba' }],
    ['la cancelaron', { canceladaEn: new Date(), motivoCancelacion: 'Prueba' }],
  ])('entre abrir y pagar %s', async (_caso, cambios) => {
    const e = await escenario();
    await cambiarSuscripcion(e, cambios);
    await esperarPorRevisar(e, MOTIVOS_COBRO.cambio, aprobar(e));
  });

  it('si no se puede registrar el pago, queda con el mensaje del rechazo', async () => {
    const e = await escenario();
    await migrador.prisma.cobroCorexa.update({
      where: { id: e.cobro.id },
      data: { fecha: fechaADate(sumarDias(hoyEnChile(), 1)) },
    });
    await esperarPorRevisar(e, 'La fecha del pago no puede ser futura.', aprobar(e));
  });

  it('un segundo pago aprobado del mismo cobro queda como repetido y la vigencia avanza un mes', async () => {
    const e = await escenario();
    const primero = aprobar(e);
    await confirmar(e);
    const segundo = aprobar(e);

    expect(await confirmar(e, segundo.id)).toBe('por_revisar');

    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      motivo: MOTIVOS_COBRO.repetido,
      proveedorPagoId: primero.id,
    });
    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
  });

  it('dos cobros pagados (cambió el precio entre medio): el segundo no mueve la vigencia', async () => {
    const e = await escenario();
    await cambiarSuscripcion(e, { precioMensual: 45_000 });
    const otro = { ...e, cobro: await abrirCobro(prueba, migrador.prisma, e) };
    aprobar(otro);
    aprobar(e);

    expect(await confirmar(otro)).toBe('aplicado');
    expect(await confirmar(e)).toBe('por_revisar');

    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vigenteDe(e)).toBe(unMesMas(dateAFecha(e.cobro.vigenteDesde as Date)));
  });

  it.each([
    ['una devolución', 'devolver', MOTIVOS_COBRO.devuelto],
    ['un contracargo', 'contracargar', MOTIVOS_COBRO.contracargo],
  ] as const)('%s no anula el pago', async (_caso, accion, motivo) => {
    const e = await escenario();
    const pago = aprobar(e);
    await confirmar(e);
    prueba.pagos[accion](pago.id);

    expect(await confirmar(e)).toBe('por_revisar');

    expect(await cobroDe(e)).toMatchObject({ estado: 'por_revisar', motivo });
    expect(await pagosDe(e)).toEqual([expect.objectContaining({ anulado: false })]);
    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
  });

  it('un pago ya anotado en otro cobro no se aplica de nuevo ni falla', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    const pago = aprobar(e);
    await migrador.prisma.cobroCorexa.update({
      where: { id: ajeno.cobro.id },
      data: { proveedorPagoId: pago.id },
    });

    expect(await confirmar(e)).toBe('por_revisar');

    expect(await cobroDe(e)).toMatchObject({
      motivo: MOTIVOS_COBRO.repetido,
      proveedorPagoId: null,
    });
    expect(await pagosDe(e)).toHaveLength(0);
  });

  it.each(['por_revisar', 'resuelto'] as const)(
    'un cobro %s ya lo decide una persona',
    async (estado) => {
      const e = await escenario();
      await migrador.prisma.cobroCorexa.update({
        where: { id: e.cobro.id },
        data: { estado, resueltoPorId: e.admin.id, nota: 'Prueba' },
      });
      aprobar(e);

      expect(await confirmar(e)).toBe('sin_cambios');
      expect(await pagosDe(e)).toHaveLength(0);
    },
  );
});

describe('sin un pago aprobado', () => {
  it('pasado el plazo queda vencido, y un pago posterior igual se aplica', async () => {
    const e = await escenario();
    const limite = e.cobro.expiraEn.getTime() + MS_ESPERA_SIN_PAGO;
    expect(await confirmar(e, undefined, new Date(limite))).toBe('sin_cambios');
    expect(await confirmar(e, undefined, new Date(limite + 1))).toBe('vencido');
    expect((await cobroDe(e)).estado).toBe('vencido');
    aprobar(e);

    expect(await confirmar(e)).toBe('aplicado');
  });

  it('un número de pago de otro cobro no aplica nada', async () => {
    const e = await escenario();
    const otro = await escenario();
    const pago = aprobar(otro);

    expect(await confirmar(e, pago.id)).toBe('sin_cambios');

    expect((await cobroDe(e)).estado).toBe('creado');
    expect(await pagosDe(e)).toHaveLength(0);
    expect(await pagosDe(otro)).toHaveLength(0);
  });
});

describe('volver de Mercado Pago', () => {
  const estadoDe = async (e: Escenario, cuerpo?: object) => {
    const respuesta = await revisarPago(prueba, e.admin.token, e.cobro.id, cuerpo);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    return respuesta.json<unknown>();
  };

  it('consulta el pago y lo aplica', async () => {
    const e = await escenario();
    const pago = aprobar(e);

    expect(await estadoDe(e, { pagoProveedorId: pago.id })).toEqual({ estado: 'pagado' });
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('si al volver de un segundo pago ya estaba aplicado, lo deja en revisión', async () => {
    const e = await escenario();
    aprobar(e);
    await confirmar(e);
    const segundo = aprobar(e);

    expect(await estadoDe(e, { pagoProveedorId: segundo.id })).toEqual({ estado: 'en_revision' });
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('rechazado', async () => {
    const e = await escenario();
    aprobar(e, { estado: 'rechazado' });
    expect(await estadoDe(e)).toEqual({ estado: 'rechazado' });
  });

  it('sin pago todavía, o vencido, se sigue confirmando', async () => {
    const e = await escenario();
    expect(await estadoDe(e)).toEqual({ estado: 'confirmando' });
    await migrador.prisma.cobroCorexa.update({
      where: { id: e.cobro.id },
      data: { estado: 'vencido' },
    });
    expect(await estadoDe(e)).toEqual({ estado: 'confirmando' });
  });

  it('por revisar no dice el motivo', async () => {
    const e = await escenario();
    aprobar(e, { monto: 1 });
    expect(await estadoDe(e)).toEqual({ estado: 'en_revision' });
  });

  it('si Mercado Pago no responde, se sigue confirmando', async () => {
    const e = await escenario();
    aprobar(e);
    prueba.pagos.fallarSiguiente(true);
    expect(await estadoDe(e)).toEqual({ estado: 'confirmando' });
    expect((await cobroDe(e)).estado).toBe('creado');
  });

  it('el cobro de otro gimnasio no existe', async () => {
    const e = await escenario();
    const otro = await escenario();
    aprobar(otro);

    const respuesta = await revisarPago(prueba, e.admin.token, otro.cobro.id);

    expect(respuesta.statusCode).toBe(404);
    expect((await revisarPago(prueba, e.admin.token, 'no-es-un-id')).statusCode).toBe(404);
    expect((await cobroDe(otro)).estado).toBe('creado');
    expect(await pagosDe(otro)).toHaveLength(0);
  });
});
