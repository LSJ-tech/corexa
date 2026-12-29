import { createHmac, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  hoyEnChile,
  MOTIVOS_COBRO,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { CLAVE_AVISOS_VENCIMIENTO } from '../../../src/modules/avisos-corexa/ajustes.js';
import { MS_ESPERA_SIN_PAGO } from '../../../src/modules/cobro-en-linea/cobros.js';
import type { PagoProveedor } from '../../../src/modules/cobro-en-linea/proveedor.js';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { conToken, crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearCuentaCobro, crearGimnasio } from '../../apoyo/fabricas.js';
import {
  abrirCobro,
  conectarCuentaCorexa,
  crearGimnasioConSuscripcion,
  iniciarSesion,
  PRECIO_COREXA,
  type DatosSuscripcion,
} from '../../apoyo/pago-corexa.js';

/**
 * Los pagos de COREXA que se confirman solos (aviso de Mercado Pago y tarea programada) y los que
 * quedan por revisar para el superadmin.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;
let codigoAviso: string;
let superadmin: { id: string; token: string };

async function limpiar() {
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  superadmin = await iniciarSesion(prueba, migrador.prisma, null, 'superadmin');
});

beforeEach(async () => {
  await limpiar();
  ({ codigoAviso } = await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId));
});

afterEach(() => {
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

interface OpcionesAviso {
  tipo?: string;
  cabeceras?: Record<string, string>;
  en?: AppDePrueba;
  ruta?: string;
}

/** El aviso de Mercado Pago: sin sesión ni Origin, con el id del pago en la URL y el cuerpo. */
const avisar = (codigo: string, pagoId: string, opciones: OpcionesAviso = {}) => {
  const tipo = opciones.tipo ?? 'payment';
  return (opciones.en ?? prueba).app.inject({
    method: 'POST',
    url: `${opciones.ruta ?? '/v1/pago-corexa/avisos'}/${codigo}?data.id=${pagoId}&type=${tipo}`,
    remoteAddress: ipNueva(),
    headers: opciones.cabeceras ?? {},
    payload: { action: 'payment.created', type: tipo, data: { id: pagoId } },
  });
};

const cobroDe = (e: Escenario) =>
  migrador.prisma.cobroCorexa.findUniqueOrThrow({ where: { id: e.cobro.id } });
const pagosDe = (e: Escenario) =>
  migrador.prisma.pagoSuscripcion.findMany({ where: { gimnasioId: e.gimnasio.id } });
const vigenteDe = async (e: Escenario): Promise<FechaISO | null> => {
  const { vigenteHasta } = await migrador.prisma.suscripcion.findUniqueOrThrow({
    where: { gimnasioId: e.gimnasio.id },
  });
  return vigenteHasta === null ? null : dateAFecha(vigenteHasta);
};

async function esperarSinCambios(e: Escenario) {
  expect(await cobroDe(e)).toMatchObject({ estado: 'creado', proveedorPagoId: null });
  expect(await pagosDe(e)).toHaveLength(0);
}

describe('el aviso de Mercado Pago', () => {
  it('aplica el pago sin que el administrador vuelva, y repetido no lo duplica', async () => {
    const e = await escenario();
    const pago = aprobar(e);

    const respuesta = await avisar(codigoAviso, pago.id);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ recibido: true });
    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);
    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: pago.id });
    expect(await pagosDe(e)).toHaveLength(1);
    expect(await vigenteDe(e)).toBe(dateAFecha(e.cobro.cubreHasta));
  });

  it('con un código desconocido responde 200 sin consultar a Mercado Pago', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    const consulta = vi.spyOn(prueba.pagos, 'consultarPago');

    for (const codigo of ['A'.repeat(22), 'corto']) {
      const respuesta = await avisar(codigo, pago.id);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json()).toEqual({ recibido: true });
    }

    expect(consulta).not.toHaveBeenCalled();
    await esperarSinCambios(e);
  });

  it('con un tema ajeno, sin datos o con una referencia sin corexa- responde 200 sin cambios', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    // Como el de un socio: la referencia es el id del cobro, sin prefijo.
    const deSocio = aprobar(e, { referencia: e.cobro.id });
    const sinCobro = aprobar(e, { referencia: `corexa-${randomUUID()}` });
    const raro = aprobar(e, { referencia: `corexa-${'-'.repeat(36)}` });

    expect((await avisar(codigoAviso, pago.id, { tipo: 'merchant_order' })).statusCode).toBe(200);
    for (const id of [deSocio.id, sinCobro.id, raro.id, '123456']) {
      expect((await avisar(codigoAviso, id)).statusCode).toBe(200);
    }
    const sinDatos = await prueba.app.inject({
      method: 'POST',
      url: `/v1/pago-corexa/avisos/${codigoAviso}`,
      remoteAddress: ipNueva(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'a=1',
    });
    expect(sinDatos.statusCode).toBe(200);
    await esperarSinCambios(e);
  });

  it('con firma inválida responde 401; con la válida aplica', async () => {
    const secreto = 'secreto-de-prueba-del-webhook';
    const conSecreto = await crearAppDePrueba(undefined, { MP_WEBHOOK_SECRET: secreto });
    try {
      const e = await escenario();
      const pago = aprobar(e);
      conSecreto.pagos.vendedorId = prueba.pagos.vendedorId;
      const consulta = vi
        .spyOn(conSecreto.pagos, 'consultarPago')
        .mockImplementation((token, id) => prueba.pagos.consultarPago(token, id));
      const firmar = (clave: string) => {
        const ts = '1760000000';
        const v1 = createHmac('sha256', clave)
          .update(`id:${pago.id};request-id:solicitud-1;ts:${ts};`)
          .digest('hex');
        return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'solicitud-1' };
      };

      const mala = await avisar(codigoAviso, pago.id, {
        en: conSecreto,
        cabeceras: firmar('otro-secreto'),
      });
      expect(mala.statusCode).toBe(401);
      expect(consulta).not.toHaveBeenCalled();
      await esperarSinCambios(e);

      const buena = await avisar(codigoAviso, pago.id, {
        en: conSecreto,
        cabeceras: firmar(secreto),
      });
      expect(buena.statusCode).toBe(200);
      expect((await cobroDe(e)).estado).toBe('aplicado');
    } finally {
      await conSecreto.cerrar();
    }
  });

  it('con Mercado Pago caído responde 503; un rechazo definitivo, 200', async () => {
    const e = await escenario();
    const pago = aprobar(e);

    prueba.pagos.fallarProximo(true);
    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(503);
    prueba.pagos.fallarProximo(false);
    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);
    await esperarSinCambios(e);

    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);
    expect((await cobroDe(e)).estado).toBe('aplicado');
  });

  const cambiarCuenta = (data: object) =>
    migrador.prisma.cuentaCorexa.update({ where: { id: 1 }, data });
  const sinAutorizacion = () =>
    cambiarCuenta({ encendido: false, renovacionFallidaEn: new Date() });

  it('sin autorización responde 503, y al reconectar el aviso repetido se aplica', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    await sinAutorizacion();

    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(503);
    await esperarSinCambios(e);

    await cambiarCuenta({ renovacionFallidaEn: null });
    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);
    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: pago.id });
  });

  it('si la autorización se pierde entre las dos lecturas del token, responde 503', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    const consultar = prueba.pagos.consultarPago.bind(prueba.pagos);
    vi.spyOn(prueba.pagos, 'consultarPago').mockImplementationOnce(async (token, id) => {
      await sinAutorizacion();
      return consultar(token, id);
    });

    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(503);

    await esperarSinCambios(e);
  });

  it('sin la clave de cifrado y con la cuenta conectada responde 503', async () => {
    const sinClave = await crearAppDePrueba(undefined, { MP_CLAVE_CIFRADO: '' });
    try {
      const e = await escenario();
      const pago = aprobar(e);

      expect((await avisar(codigoAviso, pago.id, { en: sinClave })).statusCode).toBe(503);

      await esperarSinCambios(e);
    } finally {
      await sinClave.cerrar();
    }
  });

  it('con la cuenta desconectada a propósito responde 200 sin consultar', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    await cambiarCuenta({
      encendido: false,
      vendedorId: null,
      accessTokenCifrado: null,
      refreshTokenCifrado: null,
      tokenExpiraEn: null,
    });
    const consulta = vi.spyOn(prueba.pagos, 'consultarPago');

    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);

    expect(consulta).not.toHaveBeenCalled();
    await esperarSinCambios(e);
  });

  it('un pago de COREXA en el aviso de un gimnasio no cambia nada', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    const gimnasio = await crearGimnasio(migrador.prisma);
    const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id);
    await migrador.prisma.cuentaCobro.update({
      where: { id: cuenta.id },
      data: {
        vendedorId: prueba.pagos.vendedorId,
        accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
        refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
        tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      },
    });

    const respuesta = await avisar(cuenta.codigoAviso, pago.id, {
      ruta: '/v1/cobro-en-linea/avisos',
    });

    expect(respuesta.statusCode).toBe(200);
    await esperarSinCambios(e);
    // Y el código de un gimnasio no sirve en el aviso de COREXA.
    expect((await avisar(cuenta.codigoAviso, pago.id)).statusCode).toBe(200);
    await esperarSinCambios(e);
  });

  it('una devolución de un pago aplicado lo deja por revisar', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    await avisar(codigoAviso, pago.id);
    prueba.pagos.devolver(pago.id);

    expect((await avisar(codigoAviso, pago.id)).statusCode).toBe(200);

    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      motivo: MOTIVOS_COBRO.devuelto,
    });
    expect(await pagosDe(e)).toHaveLength(1);
  });
});

describe('la tarea programada', () => {
  /** 06:00 UTC son las 02:00 o 03:00 en Chile: fuera de la ventana de envío. */
  const deNoche = () => new Date(`${hoyEnChile()}T06:00:00Z`);
  /** 15:00 UTC: mediodía en Chile, dentro de la ventana. */
  const deDia = () => new Date(`${hoyEnChile()}T15:00:00Z`);

  beforeEach(async () => {
    // El job recorre los gimnasios activos: aquí no interesan los de otras pruebas.
    await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  });

  function ejecutar(ahora = deNoche(), opciones: Partial<OpcionesJob> = {}) {
    return ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales: canalesFake(),
      ahora,
      reloj: () => ahora,
      bloquear: () => app.intentarBloqueo('prueba:cobros'),
      pagos: { proveedor: prueba.pagos, config: prueba.config },
      ...opciones,
    });
  }

  const desactivar = (e: Escenario) =>
    migrador.prisma.gimnasio.update({ where: { id: e.gimnasio.id }, data: { activo: false } });
  const envejecer = (e: Escenario, estado?: string) =>
    migrador.prisma.cobroCorexa.update({
      where: { id: e.cobro.id },
      data: {
        creadoEn: new Date(deNoche().getTime() - 49 * 3_600_000),
        ...(estado === undefined ? {} : { estado }),
      },
    });

  it('aplica un pago sin aviso, también de un gimnasio desactivado y fuera de la ventana', async () => {
    const e = await escenario();
    await desactivar(e);
    const pago = aprobar(e);

    const resultado = await ejecutar();

    expect(resultado.estado).toBe('fuera_de_ventana');
    expect(resultado.resumen).toMatchObject({ pagosCorexaRevisados: 1, errores: 0 });
    expect(await cobroDe(e)).toMatchObject({ estado: 'aplicado', proveedorPagoId: pago.id });
    expect(await pagosDe(e)).toHaveLength(1);
  });

  it('confirma los pagos antes de avisar: a quien ya pagó no le llega el aviso', async () => {
    const vigenteHasta = sumarDias(hoyEnChile(), 3);
    const pagado = await escenario({ vigenteHasta });
    // Sin un cobro abierto: con uno a medio confirmar no se avisa.
    const pendiente = await crearGimnasioConSuscripcion(prueba, migrador.prisma, { vigenteHasta });
    aprobar(pagado);
    const canales = canalesFake();
    const clave = CLAVE_AVISOS_VENCIMIENTO;
    const antes = await migrador.prisma.ajustePlataforma.findUnique({ where: { clave } });
    await migrador.prisma.ajustePlataforma.upsert({
      where: { clave },
      create: { clave, valor: 'si' },
      update: { valor: 'si' },
    });

    try {
      await ejecutar(deDia(), { canales, avisosCorexa: { appUrl: prueba.config.APP_URL } });
    } finally {
      if (antes === null) await migrador.prisma.ajustePlataforma.delete({ where: { clave } });
      else {
        await migrador.prisma.ajustePlataforma.update({
          where: { clave },
          data: { valor: antes.valor },
        });
      }
    }

    const { email } = await migrador.prisma.usuario.findUniqueOrThrow({
      where: { id: pendiente.admin.id },
    });
    expect(canales.correo.correos.map((correo) => correo.destino)).toEqual([email]);
    expect((await cobroDe(pagado)).estado).toBe('aplicado');
  });

  it('revisa los creado de cualquier fecha y los demás solo de las últimas 48 horas', async () => {
    const creado = await escenario();
    const rechazado = await escenario();
    const vencido = await escenario();
    aprobar(creado);
    aprobar(rechazado);
    await envejecer(creado);
    await envejecer(rechazado, 'rechazado');
    await migrador.prisma.cobroCorexa.update({
      where: { id: vencido.cobro.id },
      data: { expiraEn: new Date(deNoche().getTime() - MS_ESPERA_SIN_PAGO - 1000) },
    });

    expect((await ejecutar()).resumen).toMatchObject({ pagosCorexaRevisados: 2, errores: 0 });

    expect((await cobroDe(creado)).estado).toBe('aplicado');
    expect((await cobroDe(rechazado)).estado).toBe('rechazado');
    expect((await cobroDe(vencido)).estado).toBe('vencido');
  });

  it('ve un segundo pago de un aplicado y de un por revisar cuyo aviso se perdió', async () => {
    const aplicado = await escenario();
    const primero = aprobar(aplicado);
    await avisar(codigoAviso, primero.id);
    const distinto = await escenario();
    const otroMonto = aprobar(distinto, { monto: 1000 });
    await avisar(codigoAviso, otroMonto.id);
    expect((await cobroDe(distinto)).estado).toBe('por_revisar');
    const segundoDeAplicado = aprobar(aplicado);
    const segundoDeDistinto = aprobar(distinto);

    await ejecutar();
    await ejecutar();

    expect(await cobroDe(aplicado)).toMatchObject({
      estado: 'por_revisar',
      motivo: `${MOTIVOS_COBRO.repetido} (operación ${segundoDeAplicado.id})`,
      proveedorPagoId: primero.id,
    });
    expect(await cobroDe(distinto)).toMatchObject({
      estado: 'por_revisar',
      motivo: `${MOTIVOS_COBRO.monto}; ${MOTIVOS_COBRO.repetido} (operación ${segundoDeDistinto.id})`,
      proveedorPagoId: otroMonto.id,
    });
    expect(await pagosDe(aplicado)).toHaveLength(1);
    expect(await pagosDe(distinto)).toHaveLength(0);
  });

  it('no vuelve a consultar un aplicado ni un por revisar de más de 48 horas', async () => {
    const aplicado = await escenario();
    await avisar(codigoAviso, aprobar(aplicado).id);
    const revisar = await escenario();
    await avisar(codigoAviso, aprobar(revisar, { monto: 1000 }).id);
    expect((await cobroDe(aplicado)).estado).toBe('aplicado');
    expect((await cobroDe(revisar)).estado).toBe('por_revisar');
    await envejecer(aplicado);
    await envejecer(revisar);
    const busqueda = vi.spyOn(prueba.pagos, 'buscarPorReferencia');
    const consulta = vi.spyOn(prueba.pagos, 'consultarPago');

    expect((await ejecutar()).resumen).toMatchObject({ pagosCorexaRevisados: 0, errores: 0 });

    expect(busqueda).not.toHaveBeenCalled();
    expect(consulta).not.toHaveBeenCalled();
  });

  it('ve la devolución de un aplicado aunque la búsqueda no la traiga', async () => {
    const e = await escenario();
    const pago = aprobar(e);
    await avisar(codigoAviso, pago.id);
    prueba.pagos.devolver(pago.id);
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockResolvedValue([]);

    await ejecutar();

    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      motivo: MOTIVOS_COBRO.devuelto,
    });
  });

  it('una falla en un cobro no detiene al siguiente ni a los recordatorios', async () => {
    const primero = await escenario();
    const segundo = await escenario();
    aprobar(primero);
    aprobar(segundo);
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockRejectedValueOnce(new Error('falla interna'));
    const eventos: Record<string, unknown>[] = [];

    const resultado = await ejecutar(deDia(), { registrar: (evento) => eventos.push(evento) });

    expect(resultado.estado).toBe('fallida');
    expect(resultado.resumen).toMatchObject({ pagosCorexaRevisados: 1, errores: 1 });
    // Los recordatorios recorrieron los dos gimnasios activos.
    expect(resultado.resumen.gimnasios).toBe(2);
    expect((await cobroDe(primero)).estado).toBe('creado');
    expect((await cobroDe(segundo)).estado).toBe('aplicado');
    expect(eventos).toContainEqual({
      evento: 'error_pago_corexa',
      gimnasioId: primero.gimnasio.id,
      cobroId: primero.cobro.id,
      error: 'Error',
    });
  });

  it('si Mercado Pago no responde, deja el resto para la próxima vez sin contar errores', async () => {
    const primero = await escenario();
    const segundo = await escenario();
    aprobar(primero);
    aprobar(segundo);
    prueba.pagos.fallarProximo(true);

    const conFalla = await ejecutar(deDia());

    expect(conFalla.estado).toBe('completada');
    expect(conFalla.resumen).toMatchObject({ pagosCorexaRevisados: 0, errores: 0, gimnasios: 2 });
    expect((await cobroDe(segundo)).estado).toBe('creado');

    expect((await ejecutar()).resumen.pagosCorexaRevisados).toBe(2);
    expect((await cobroDe(segundo)).estado).toBe('aplicado');
  });

  it('sin cuenta conectada no hace nada, y sin cobro en línea tampoco', async () => {
    const e = await escenario();
    aprobar(e);
    const consulta = vi.spyOn(prueba.pagos, 'buscarPorReferencia');

    expect((await ejecutar(deNoche(), { pagos: null })).resumen.pagosCorexaRevisados).toBe(0);
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: {
        encendido: false,
        vendedorId: null,
        accessTokenCifrado: null,
        refreshTokenCifrado: null,
        tokenExpiraEn: null,
      },
    });
    expect((await ejecutar()).resumen).toMatchObject({ pagosCorexaRevisados: 0, errores: 0 });

    expect(consulta).not.toHaveBeenCalled();
    await esperarSinCambios(e);
  });
});

describe('por revisar', () => {
  const listar = (token: string) =>
    prueba.app.inject({
      method: 'GET',
      url: '/v1/plataforma/pago-corexa/por-revisar',
      remoteAddress: ipNueva(),
      headers: conToken(token),
    });
  const resolver = (token: string, cobroId: string, cuerpo: object) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/plataforma/pago-corexa/cobros/${cobroId}/resolver`,
      remoteAddress: ipNueva(),
      headers: conToken(token),
      payload: cuerpo,
    });

  async function porRevisar(motivo: string) {
    const e = await escenario();
    await migrador.prisma.cobroCorexa.update({
      where: { id: e.cobro.id },
      data: { estado: 'por_revisar', motivo, proveedorPagoId: `op-${e.cobro.id.slice(-12)}` },
    });
    return e;
  }

  it('lista del más antiguo al más nuevo, con su gimnasio y número de operación', async () => {
    const nuevo = await porRevisar(MOTIVOS_COBRO.monto);
    const antiguo = await porRevisar(MOTIVOS_COBRO.cambio);
    await escenario();
    await migrador.prisma.cobroCorexa.update({
      where: { id: antiguo.cobro.id },
      data: { creadoEn: new Date(Date.now() - 3_600_000) },
    });

    const respuesta = await listar(superadmin.token);

    expect(respuesta.statusCode).toBe(200);
    const esperado = async (e: Escenario, motivo: string) => {
      const cobro = await cobroDe(e);
      return {
        id: cobro.id,
        gimnasio: { id: e.gimnasio.id, nombre: e.gimnasio.nombre },
        monto: PRECIO_COREXA,
        motivo,
        numeroOperacion: cobro.proveedorPagoId,
        creadoEn: cobro.creadoEn.toISOString(),
      };
    };
    expect(respuesta.json()).toEqual({
      cobros: [
        await esperado(antiguo, MOTIVOS_COBRO.cambio),
        await esperado(nuevo, MOTIVOS_COBRO.monto),
      ],
    });
  });

  it('resolver exige nota, deja quién y cuándo, y lo audita', async () => {
    const e = await porRevisar(MOTIVOS_COBRO.monto);

    const motivo = MOTIVOS_COBRO.monto;
    for (const cuerpo of [
      {},
      { motivo },
      { motivo, nota: '   ' },
      { motivo, nota: 'a'.repeat(301) },
      { nota: 'Devuelto' },
      { nota: 'Devuelto', motivo: 'a'.repeat(201) },
    ]) {
      expect((await resolver(superadmin.token, e.cobro.id, cuerpo)).statusCode).toBe(400);
    }
    expect((await cobroDe(e)).estado).toBe('por_revisar');

    const respuesta = await resolver(superadmin.token, e.cobro.id, {
      nota: ' Devuelto ',
      motivo,
    });

    expect(respuesta.statusCode).toBe(204);
    const cobro = await cobroDe(e);
    expect(cobro).toMatchObject({
      estado: 'resuelto',
      nota: 'Devuelto',
      // Se conserva: un aviso repetido no lo vuelve a abrir.
      motivo: MOTIVOS_COBRO.monto,
      resueltoPorId: superadmin.id,
    });
    expect(cobro.resueltoEn).not.toBeNull();
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { entidadId: e.cobro.id, accion: ACCIONES_AUDITORIA.PAGO_COREXA_RESOLVER },
    });
    expect(auditoria).toMatchObject({
      gimnasioId: e.gimnasio.id,
      usuarioId: superadmin.id,
      entidad: 'cobro_corexa',
      datos: { nota: 'Devuelto', motivo: MOTIVOS_COBRO.monto, monto: PRECIO_COREXA },
    });
    expect((await listar(superadmin.token)).json()).toEqual({ cobros: [] });
  });

  it('solo sirve para uno por revisar (409) y para uno que existe (404)', async () => {
    const e = await escenario();

    const cuerpo = { nota: 'Listo', motivo: null };
    expect((await resolver(superadmin.token, e.cobro.id, cuerpo)).statusCode).toBe(409);
    expect((await resolver(superadmin.token, randomUUID(), cuerpo)).statusCode).toBe(404);
    expect((await cobroDe(e)).estado).toBe('creado');
  });

  it('al resolver uno reabierto, la nota nueva reemplaza y la anterior queda en la auditoría', async () => {
    const e = await porRevisar(MOTIVOS_COBRO.monto);
    const motivo = MOTIVOS_COBRO.monto;
    await resolver(superadmin.token, e.cobro.id, { nota: 'Primera', motivo });
    await migrador.prisma.cobroCorexa.update({
      where: { id: e.cobro.id },
      data: { estado: 'por_revisar' },
    });

    const segunda = await resolver(superadmin.token, e.cobro.id, { nota: 'Segunda', motivo });
    expect(segunda.statusCode).toBe(204);

    expect((await cobroDe(e)).nota).toBe('Segunda');
    const auditorias = await migrador.prisma.auditoria.findMany({
      where: { entidadId: e.cobro.id, accion: ACCIONES_AUDITORIA.PAGO_COREXA_RESOLVER },
      orderBy: { id: 'asc' },
    });
    expect(auditorias.map((a) => (a.datos as { nota: string }).nota)).toEqual([
      'Primera',
      'Segunda',
    ]);
  });

  it('no cierra un pago cuyo motivo cambió desde que se listó', async () => {
    const e = await escenario();
    await avisar(codigoAviso, aprobar(e, { monto: 1000 }).id);
    const motivoListado = async () =>
      (await listar(superadmin.token)).json<{ cobros: { motivo: string }[] }>().cobros[0]?.motivo;
    const viejo = await motivoListado();
    const segundo = aprobar(e);
    await avisar(codigoAviso, segundo.id);

    const rechazada = await resolver(superadmin.token, e.cobro.id, {
      nota: 'Devuelto',
      motivo: viejo,
    });

    expect(rechazada.statusCode).toBe(409);
    expect(rechazada.json()).toMatchObject({
      error: { mensaje: 'Este pago cambió mientras lo mirabas. Revisa la lista de nuevo.' },
    });
    expect(await cobroDe(e)).toMatchObject({
      estado: 'por_revisar',
      nota: null,
      resueltoPorId: null,
    });
    expect(
      await migrador.prisma.auditoria.count({
        where: { entidadId: e.cobro.id, accion: ACCIONES_AUDITORIA.PAGO_COREXA_RESOLVER },
      }),
    ).toBe(0);

    const nuevo = await motivoListado();
    expect(nuevo).toContain(segundo.id);
    const aceptada = await resolver(superadmin.token, e.cobro.id, {
      nota: 'Devueltos los dos',
      motivo: nuevo,
    });
    expect(aceptada.statusCode).toBe(204);
  });

  it('el administrador de un gimnasio no puede listar ni resolver', async () => {
    const e = await porRevisar(MOTIVOS_COBRO.monto);

    expect((await listar(e.admin.token)).statusCode).toBe(403);
    const cuerpo = { nota: 'Listo', motivo: MOTIVOS_COBRO.monto };
    expect((await resolver(e.admin.token, e.cobro.id, cuerpo)).statusCode).toBe(403);
    expect((await cobroDe(e)).estado).toBe('por_revisar');
  });
});
