import {
  fechaADate,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  parsearFechaISO,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAVE_AVISOS_VENCIMIENTO } from '../../../src/modules/avisos-corexa/ajustes.js';
import { ErrorProveedorPagos } from '../../../src/modules/cobro-en-linea/proveedor.js';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { conToken, crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { crearCobroCorexa, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import {
  conectarCuentaCorexa,
  crearGimnasioConSuscripcion,
  iniciarSesion,
  PRECIO_COREXA,
  type DatosSuscripcion,
} from '../../apoyo/pago-corexa.js';

/**
 * Los correos a los gimnasios antes de que venza su mensualidad de COREXA, dentro de la tarea
 * diaria. La tarea recorre todos los gimnasios activos, así que cada prueba deja activos solo los
 * suyos.
 */

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let superadmin: { id: string; token: string };
let canales: CanalesFake;
let eventos: ({ evento: string } & Record<string, unknown>)[];

const HOY = parsearFechaISO('2027-01-12') as FechaISO;
const APP_URL = 'https://panel.example.com';
const DATOS_PARA_TRANSFERIR = 'Banco Ficticio, cuenta 000-111-222';

const dia = (dias: number) => sumarDias(HOY, dias);
/** Mediodía en Chile (verano, UTC−3) del día HOY + dias, más `minutos`. */
const instante = (dias = 0, minutos = 0) =>
  new Date(Date.parse(`${dia(dias)}T15:00:00Z`) + minutos * 60_000);

const encender = () =>
  migrador.prisma.ajustePlataforma.upsert({
    where: { clave: CLAVE_AVISOS_VENCIMIENTO },
    create: { clave: CLAVE_AVISOS_VENCIMIENTO, valor: 'si' },
    update: { valor: 'si' },
  });
const apagar = () =>
  migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_AVISOS_VENCIMIENTO } });

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  superadmin = await iniciarSesion(prueba, migrador.prisma, null, 'superadmin');
});

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  await encender();
  canales = canalesFake();
  eventos = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await apagar();
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

/** Un gimnasio activo con su administrador; por defecto, vence en 5 días. */
async function gimnasio(datos: DatosSuscripcion = {}) {
  const creado = await crearGimnasioConSuscripcion(prueba, migrador.prisma, {
    vigenteHasta: dia(5),
    ...datos,
  });
  const { email } = await migrador.prisma.usuario.findUniqueOrThrow({
    where: { id: creado.admin.id },
  });
  return { ...creado, email, id: creado.gimnasio.id };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

const ejecutar = (ahora: Date = instante(), extra: Partial<OpcionesJob> = {}) =>
  ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:avisos-corexa'),
    registrar: (evento) => eventos.push(evento),
    avisosCorexa: { appUrl: APP_URL },
    ...extra,
  });

const asuntos = () => canales.correo.correos.map((c) => c.asunto);
const destinos = () => canales.correo.correos.map((c) => c.destino).sort();
const filas = (gimnasioId: string) =>
  migrador.prisma.avisoCorexa.findMany({ where: { gimnasioId }, orderBy: { id: 'asc' } });

async function filaDe(gimnasioId: string) {
  const [fila, ...otras] = await filas(gimnasioId);
  expect(otras).toHaveLength(0);
  if (!fila) throw new Error('No hay fila de aviso.');
  return fila;
}

const conVigencia = (gimnasioId: string, vigenteHasta: FechaISO) =>
  migrador.prisma.suscripcion.update({
    where: { gimnasioId },
    data: { vigenteHasta: fechaADate(vigenteHasta) },
  });

/** Un socio que la tarea de recordatorios avisaría hoy por correo. */
async function socioPorVencer(gimnasioId: string, adminId: string) {
  const plan = await crearPlan(migrador.prisma, gimnasioId);
  const socio = await crearSocio(migrador.prisma, gimnasioId);
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: {
      aceptaCorreo: true,
      aceptaCorreoEn: new Date(),
      email: `socio.${socio.id}@example.com`,
    },
  });
  await migrador.prisma.membresia.create({
    data: {
      gimnasioId,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: adminId,
      inicio: fechaADate(dia(-27)),
      vencimiento: fechaADate(dia(3)),
    },
  });
}

describe('a quién y cuándo', () => {
  it('5 días antes sale a cada administrador activo, una vez aunque la tarea corra cinco veces', async () => {
    const g = await gimnasio();
    const otro = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'admin' });
    await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'staff' });
    await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'entrenador' });
    const inactivo = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'admin' });
    await migrador.prisma.usuario.update({ where: { id: inactivo.id }, data: { activo: false } });
    const soporte = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'admin' });
    await migrador.prisma.usuario.update({
      where: { id: soporte.id },
      data: { soporteDeId: superadmin.id },
    });

    const primera = await ejecutar();
    for (let i = 1; i < 5; i += 1) await ejecutar(instante(0, i * 30));

    expect(primera.resumen).toMatchObject({ avisosCorexa: 2, avisosCorexaFallidos: 0 });
    expect(destinos()).toEqual([g.email, otro.email].sort());
    expect(asuntos()[0]).toBe(`Tu mensualidad de COREXA vence el ${formatearFecha(dia(5))}`);
    const guardadas = await filas(g.id);
    expect(guardadas).toHaveLength(2);
    for (const fila of guardadas) {
      expect(fila).toMatchObject({ estado: 'enviado', intentos: 1, tipo: 'por_vencer' });
      expect(fila.proveedorMensajeId).toMatch(/^fake-correo-/);
    }
    expect(canales.correo.correos.map((c) => c.claveIdempotencia).sort()).toEqual(
      guardadas.map((f) => `aviso-corexa-${f.id}-${HOY}`).sort(),
    );
    const registrados = eventos.filter((e) => e.evento === 'aviso_corexa');
    expect(registrados).toHaveLength(2);
    expect(registrados[0]).toEqual({
      evento: 'aviso_corexa',
      gimnasioId: g.id,
      avisoId: expect.any(String) as string,
      resultado: 'enviado',
    });
  });

  it('no sale a un correo fuera de la lista permitida, ni deja fila', async () => {
    const g = await gimnasio();
    canales.correoPermitido = () => false;

    await ejecutar();

    expect(canales.correo.correos).toHaveLength(0);
    expect(await filas(g.id)).toHaveLength(0);
  });

  it('si la tarea no corrió ese día, sale al siguiente, y el día que vence sale el segundo', async () => {
    const g = await gimnasio();
    await ejecutar(instante(1));
    await ejecutar(instante(2));
    expect(asuntos()).toEqual([`Tu mensualidad de COREXA vence el ${formatearFecha(dia(5))}`]);

    await ejecutar(instante(5));

    expect(asuntos()).toHaveLength(2);
    expect(asuntos()[1]).toBe('Tu mensualidad de COREXA vence hoy');
    expect((await filas(g.id)).map((f) => f.tipo)).toEqual(['por_vencer', 'vencimiento']);
  });

  it('con los avisos recién encendidos, cada uno recibe solo el que corresponde hoy', async () => {
    const vencido = await gimnasio({ vigenteHasta: dia(-2) });
    const manana = await gimnasio({ vigenteHasta: dia(1) });
    const viejo = await gimnasio({ vigenteHasta: dia(-8) });

    await ejecutar();

    const de = (email: string) =>
      canales.correo.correos.filter((c) => c.destino === email).map((c) => c.asunto);
    expect(de(vencido.email)).toEqual([
      `Tu mensualidad de COREXA venció el ${formatearFecha(dia(-2))}`,
    ]);
    expect(de(manana.email)).toEqual([
      `Tu mensualidad de COREXA vence el ${formatearFecha(dia(1))}`,
    ]);
    expect(de(viejo.email)).toEqual([]);
    expect(await filas(viejo.id)).toHaveLength(0);
  });

  it('en prueba sale 3 días antes; si ya pagó, no', async () => {
    const enPrueba = await gimnasio({ vigenteHasta: null, pruebaHasta: dia(3) });
    const conTiempo = await gimnasio({ vigenteHasta: null, pruebaHasta: dia(4) });
    const pagado = await gimnasio({ vigenteHasta: dia(40), pruebaHasta: dia(3) });

    await ejecutar();

    expect(destinos()).toEqual([enPrueba.email]);
    expect(asuntos()).toEqual([`Tu prueba de COREXA termina el ${formatearFecha(dia(3))}`]);
    expect(await filas(conTiempo.id)).toHaveLength(0);
    expect(await filas(pagado.id)).toHaveLength(0);
  });

  it('el monto y la fecha son los de "Mi suscripción", sin los datos para transferir', async () => {
    const hoy = hoyEnChile();
    const g = await gimnasio({ vigenteHasta: sumarDias(hoy, 3) });
    await migrador.prisma.ajustePlataforma.upsert({
      where: { clave: 'datos_transferencia' },
      create: { clave: 'datos_transferencia', valor: DATOS_PARA_TRANSFERIR },
      update: { valor: DATOS_PARA_TRANSFERIR },
    });
    try {
      const mia = await prueba.app.inject({
        method: 'GET',
        url: '/v1/suscripcion',
        remoteAddress: ipNueva(),
        headers: conToken(g.admin.token),
      });
      const { suscripcion, datosTransferencia } = mia.json<{
        suscripcion: { proximoPago: { monto: number; cubreHasta: FechaISO } };
        datosTransferencia: string;
      }>();
      expect(datosTransferencia).toBe(DATOS_PARA_TRANSFERIR);

      await ejecutar(new Date(`${hoy}T15:00:00Z`));

      const [correo] = canales.correo.correos;
      const { monto, cubreHasta } = suscripcion.proximoPago;
      expect(monto).toBeGreaterThan(0);
      expect(correo?.texto).toContain(`Monto: ${formatearPesos(monto)}`);
      expect(correo?.texto).toContain(`Cubre hasta: ${formatearFecha(cubreHasta)}`);
      expect(correo?.texto).toContain(`${APP_URL}/suscripcion`);
      expect(`${correo?.texto ?? ''}${correo?.html ?? ''}`).not.toContain('Banco Ficticio');
    } finally {
      await migrador.prisma.ajustePlataforma.deleteMany({
        where: { clave: 'datos_transferencia' },
      });
    }
  });
});

const avisarTransferencia = (g: Gimnasio) =>
  migrador.prisma.avisoPagoSuscripcion.create({
    data: {
      gimnasioId: g.id,
      fechaPago: fechaADate(HOY),
      monto: PRECIO_COREXA,
      meses: 1,
      reportadoPorId: g.admin.id,
    },
  });

/** Un cobro de COREXA del gimnasio con su página de pago creada. */
const cobroEnLinea = (
  g: Gimnasio,
  expiraEn: Date,
  datos: { estado?: 'creado' | 'vencido' | 'rechazado'; urlPago?: string } = {},
) =>
  crearCobroCorexa(migrador.prisma, {
    gimnasioId: g.id,
    creadoPorId: g.admin.id,
    urlPago: 'https://pagos.example.com/cobro',
    expiraEn,
    ...datos,
  });

describe('cuándo no sale', () => {
  const casos: [string, (g: Gimnasio) => Promise<unknown>][] = [
    ['el interruptor está apagado', () => apagar()],
    [
      'el gimnasio está desactivado',
      (g) => migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } }),
    ],
    [
      'la suscripción está suspendida',
      (g) =>
        migrador.prisma.suscripcion.update({
          where: { gimnasioId: g.id },
          data: { suspendidaEn: new Date(), motivoSuspension: 'Prueba' },
        }),
    ],
    [
      'la suscripción está cancelada',
      (g) =>
        migrador.prisma.suscripcion.update({
          where: { gimnasioId: g.id },
          data: { canceladaEn: new Date(), motivoCancelacion: 'Prueba' },
        }),
    ],
    ['hay una transferencia avisada', avisarTransferencia],
    ['hay un pago en línea abierto', (g) => cobroEnLinea(g, instante(0, 60))],
    [
      'un pago en línea sin resolver expiró hace casi 48 horas',
      (g) => cobroEnLinea(g, instante(-2, 1)),
    ],
    [
      'hay un pago de COREXA por revisar',
      (g) =>
        crearCobroCorexa(migrador.prisma, {
          gimnasioId: g.id,
          creadoPorId: g.admin.id,
          estado: 'por_revisar',
        }),
    ],
    [
      'hay un pedido de Pro',
      (g) =>
        migrador.prisma.solicitudPlan.create({
          data: {
            gimnasioId: g.id,
            planPedidoId: g.plan.id,
            tipo: 'mensualidad',
            monto: PRECIO_COREXA,
            meses: 1,
            dias: 0,
            fechaPago: fechaADate(HOY),
            planAnteriorId: g.plan.id,
            precioAnterior: PRECIO_COREXA,
            pedidoPorId: g.admin.id,
          },
        }),
    ],
  ];

  it.each(casos)('%s', async (_caso, preparar) => {
    const g = await gimnasio();
    await preparar(g);

    const { estado } = await ejecutar();

    expect(estado).toBe('completada');
    expect(canales.correo.correos).toHaveLength(0);
    expect(await filas(g.id)).toHaveLength(0);
  });

  const noLoDetienen: [string, (g: Gimnasio) => Promise<unknown>][] = [
    [
      'un cobro sin página de pago',
      (g) =>
        crearCobroCorexa(migrador.prisma, {
          gimnasioId: g.id,
          creadoPorId: g.admin.id,
          expiraEn: instante(0, 60),
        }),
    ],
    ['un cobro que expiró hace más de 48 horas', (g) => cobroEnLinea(g, instante(-2, -1))],
    ['un cobro vencido', (g) => cobroEnLinea(g, instante(0, 60), { estado: 'vencido' })],
    ['un cobro rechazado', (g) => cobroEnLinea(g, instante(0, 60), { estado: 'rechazado' })],
    [
      'un cobro abierto de otro gimnasio',
      async () => {
        const otro = await gimnasio();
        await cobroEnLinea(otro, instante(0, 60));
        await migrador.prisma.gimnasio.update({
          where: { id: otro.id },
          data: { activo: false },
        });
      },
    ],
  ];

  it.each(noLoDetienen)('%s no lo detiene', async (_caso, preparar) => {
    const g = await gimnasio();
    await preparar(g);

    await ejecutar();

    expect(destinos()).toEqual([g.email]);
  });

  it('si no se pudo consultar un pago en línea, espera a que se resuelva', async () => {
    // La tarea consulta los cobros abiertos de todos: aquí solo interesa este.
    await migrador.prisma.cobroCorexa.deleteMany();
    await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId);
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: { tokenExpiraEn: instante(90) },
    });
    const g = await gimnasio();
    const cobro = await cobroEnLinea(g, instante(0, -180));
    vi.spyOn(prueba.pagos, 'buscarPorReferencia').mockRejectedValueOnce(
      new ErrorProveedorPagos(true),
    );
    const conPagos = { pagos: { proveedor: prueba.pagos, config: prueba.config } };

    await ejecutar(instante(), conPagos);

    expect(canales.correo.correos).toHaveLength(0);
    expect(await filas(g.id)).toHaveLength(0);

    await ejecutar(instante(0, 60), conPagos);

    expect(
      await migrador.prisma.cobroCorexa.findUniqueOrThrow({ where: { id: cobro.id } }),
    ).toMatchObject({ estado: 'vencido' });
    expect(destinos()).toEqual([g.email]);
  });

  it('al rechazar la transferencia, sale al día siguiente', async () => {
    const g = await gimnasio();
    const aviso = await avisarTransferencia(g);
    await ejecutar();
    expect(canales.correo.correos).toHaveLength(0);
    const rechazo = await prueba.app.inject({
      method: 'POST',
      url: `/v1/plataforma/gimnasios/${g.id}/suscripcion/avisos/${aviso.id}/rechazar`,
      remoteAddress: ipNueva(),
      headers: conToken(superadmin.token),
      payload: { motivo: 'No llegó la transferencia' },
    });
    expect(rechazo.statusCode, rechazo.body).toBe(204);

    await ejecutar(instante(1));

    expect(destinos()).toEqual([g.email]);
  });

  it('no sale a las 8:59 ni a las 21:00', async () => {
    const g = await gimnasio();
    // 8:59 y 21:00 de Chile.
    await ejecutar(new Date(`${HOY}T11:59:00Z`));
    await ejecutar(new Date(`${dia(1)}T00:00:00Z`));
    expect(canales.correo.correos).toHaveLength(0);
    expect(await filas(g.id)).toHaveLength(0);

    await ejecutar(new Date(`${HOY}T12:00:00Z`));

    expect(canales.correo.correos).toHaveLength(1);
  });

  it('si dan las 21:00 a mitad del paso, el resto no sale', async () => {
    const g = await gimnasio();
    await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'admin' });
    // Parte a las 20:59 de Chile y el primer envío termina a las 21:00.
    let ahora = new Date(`${HOY}T23:59:00Z`);
    const enviar = canales.correo.enviarCorreo.bind(canales.correo);
    vi.spyOn(canales.correo, 'enviarCorreo').mockImplementation((correo) => {
      ahora = new Date(`${dia(1)}T00:00:00Z`);
      return enviar(correo);
    });

    await ejecutar(ahora, { reloj: () => ahora });

    expect(canales.correo.correos).toHaveLength(1);
    expect(await filas(g.id)).toHaveLength(1);
  });

  it('con el vencimiento corrido un mes sale el de la fecha nueva; de vuelta en la anterior, no se repite', async () => {
    const g = await gimnasio();
    await ejecutar();
    await conVigencia(g.id, dia(36));
    await ejecutar(instante(31));
    expect(asuntos()).toEqual([
      `Tu mensualidad de COREXA vence el ${formatearFecha(dia(5))}`,
      `Tu mensualidad de COREXA vence el ${formatearFecha(dia(36))}`,
    ]);

    // Se anula el pago: vuelve la fecha anterior, que ya se avisó.
    await conVigencia(g.id, dia(5));
    await ejecutar(instante(0, 60));

    expect(canales.correo.correos).toHaveLength(2);
  });
});

/** Cada llamada al correo, también las que fallan (el canal simulado no las guarda). */
const espiarCorreo = () => vi.spyOn(canales.correo, 'enviarCorreo');
const clavesDe = (espia: ReturnType<typeof espiarCorreo>) =>
  espia.mock.calls.map(([correo]) => correo.claveIdempotencia);

const RECHAZO = { error: 'Resend respondió 422 (validation_error)', reintentable: false };
const CAIDA = { error: 'Resend respondió 503', reintentable: true, incierto: true };
const SIN_CUPO = {
  error: 'Resend respondió 429 (daily_quota_exceeded)',
  reintentable: true,
  sinCupo: true,
};

/** Deja la fila como si un proceso hubiera muerto justo después de tomarla. */
const filaAMedias = (g: Gimnasio, datos: { intentadoEl: FechaISO; actualizadoEn: Date }) =>
  migrador.prisma.avisoCorexa.create({
    data: {
      gimnasioId: g.id,
      usuarioId: g.admin.id,
      tipo: 'por_vencer',
      fecha: fechaADate(dia(5)),
      estado: 'enviando',
      intentos: 1,
      intentadoEl: fechaADate(datos.intentadoEl),
      actualizadoEn: datos.actualizadoEn,
    },
  });

describe('fallos y reintentos', () => {
  it('un fallo reintentable se repite el mismo día con la misma clave, hasta 3 veces', async () => {
    const g = await gimnasio();
    canales.correo.programarFallo(CAIDA, 5);
    const espia = espiarCorreo();

    const primera = await ejecutar();
    for (let i = 1; i < 5; i += 1) await ejecutar(instante(0, i * 60));

    expect(primera.estado).toBe('completada');
    expect(primera.resumen).toMatchObject({ avisosCorexa: 0, avisosCorexaFallidos: 1 });
    const fila = await filaDe(g.id);
    expect(fila).toMatchObject({
      estado: 'fallido',
      intentos: 3,
      reintentable: false,
      error: CAIDA.error,
    });
    expect(clavesDe(espia)).toEqual(Array(3).fill(`aviso-corexa-${fila.id}-${HOY}`));
  });

  it('un fallo definitivo no se repite', async () => {
    const g = await gimnasio();
    canales.correo.programarFallo(RECHAZO);
    const espia = espiarCorreo();

    await ejecutar();
    await ejecutar(instante(0, 60));

    expect(espia).toHaveBeenCalledTimes(1);
    expect(await filaDe(g.id)).toMatchObject({ estado: 'fallido', reintentable: false });
  });

  it('una excepción del canal queda como falla del programa, sin repetirse ni copiar su mensaje', async () => {
    const g = await gimnasio();
    const espia = espiarCorreo().mockRejectedValueOnce(new Error('dato privado'));

    const { estado, resumen } = await ejecutar();
    await ejecutar(instante(0, 60));

    expect(estado).toBe('fallida');
    expect(resumen).toMatchObject({ errores: 1, avisosCorexaFallidos: 1 });
    expect(eventos).toContainEqual({
      evento: 'error_aviso_corexa',
      gimnasioId: g.id,
      error: 'Error',
    });
    expect(JSON.stringify(eventos)).not.toContain('dato privado');
    expect(espia).toHaveBeenCalledTimes(1);
    expect(await filaDe(g.id)).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      error: 'Error inesperado al enviar',
    });
  });

  it('lo reintentable de otro día queda fallido y no se envía', async () => {
    const g = await gimnasio();
    canales.correo.programarFallo(CAIDA);
    await ejecutar();
    const espia = espiarCorreo();

    await ejecutar(instante(1));

    expect(espia).not.toHaveBeenCalled();
    expect(await filaDe(g.id)).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      intentos: 1,
      error: CAIDA.error,
    });
  });

  it('una fila "enviando" de hace 31 minutos se reintenta con la misma clave; antes, no', async () => {
    const g = await gimnasio();
    const fila = await filaAMedias(g, { intentadoEl: HOY, actualizadoEn: instante(0, -31) });
    const espia = espiarCorreo();

    await ejecutar(instante(0, -2));
    expect(espia).not.toHaveBeenCalled();
    await ejecutar();

    expect(clavesDe(espia)).toEqual([`aviso-corexa-${fila.id}-${HOY}`]);
    expect(await filaDe(g.id)).toMatchObject({ estado: 'enviado', intentos: 2 });
  });

  it('una fila "enviando" de ayer queda fallida y no se envía', async () => {
    const g = await gimnasio();
    await filaAMedias(g, { intentadoEl: dia(-1), actualizadoEn: instante(-1) });
    const espia = espiarCorreo();

    await ejecutar();

    expect(espia).not.toHaveBeenCalled();
    expect(await filaDe(g.id)).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      error: 'resultado incierto',
    });
  });

  it('con el interruptor apagado, lo que quedó a medias ayer no se toca', async () => {
    const g = await gimnasio();
    await filaAMedias(g, { intentadoEl: dia(-1), actualizadoEn: instante(-1) });
    await apagar();

    await ejecutar();

    expect(await filaDe(g.id)).toMatchObject({ estado: 'enviando', error: null });
  });

  it('al volver a enviar, la fila no conserva el error anterior', async () => {
    const g = await gimnasio();
    canales.correo.programarFallo(SIN_CUPO);
    await ejecutar();
    expect(await filaDe(g.id)).toMatchObject({ estado: 'pendiente', error: SIN_CUPO.error });
    const enviar = canales.correo.enviarCorreo.bind(canales.correo);
    let durante: unknown;
    espiarCorreo().mockImplementation(async (correo) => {
      durante = await filaDe(g.id);
      return enviar(correo);
    });

    await ejecutar(instante(1));

    expect(durante).toMatchObject({ estado: 'enviando', error: null });
  });
});

describe('mientras envía', () => {
  const otroAdministrador = (gimnasioId: string) =>
    crearUsuario(migrador.prisma, { gimnasioId, rol: 'admin' });

  const desactivaciones: [string, (gimnasioId: string, usuarioId: string) => Promise<unknown>][] = [
    [
      'desactivan al segundo administrador',
      (_gimnasioId, id) =>
        migrador.prisma.usuario.update({ where: { id }, data: { activo: false } }),
    ],
    [
      'desactivan el gimnasio',
      (id) => migrador.prisma.gimnasio.update({ where: { id }, data: { activo: false } }),
    ],
  ];

  it.each(desactivaciones)(
    'si durante el primer envío %s, sale un solo correo',
    async (_caso, desactivar) => {
      const g = await gimnasio();
      const otro = await otroAdministrador(g.id);
      const enviar = canales.correo.enviarCorreo.bind(canales.correo);
      espiarCorreo().mockImplementationOnce(async (correo) => {
        await desactivar(g.id, otro.id);
        return enviar(correo);
      });

      await ejecutar();

      expect(destinos()).toEqual([g.email]);
      expect(await filas(g.id)).toHaveLength(1);
    },
  );

  it('dos ejecuciones a la vez, sin bloqueo, llaman una sola vez por administrador', async () => {
    const g = await gimnasio();
    await otroAdministrador(g.id);
    const espia = espiarCorreo();
    const sinBloqueo = { bloquear: () => Promise.resolve(() => Promise.resolve()) };

    await Promise.all([ejecutar(instante(), sinBloqueo), ejecutar(instante(), sinBloqueo)]);

    expect(espia).toHaveBeenCalledTimes(2);
    expect(new Set(clavesDe(espia)).size).toBe(2);
  });

  it('hace una pausa después de cada envío', async () => {
    const g = await gimnasio();
    await otroAdministrador(g.id);
    const pausar = vi.fn(() => Promise.resolve());

    await ejecutar(instante(), { pausar });

    expect(pausar).toHaveBeenCalledTimes(2);
  });

  it('sin cupo no hace la pausa', async () => {
    const g = await gimnasio();
    await otroAdministrador(g.id);
    canales.correo.programarFallo(SIN_CUPO);
    const pausar = vi.fn(() => Promise.resolve());

    await ejecutar(instante(), { pausar });

    expect(pausar).not.toHaveBeenCalled();
  });
});

describe('sin cupo del proveedor', () => {
  const recordatorios = (gimnasioId: string) =>
    migrador.prisma.recordatorio.count({ where: { gimnasioId } });

  it('queda pendiente, los recordatorios no se intentan y sale al día siguiente', async () => {
    const g = await gimnasio();
    await socioPorVencer(g.id, g.admin.id);
    canales.correo.programarFallo(SIN_CUPO);
    const espia = espiarCorreo();
    const enviar = vi.spyOn(canales.correo, 'enviar');

    const primera = await ejecutar();

    expect(primera.estado).toBe('completada');
    expect(primera.resumen).toMatchObject({
      avisosCorexa: 0,
      avisosCorexaFallidos: 0,
      generados: 0,
      enviados: 0,
    });
    expect(await filaDe(g.id)).toMatchObject({ estado: 'pendiente', intentos: 0 });
    expect(espia).toHaveBeenCalledTimes(1);
    expect(enviar).not.toHaveBeenCalled();
    expect(await recordatorios(g.id)).toBe(0);
    expect(eventos).toContainEqual({ evento: 'sin_cupo', gimnasioId: g.id });

    const siguiente = await ejecutar(instante(1));

    expect(siguiente.resumen).toMatchObject({ avisosCorexa: 1, enviados: 1 });
    expect(await filaDe(g.id)).toMatchObject({ estado: 'enviado', intentos: 1 });
  });

  it('con un resultado dudoso queda fallido y reintentable, y no se sigue enviando', async () => {
    const g = await gimnasio();
    await socioPorVencer(g.id, g.admin.id);
    canales.correo.programarFallo({ ...SIN_CUPO, incierto: true });
    const enviar = vi.spyOn(canales.correo, 'enviar');

    await ejecutar();

    expect(await filaDe(g.id)).toMatchObject({
      estado: 'fallido',
      reintentable: true,
      intentos: 1,
    });
    expect(enviar).not.toHaveBeenCalled();
  });

  it('con un intento anterior queda fallido y reintentable, y no se sigue enviando', async () => {
    const g = await gimnasio();
    canales.correo.programarFallo(CAIDA);
    await ejecutar(instante(0, -60));
    await socioPorVencer(g.id, g.admin.id);
    canales.correo.programarFallo(SIN_CUPO);
    const enviar = vi.spyOn(canales.correo, 'enviar');

    await ejecutar();

    expect(await filaDe(g.id)).toMatchObject({
      estado: 'fallido',
      reintentable: true,
      intentos: 2,
    });
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('una falla no detiene lo demás', () => {
  /** Una falla real de la base al reservar el aviso de ese gimnasio o usuario. */
  async function romperAlta(columna: 'gimnasio_id' | 'usuario_id', id: string) {
    await migrador.prisma.$executeRawUnsafe(
      `CREATE FUNCTION prueba_romper_aviso() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'falla de prueba'; END $$`,
    );
    await migrador.prisma.$executeRawUnsafe(
      `CREATE TRIGGER prueba_romper_aviso BEFORE INSERT ON avisos_corexa FOR EACH ROW
       WHEN (NEW.${columna} = '${id}') EXECUTE FUNCTION prueba_romper_aviso()`,
    );
  }

  afterEach(async () => {
    await migrador.prisma.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS prueba_romper_aviso ON avisos_corexa',
    );
    await migrador.prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS prueba_romper_aviso()');
  });

  it('una falla de la base en un gimnasio no detiene a los demás ni a los recordatorios', async () => {
    const roto = await gimnasio();
    const sano = await gimnasio();
    await socioPorVencer(roto.id, roto.admin.id);
    await romperAlta('gimnasio_id', roto.id);

    const { estado, resumen } = await ejecutar();

    expect(estado).toBe('fallida');
    expect(resumen).toMatchObject({ errores: 1, avisosCorexa: 1, enviados: 1 });
    expect(destinos()).toEqual([sano.email]);
    const error = eventos.find((e) => e.evento === 'error_aviso_corexa');
    expect(error).toEqual({
      evento: 'error_aviso_corexa',
      gimnasioId: roto.id,
      error: expect.any(String) as string,
    });
    expect(JSON.stringify(error)).not.toContain('falla de prueba');
  });

  it('una falla con un administrador no impide el correo del otro', async () => {
    const g = await gimnasio();
    const otro = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'admin' });
    await romperAlta('usuario_id', g.admin.id);

    const { resumen } = await ejecutar();

    expect(resumen).toMatchObject({ errores: 1, avisosCorexa: 1 });
    expect(destinos()).toEqual([otro.email]);
  });

  it('si falla el paso completo, los recordatorios salen igual', async () => {
    const g = await gimnasio();
    await socioPorVencer(g.id, g.admin.id);
    // La primera transacción de la tarea es la que lee el interruptor.
    vi.spyOn(app.prisma, '$transaction').mockRejectedValueOnce(new Error('sin conexión'));

    const { estado, resumen } = await ejecutar();

    expect(estado).toBe('fallida');
    expect(resumen).toMatchObject({ errores: 1, avisosCorexa: 0, enviados: 1 });
    expect(eventos).toContainEqual({
      evento: 'error_avisos_corexa',
      error: expect.any(String) as string,
    });
  });
});

describe('la ficha del superadmin', () => {
  const ficha = async (gimnasioId: string) => {
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/plataforma/gimnasios/${gimnasioId}`,
      remoteAddress: ipNueva(),
      headers: conToken(superadmin.token),
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    return respuesta.json<{ ultimoAviso: unknown }>();
  };

  it('trae el último aviso enviado', async () => {
    const g = await gimnasio();
    expect((await ficha(g.id)).ultimoAviso).toBeNull();
    await ejecutar();
    await ejecutar(instante(5));
    // El siguiente falla: no es el último enviado.
    await conVigencia(g.id, dia(36));
    canales.correo.programarFallo(RECHAZO);
    await ejecutar(instante(31));

    expect((await ficha(g.id)).ultimoAviso).toEqual({
      tipo: 'vencimiento',
      enviadoEn: instante(5).toISOString(),
    });
  });
});
