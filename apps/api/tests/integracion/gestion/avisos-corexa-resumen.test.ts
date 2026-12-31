import {
  ACCIONES_AUDITORIA,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  type FechaISO,
  type FuncionPlan,
  type ProblemaWhatsapp,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLAVE_AVISOS_VENCIMIENTO,
  CLAVE_CORREO_ALERTAS,
} from '../../../src/modules/avisos-corexa/ajustes.js';
import { ErrorProveedorPagos } from '../../../src/modules/cobro-en-linea/proveedor.js';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearAppDePrueba, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import {
  crearCobroCorexa,
  crearCuentaCobro,
  crearCuentaCorexa,
  crearPlan,
  crearSocio,
} from '../../apoyo/fabricas.js';
import { conectarCuentaCorexa, crearGimnasioConSuscripcion } from '../../apoyo/pago-corexa.js';
import { conectarWhatsapp } from '../../apoyo/whatsapp.js';

/**
 * El resumen de la mañana al superadmin, dentro de la tarea diaria. La tarea recorre todos los
 * gimnasios activos y mira las ejecuciones anteriores, así que cada prueba deja activos solo sus
 * gimnasios y parte sin ejecuciones.
 */

const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let canales: CanalesFake;
let eventos: ({ evento: string } & Record<string, unknown>)[];

const HOY = parsearFechaISO('2027-01-12') as FechaISO;
const APP_URL = 'https://panel.example.com';
const ALERTAS = 'alertas@example.com';

const dia = (dias: number) => sumarDias(HOY, dias);
/** Mediodía en Chile (verano, UTC−3) del día HOY + dias, más `minutos`. */
const instante = (dias = 0, minutos = 0) =>
  new Date(Date.parse(`${dia(dias)}T15:00:00Z`) + minutos * 60_000);
const A_LAS_8 = instante(0, -240);
const A_LAS_9 = instante(0, -180);
const A_LAS_10 = instante(0, -120);

async function limpiar() {
  await migrador.prisma.ajustePlataforma.deleteMany({
    where: { clave: { in: [CLAVE_AVISOS_VENCIMIENTO, CLAVE_CORREO_ALERTAS] } },
  });
  await migrador.prisma.ejecucionJob.deleteMany();
  await migrador.prisma.cobroCorexa.deleteMany();
  await migrador.prisma.cuentaCorexa.deleteMany();
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

beforeEach(async () => {
  await limpiar();
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  await migrador.prisma.ajustePlataforma.create({
    data: { clave: CLAVE_CORREO_ALERTAS, valor: ALERTAS },
  });
  canales = canalesFake();
  eventos = [];
});

afterEach(async () => {
  vi.restoreAllMocks();
  await arreglarRecordatorios();
  await migrador.prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS prueba_romper_recordatorio()');
});

afterAll(async () => {
  await limpiar();
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

async function gimnasio(nombre = 'Gimnasio Ejemplo') {
  const creado = await crearGimnasioConSuscripcion(prueba, migrador.prisma, {
    vigenteHasta: dia(60),
  });
  await migrador.prisma.gimnasio.update({ where: { id: creado.gimnasio.id }, data: { nombre } });
  return { ...creado, id: creado.gimnasio.id };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

const ejecutar = (ahora: Date = instante(), extra: Partial<OpcionesJob> = {}) =>
  ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:resumen-corexa'),
    registrar: (evento) => eventos.push(evento),
    avisosCorexa: { appUrl: APP_URL },
    ...extra,
  });

const conPagos = () => ({ pagos: { proveedor: prueba.pagos, config: prueba.config } });
const resumenes = () => canales.correo.correos;
/** Las líneas del último resumen, sin los títulos ni el enlace. */
const lineas = () => (resumenes().at(-1)?.texto.split('\n') ?? []).filter((l) => l.endsWith('.'));
const ejecuciones = () => migrador.prisma.ejecucionJob.findMany({ orderBy: { iniciadoEn: 'asc' } });

const avisarTransferencia = (g: Gimnasio) =>
  migrador.prisma.avisoPagoSuscripcion.create({
    data: {
      gimnasioId: g.id,
      reportadoPorId: g.admin.id,
      fechaPago: fechaADate(HOY),
      monto: 39_990,
      meses: 1,
    },
  });

async function membresiaDe(g: Gimnasio, vencimiento: FechaISO) {
  const plan = await crearPlan(migrador.prisma, g.id);
  const socio = await crearSocio(migrador.prisma, g.id);
  const datosDeContacto = await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: {
      aceptaCorreo: true,
      aceptaCorreoEn: new Date(),
      email: `socio.${socio.id}@example.com`,
    },
  });
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate(dia(-27)),
      vencimiento: fechaADate(vencimiento),
    },
  });
  return { socio: datosDeContacto, membresia };
}

/** Un socio que la tarea de recordatorios avisaría hoy por correo. */
const socioPorVencer = (g: Gimnasio) => membresiaDe(g, dia(3));

/** Una cuenta de COREXA que sirve para consultar y un cobro abierto por confirmar. */
async function cobroPorConfirmar(g: Gimnasio) {
  await conectarCuentaCorexa(migrador.prisma, prueba.pagos.vendedorId);
  await migrador.prisma.cuentaCorexa.update({
    where: { id: 1 },
    data: { tokenExpiraEn: instante(90) },
  });
  await crearCobroCorexa(migrador.prisma, { gimnasioId: g.id, creadoPorId: g.admin.id });
}

interface Falla {
  evento: string;
  gimnasioId: string | null;
  error: string | null;
}

/** Una ejecución anterior que terminó con esas fallas. */
const ejecucionAnterior = (terminadoEn: Date, fallas: Falla[]) =>
  migrador.prisma.ejecucionJob.create({
    data: {
      nombre: 'recordatorios',
      iniciadoEn: terminadoEn,
      terminadoEn,
      estado: 'fallida',
      resumen: { fallas: fallas.map((falla) => ({ ...falla })) },
    },
  });

/** La cuenta de cobro del gimnasio, conectada en ese momento y apagada como tras un rechazo. */
async function cuentaConectada(g: Gimnasio, conectadaEn: Date) {
  const { id } = await crearCuentaCobro(migrador.prisma, g.id, {
    conectada: true,
    encendido: false,
  });
  await migrador.prisma.cuentaCobro.update({ where: { id }, data: { conectadaEn } });
}

/** Mercado Pago rechazó renovar la autorización del gimnasio. */
const rechazoDeRenovacion = (g: Gimnasio, creadoEn: Date) =>
  migrador.prisma.auditoria.create({
    data: {
      gimnasioId: g.id,
      accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RENOVACION_FALLIDA,
      entidad: 'cuenta_cobro',
      creadoEn,
    },
  });

/** Un aviso de vencimiento que no salió: su último intento y cuándo quedó cerrado. */
const avisoFallido = (g: Gimnasio, intentadoEl: FechaISO, actualizadoEn: Date) =>
  migrador.prisma.avisoCorexa.create({
    data: {
      gimnasioId: g.id,
      usuarioId: g.admin.id,
      tipo: 'por_vencer',
      fecha: fechaADate(dia(5)),
      estado: 'fallido',
      intentos: 1,
      intentadoEl: fechaADate(intentadoEl),
      actualizadoEn,
    },
  });

/** Hace fallar la base al generar los recordatorios del gimnasio, hasta `arreglarRecordatorios`. */
async function romperRecordatorios(gimnasioId: string) {
  await migrador.prisma.$executeRawUnsafe(
    `CREATE FUNCTION prueba_romper_recordatorio() RETURNS trigger LANGUAGE plpgsql AS
     $$ BEGIN RAISE EXCEPTION 'dato privado'; END $$`,
  );
  await migrador.prisma.$executeRawUnsafe(
    `CREATE TRIGGER prueba_romper_recordatorio BEFORE INSERT ON recordatorios FOR EACH ROW
     WHEN (NEW.gimnasio_id = '${gimnasioId}') EXECUTE FUNCTION prueba_romper_recordatorio()`,
  );
}

const arreglarRecordatorios = () =>
  migrador.prisma.$executeRawUnsafe(
    'DROP TRIGGER IF EXISTS prueba_romper_recordatorio ON recordatorios',
  );

const consultaAProveedor = () => vi.spyOn(prueba.pagos, 'buscarPorReferencia');
const LINEA_PAGO_COREXA = 'Falló la revisión del pago de COREXA de Gimnasio Ejemplo';

describe('cuándo sale', () => {
  it('sin nada que contar no manda correo y termina completada', async () => {
    await gimnasio();

    const { estado } = await ejecutar();

    expect(estado).toBe('completada');
    expect(resumenes()).toHaveLength(0);
    const [guardada] = await ejecuciones();
    expect(guardada?.resumen).toMatchObject({ fallas: [], resumenEnviado: false });
  });

  it('una transferencia avisada sale una vez al día aunque la tarea corra cinco veces, y de nuevo al día siguiente si sigue pendiente', async () => {
    await avisarTransferencia(await gimnasio());

    for (let i = 0; i < 5; i += 1) await ejecutar(instante(0, i * 30));

    expect(resumenes()).toHaveLength(1);
    const guardadas = await ejecuciones();
    expect(resumenes()[0]).toMatchObject({
      destino: ALERTAS,
      asunto: 'COREXA: 1 cosa que revisar',
      claveIdempotencia: `resumen-corexa-${guardadas[0]?.id ?? ''}`,
    });
    expect(lineas()).toEqual(['Gimnasio Ejemplo avisó que transfirió $39.990.']);
    expect(guardadas.map((e) => (e.resumen as { resumenEnviado: boolean }).resumenEnviado)).toEqual(
      [true, false, false, false, false],
    );
    expect(eventos.find((e) => e.evento === 'job_terminado')).toMatchObject({
      fallas: 0,
      resumenEnviado: true,
    });

    await ejecutar(instante(1));

    expect(resumenes()).toHaveLength(2);
  });

  it('una falla interna se cuenta una vez y no al día siguiente', async () => {
    const g = await gimnasio();
    await socioPorVencer(g);
    await romperRecordatorios(g.id);

    const primera = await ejecutar();
    await arreglarRecordatorios();

    expect(primera.estado).toBe('fallida');
    expect(lineas()).toEqual([
      expect.stringMatching(/^Fallaron los recordatorios de Gimnasio Ejemplo \(.+\)\.$/),
    ]);
    expect(resumenes()[0]?.texto).not.toContain('dato privado');
    expect(eventos.find((e) => e.evento === 'job_terminado')).toMatchObject({ fallas: 1 });

    await ejecutar(instante(1));

    expect(resumenes()).toHaveLength(1);
  });

  it('una falla de Mercado Pago a las 8:00 que a las 9:00 ya no está no se cuenta', async () => {
    await cobroPorConfirmar(await gimnasio());
    consultaAProveedor().mockRejectedValueOnce(new ErrorProveedorPagos(true));

    await ejecutar(A_LAS_8, conPagos());
    await ejecutar(A_LAS_9, conPagos());

    const [primera] = await ejecuciones();
    expect(primera?.resumen).toMatchObject({
      fallas: [{ evento: 'error_pago_corexa', error: 'ErrorProveedorPagos' }],
    });
    expect(resumenes()).toHaveLength(0);
  });

  it('una falla de Mercado Pago que a las 9:00 sigue, sí se cuenta', async () => {
    await cobroPorConfirmar(await gimnasio());
    consultaAProveedor().mockRejectedValue(new ErrorProveedorPagos(true));

    await ejecutar(A_LAS_8, conPagos());
    expect(resumenes()).toHaveLength(0);
    await ejecutar(A_LAS_9, conPagos());

    expect(lineas()).toEqual([`${LINEA_PAGO_COREXA} (ErrorProveedorPagos).`]);
  });

  it('lo que falló antes de las 9:00 sale en el de las 9:00', async () => {
    await cobroPorConfirmar(await gimnasio());
    consultaAProveedor().mockRejectedValueOnce(new Error('falla interna'));

    await ejecutar(A_LAS_8, conPagos());
    expect(resumenes()).toHaveLength(0);
    await ejecutar(A_LAS_9, conPagos());

    expect(lineas()).toEqual([`${LINEA_PAGO_COREXA} (Error).`]);
  });

  it('lo que falla después del resumen de hoy sale en el de mañana, una sola vez', async () => {
    const g = await gimnasio();
    await avisarTransferencia(g);
    await ejecutar(A_LAS_9);
    await socioPorVencer(g);
    await romperRecordatorios(g.id);
    await ejecutar(A_LAS_10);
    await arreglarRecordatorios();
    expect(resumenes()).toHaveLength(1);

    await ejecutar(instante(1, -180));

    expect(lineas()).toEqual([
      'Gimnasio Ejemplo avisó que transfirió $39.990.',
      expect.stringMatching(/^Fallaron los recordatorios de Gimnasio Ejemplo \(.+\)\.$/),
    ]);

    await ejecutar(instante(2, -180));

    expect(resumenes()).toHaveLength(3);
    expect(lineas()).toEqual(['Gimnasio Ejemplo avisó que transfirió $39.990.']);
  });

  it('un aviso que termina de fallar después del resumen de hoy sale en el de mañana', async () => {
    const g = await gimnasio();
    await avisarTransferencia(g);
    await ejecutar(A_LAS_9);
    await avisoFallido(g, HOY, A_LAS_10);

    await ejecutar(instante(1, -180));

    expect(lineas()).toEqual([
      'Gimnasio Ejemplo avisó que transfirió $39.990.',
      'El aviso de vencimiento a Gimnasio Ejemplo no salió.',
    ]);
  });

  it('si lo primero aparece a las 10:00, sale a las 10:00', async () => {
    const g = await gimnasio();
    await ejecutar(A_LAS_9);
    expect(resumenes()).toHaveLength(0);
    await avisarTransferencia(g);

    await ejecutar(A_LAS_10);

    expect(resumenes()).toHaveLength(1);
  });

  it('si el recorrido termina pasadas las 20:59, no sale en esa ejecución', async () => {
    const g = await gimnasio();
    await socioPorVencer(g);
    await avisarTransferencia(g);
    let momento = instante();

    await ejecutar(instante(), {
      reloj: () => momento,
      pausar: () => {
        momento = instante(0, 9 * 60);
        return Promise.resolve();
      },
    });

    expect(resumenes()).toHaveLength(0);
  });
});

describe('qué cuenta', () => {
  it('lo que espera respuesta, en el orden de la tabla y por nombre de gimnasio', async () => {
    const beta = await gimnasio('Gimnasio Beta');
    const alfa = await gimnasio('Gimnasio Alfa');
    const pro = await migrador.prisma.planComercial.create({
      data: { nombre: `Pro ${alfa.id}`, precioMensual: 59_990 },
    });
    await crearCobroCorexa(migrador.prisma, {
      gimnasioId: alfa.id,
      creadoPorId: alfa.admin.id,
      estado: 'por_revisar',
    });
    await migrador.prisma.solicitudPlan.create({
      data: {
        gimnasioId: alfa.id,
        planPedidoId: pro.id,
        tipo: 'sin_cobro',
        monto: 0,
        meses: 0,
        dias: 0,
        planAnteriorId: alfa.plan.id,
        precioAnterior: 39_990,
        pedidoPorId: alfa.admin.id,
      },
    });
    await avisarTransferencia(beta);
    await avisarTransferencia(alfa);

    await ejecutar();

    expect(lineas()).toEqual([
      'Gimnasio Alfa avisó que transfirió $39.990.',
      'Gimnasio Beta avisó que transfirió $39.990.',
      `Gimnasio Alfa pidió el plan ${pro.nombre}.`,
      'Gimnasio Alfa tiene un pago de $39.990 por revisar.',
    ]);
  });

  it('un pago por revisar sale aunque el gimnasio esté suspendido: esa plata ya llegó', async () => {
    const g = await gimnasio('Gimnasio Suspendido');
    await crearCobroCorexa(migrador.prisma, {
      gimnasioId: g.id,
      creadoPorId: g.admin.id,
      estado: 'por_revisar',
    });
    await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } });

    await ejecutar();

    expect(lineas()).toEqual(['Gimnasio Suspendido tiene un pago de $39.990 por revisar.']);
  });

  it('cada evento de falla tiene su línea, con y sin gimnasio', async () => {
    const g = await gimnasio();
    const inactivo = await gimnasio('Gimnasio Cerrado');
    await migrador.prisma.gimnasio.update({ where: { id: inactivo.id }, data: { activo: false } });
    const falla = (evento: string, gimnasioId: string | null, error: string | null = 'Error') =>
      ({ evento, gimnasioId, error }) satisfies Falla;
    await ejecucionAnterior(instante(0, -60), [
      falla('sin_cupo', g.id, null),
      falla('error_job', null, 'TypeError'),
      falla('error_enlace_pago', g.id),
      falla('error_enlace_pago', null),
      falla('error_gimnasio', g.id),
      falla('error_recordatorio', g.id),
      falla('error_recordatorio', inactivo.id),
      falla('error_aviso_corexa', g.id),
      falla('error_avisos_corexa', null),
      falla('error_pago_corexa', g.id),
      falla('error_pagos_corexa', null),
      falla('error_suscripcion', g.id),
      falla('error_suscripciones_gimnasio', null, null),
      falla('error_cobro', g.id),
      falla('error_cobros_gimnasio', g.id),
      falla('error_cobros', null),
      falla('error_cobro', g.id, 'ErrorProveedorPagos'),
      falla('error_resumen_corexa', null),
      falla('error_whatsapp', g.id),
      falla('error_whatsapp', null),
    ]);

    await ejecutar();

    expect(lineas()).toEqual([
      'Falló la revisión de pagos en línea de Gimnasio Ejemplo (Error).',
      'Falló la revisión de pagos en línea (Error).',
      'Falló la revisión del cobro automático de Gimnasio Ejemplo (Error).',
      'Falló la revisión del cobro automático.',
      'Falló la revisión del pago de COREXA de Gimnasio Ejemplo (Error).',
      'Falló la revisión del pago de COREXA (Error).',
      'Falló el aviso de vencimiento a Gimnasio Ejemplo (Error).',
      'Falló el aviso de vencimiento (Error).',
      'Fallaron los recordatorios de Gimnasio Ejemplo (Error).',
      'Fallaron los recordatorios (Error).',
      'Gimnasio Ejemplo: salieron recordatorios sin el botón de pago (Error).',
      'Salieron recordatorios sin el botón de pago (Error).',
      'Falló el envío por WhatsApp de Gimnasio Ejemplo (Error).',
      'Falló el envío por WhatsApp (Error).',
      'Falló la tarea diaria (TypeError).',
      'Se agotó el cupo de correos. Lo que faltaba sale después.',
    ]);
  });

  it('mira 48 horas atrás: lo anterior ya no se cuenta', async () => {
    await gimnasio();
    const conError = (error: string) => [{ evento: 'error_job', gimnasioId: null, error }];
    await ejecucionAnterior(instante(-2, -60), conError('RangeError'));
    await ejecucionAnterior(instante(-2, 60), conError('TypeError'));

    await ejecutar();

    expect(lineas()).toEqual(['Falló la tarea diaria (TypeError).']);
  });

  it('una ejecución cortada, los envíos con fallo definitivo y las dos autorizaciones perdidas, una sola vez', async () => {
    const g = await gimnasio();
    await migrador.prisma.ejecucionJob.create({
      data: { nombre: 'recordatorios', iniciadoEn: instante(-3) },
    });
    await migrador.prisma.ejecucionJob.create({
      data: { nombre: 'recordatorios', iniciadoEn: instante(-4) },
    });
    const { membresia } = await membresiaDe(g, dia(200));
    const recordatorio = (numero: number, reintentable: boolean, actualizadoEn: Date) =>
      migrador.prisma.recordatorio.create({
        data: {
          gimnasioId: g.id,
          membresiaId: membresia.id,
          tipo: 'preventivo',
          numero,
          fechaObjetivo: fechaADate(HOY),
          cicloVencimiento: membresia.vencimiento,
          claveIdempotencia: `prueba-resumen-${membresia.id}-${String(numero)}-${String(reintentable)}`,
          estado: 'fallido',
          intentos: 1,
          reintentable,
          creadoEn: instante(0, -60),
          actualizadoEn,
        },
      });
    await recordatorio(1, false, instante(0, -60));
    await recordatorio(2, false, instante(0, -60));
    await recordatorio(3, false, instante(0, -60));
    // Recién intentado: todavía se va a reintentar.
    await recordatorio(1, true, instante());
    await avisoFallido(g, HOY, instante(0, -60));
    await cuentaConectada(g, instante(-3));
    await rechazoDeRenovacion(g, instante(0, -60));
    await crearCuentaCorexa(migrador.prisma, { encendido: false });
    await migrador.prisma.cuentaCorexa.update({
      where: { id: 1 },
      data: { renovacionFallidaEn: instante(0, -60) },
    });

    await ejecutar();

    expect(lineas()).toEqual([
      'Gimnasio Ejemplo: 3 recordatorios no salieron.',
      'El aviso de vencimiento a Gimnasio Ejemplo no salió.',
      'Una ejecución de la tarea se cortó a la mitad.',
      'Mercado Pago retiró la autorización de Gimnasio Ejemplo.',
      'Mercado Pago retiró la autorización de COREXA.',
    ]);

    // Al día siguiente solo sale lo nuevo: el que se estaba reintentando se quedó sin plazo.
    await ejecutar(instante(1));

    expect(resumenes()).toHaveLength(2);
    expect(lineas()).toEqual(['Gimnasio Ejemplo: 1 recordatorio no salió.']);
  });

  it('un aviso intentado hace semanas que recién se cierra no se cuenta', async () => {
    const viejo = await gimnasio('Gimnasio Antiguo');
    const reciente = await gimnasio('Gimnasio Reciente');
    await avisoFallido(viejo, dia(-21), instante(0, -60));
    await avisoFallido(reciente, dia(-1), instante(0, -60));

    await ejecutar();

    expect(lineas()).toEqual(['El aviso de vencimiento a Gimnasio Reciente no salió.']);
  });

  const LINEA_RETIRADA = 'Mercado Pago retiró la autorización de Gimnasio Ejemplo.';

  it('el primer rechazo desde que se conectó la cuenta sale, aunque haya otros antes y después', async () => {
    const g = await gimnasio();
    // Este es de una conexión anterior.
    await rechazoDeRenovacion(g, instante(-5));
    await cuentaConectada(g, instante(-3));
    await rechazoDeRenovacion(g, instante(0, -120));
    await rechazoDeRenovacion(g, instante(0, -60));

    await ejecutar();

    expect(lineas()).toEqual([LINEA_RETIRADA]);
  });

  it('un rechazo repetido de una autorización que ya se contó no vuelve a salir', async () => {
    const g = await gimnasio();
    await cuentaConectada(g, instante(-3));
    await rechazoDeRenovacion(g, instante(-1, -60));
    await migrador.prisma.ejecucionJob.create({
      data: {
        nombre: 'recordatorios',
        iniciadoEn: instante(-1),
        terminadoEn: instante(-1),
        estado: 'completada',
        resumen: { resumenEnviado: true, fallas: [] },
      },
    });
    await rechazoDeRenovacion(g, instante(0, -60));

    await ejecutar();

    expect(resumenes()).toHaveLength(0);
  });

  it('si reconectaron después del rechazo, no sale', async () => {
    const g = await gimnasio();
    await rechazoDeRenovacion(g, instante(0, -120));
    await cuentaConectada(g, instante(0, -60));

    await ejecutar();

    expect(resumenes()).toHaveLength(0);
  });

  it('sin cuenta conectada no sale', async () => {
    await rechazoDeRenovacion(await gimnasio(), instante(0, -60));

    await ejecutar();

    expect(resumenes()).toHaveLength(0);
  });

  it('el correo no lleva datos del socio cuyo recordatorio falló', async () => {
    const g = await gimnasio();
    const { socio } = await socioPorVencer(g);
    canales.correo.programarFallo({ error: 'rechazado', reintentable: false });

    await ejecutar();

    expect(lineas()).toEqual(['Gimnasio Ejemplo: 1 recordatorio no salió.']);
    const correo = JSON.stringify(resumenes()[0]);
    for (const dato of [socio.nombre, socio.apellido, socio.rut, socio.telefono, socio.email]) {
      expect(correo).not.toContain(dato);
    }
  });
});

describe('el WhatsApp de los gimnasios', () => {
  async function conProblema(
    nombre: string,
    problema: ProblemaWhatsapp | null,
    funciones?: FuncionPlan[],
  ) {
    const g = await gimnasio(nombre);
    await conectarWhatsapp(migrador.prisma, g.id, funciones ? { funciones } : {});
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.id },
      data: { problema },
    });
    return g;
  }

  it('una línea por cada gimnasio conectado con un problema, con su texto', async () => {
    await conProblema('Gimnasio Ejemplo', 'pago');
    await conProblema('Gimnasio Muestra', 'clave');
    await conProblema('Gimnasio Prueba', 'restringida');
    await conProblema('Gimnasio Sano', null);

    await ejecutar();

    expect(lineas()).toEqual([
      'Gimnasio Ejemplo: Meta no pudo cobrar los mensajes de WhatsApp.',
      'Gimnasio Muestra: Meta ya no acepta la conexión de WhatsApp.',
      'Gimnasio Prueba: Meta restringió la cuenta de WhatsApp.',
    ]);
    // Del gimnasio solo va el nombre: nada de su número.
    expect(resumenes()[0]?.texto).not.toContain('+56');
  });

  it('no informa sin la función en el plan, desconectado ni inactivo', async () => {
    await conProblema('Gimnasio Básico', 'pago', []);
    const desconectado = await conProblema('Gimnasio Suelto', 'pago');
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: desconectado.id },
      data: { encendida: false, desconectadaEn: new Date() },
    });
    const inactivo = await conProblema('Gimnasio Cerrado', 'pago');
    await migrador.prisma.gimnasio.update({ where: { id: inactivo.id }, data: { activo: false } });

    await ejecutar();

    expect(resumenes()).toHaveLength(0);
  });
});

describe('cuando no se puede mandar', () => {
  it('sin dirección no manda nada y no falla', async () => {
    await avisarTransferencia(await gimnasio());
    await migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_CORREO_ALERTAS } });

    const { estado, resumen } = await ejecutar();

    expect(estado).toBe('completada');
    expect(resumen.errores).toBe(0);
    expect(resumenes()).toHaveLength(0);
  });

  it('con una dirección no permitida tampoco', async () => {
    await avisarTransferencia(await gimnasio());
    canales.correoPermitido = (destino) => destino !== ALERTAS;

    const { estado } = await ejecutar();

    expect(estado).toBe('completada');
    expect(resumenes()).toHaveLength(0);
  });

  it('si el proveedor lo rechaza, la ejecución queda fallida, los recordatorios salieron igual y la siguiente lo manda', async () => {
    const g = await gimnasio();
    await socioPorVencer(g);
    await avisarTransferencia(g);
    const envio = vi
      .spyOn(canales.correo, 'enviarCorreo')
      .mockResolvedValueOnce({ ok: false, error: 'rechazado', reintentable: false });

    const primera = await ejecutar();

    expect(primera.estado).toBe('fallida');
    expect(primera.resumen).toMatchObject({ errores: 1, enviados: 1 });
    expect(eventos).toContainEqual({ evento: 'error_resumen_corexa', error: 'Error rechazado' });
    expect(JSON.stringify(eventos)).not.toContain(ALERTAS);
    const [guardada] = await ejecuciones();
    expect(guardada?.resumen).toMatchObject({ resumenEnviado: false });

    const segunda = await ejecutar(instante(0, 60));

    expect(segunda.estado).toBe('completada');
    expect(envio).toHaveBeenCalledTimes(2);
    // La falla del propio resumen no se cuenta.
    expect(lineas()).toEqual(['Gimnasio Ejemplo avisó que transfirió $39.990.']);
  });

  it.each([
    ['sin_cupo', { sinCupo: true, reintentable: true }],
    ['incierto', { incierto: true, reintentable: true }],
  ])(
    'el registro dice por qué no salió (%s), sin el texto del proveedor',
    async (codigo, fallo) => {
      await avisarTransferencia(await gimnasio());
      canales.correo.programarFallo({ error: 'texto del proveedor', ...fallo });

      await ejecutar();

      expect(eventos).toContainEqual({ evento: 'error_resumen_corexa', error: `Error ${codigo}` });
      expect(JSON.stringify(eventos)).not.toContain('texto del proveedor');
    },
  );
});
