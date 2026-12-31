import { randomUUID } from 'node:crypto';
import {
  calcularDigitoVerificador,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  TEXTO_PROBLEMA_WHATSAPP,
  type FechaISO,
  type TipoAviso,
} from '@corexa/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
import { generarAvisos } from '../../../src/modules/recordatorios/generar.js';
import { reponerAvisoOmitido } from '../../../src/modules/recordatorios/reponer.js';
import { anotarProblema } from '../../../src/modules/whatsapp/problema.js';
import { PagosFake } from '../../apoyo/pagos-fake.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasioCompleto,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';
import { conectarWhatsapp, darFunciones, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * El correo es el canal de los avisos del plan y WhatsApp solo manda dos refuerzos, desde el
 * número de cada gimnasio (diseño 2026-12-28, §1 y §3). Meta es el simulado. El job recorre todos
 * los gimnasios activos, así que cada prueba deja activos solo los suyos. Con los valores por
 * defecto: 3 días de aviso y 5 de gracia.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

const HOY = parsearFechaISO('2026-12-10') as FechaISO;
const HORA = 60;
/** Mediodía en Chile (horario de verano, UTC−3) del día HOY + dias, más `minutos`. */
const instante = (dias = 0, minutos = 0) =>
  new Date(Date.parse(`${sumarDias(HOY, dias)}T15:00:00Z`) + minutos * 60_000);

let g: GimnasioCompleto;
let canales: CanalesFake;
let whatsapp: ReturnType<typeof envioWhatsappDePrueba>;

async function nuevoGimnasio() {
  const creado = await crearGimnasioCompleto(migrador.prisma);
  // La membresía de la fábrica no genera avisos: cada prueba crea las suyas.
  await migrador.prisma.membresia.update({
    where: { id: creado.membresia.id },
    data: { estado: 'terminada' },
  });
  return creado;
}

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  g = await nuevoGimnasio();
  canales = canalesFake();
  whatsapp = envioWhatsappDePrueba();
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

interface Caso {
  /** Días entre HOY y el vencimiento; por defecto vence HOY. */
  dias?: number;
  aceptaWhatsapp?: boolean;
  correo?: boolean;
}

async function socio(caso: Caso = {}, gimnasio: GimnasioCompleto = g) {
  const creado = await crearSocio(migrador.prisma, gimnasio.gimnasio.id);
  const email = `socia.${creado.id}@example.com`;
  const acepta = caso.aceptaWhatsapp ?? true;
  const correo = caso.correo ?? false;
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      aceptaWhatsapp: acepta,
      aceptaWhatsappEn: acepta ? new Date() : null,
      aceptaCorreo: correo,
      aceptaCorreoEn: correo ? new Date() : null,
      email,
    },
  });
  const vencimiento = sumarDias(HOY, caso.dias ?? 0);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: gimnasio.gimnasio.id,
      socioId: creado.id,
      planId: gimnasio.plan.id,
      creadoPorId: gimnasio.admin.id,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
    },
  });
  return { id: creado.id, email, membresia };
}

function ejecutar(ahora: Date = instante(), opciones: Partial<OpcionesJob> = {}) {
  return ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    whatsapp,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:whatsapp'),
    ...opciones,
  });
}

/** Corre la tarea cada uno de esos días, al mediodía. */
async function correr(...dias: number[]) {
  for (const dia of dias) await ejecutar(instante(dia));
}

/** Del día -3 al día `hasta`, sin saltarse ninguno. */
const hastaElDia = (hasta: number) => correr(...Array.from({ length: hasta + 4 }, (_, i) => i - 3));

const filasDe = (membresia: { id: string }) =>
  migrador.prisma.recordatorio.findMany({
    where: { membresiaId: membresia.id },
    orderBy: [{ creadoEn: 'asc' }, { id: 'asc' }],
  });

async function filaDe(membresia: { id: string }, tipo: TipoAviso) {
  const fila = (await filasDe(membresia)).find((f) => f.tipo === tipo);
  if (!fila) throw new Error(`No hay recordatorio ${tipo}.`);
  return fila;
}

const tiposDe = async (membresia: { id: string }) => (await filasDe(membresia)).map((f) => f.tipo);

const cuentaDe = (gimnasio: GimnasioCompleto = g) =>
  migrador.prisma.cuentaWhatsapp.findUniqueOrThrow({
    where: { gimnasioId: gimnasio.gimnasio.id },
  });
const porWhatsapp = () => whatsapp.proveedor.enviados;
const mensajesDeMeta = () => porWhatsapp().map((m) => m.mensaje);
const porCorreo = () => canales.correo.enviados.map((m) => m.destino);
const plantillas = () => canales.correo.enviados.map((m) => m.plantilla);
/** Los correos a los administradores (sin plantilla). */
const alertas = () => canales.correo.correos;
const conProblema = (problema: string) =>
  migrador.prisma.cuentaWhatsapp.update({
    where: { gimnasioId: g.gimnasio.id },
    data: { problema, problemaDesde: instante() },
  });

/** La fila del día que vence, reservada y sin enviar. */
async function reservarVenceHoy(caso: Caso = {}) {
  const creado = await socio(caso);
  // El aviso previo de hace 3 días ya pasó.
  await ejecutar(instante(-3));
  await generarAvisos(app.prisma, g.gimnasio.id, instante(), whatsapp);
  return { ...creado, fila: await filaDe(creado.membresia, 'refuerzo_vence_hoy') };
}

function enviarFila(id: string, ahora: Date = instante()) {
  return enviarRecordatorio(
    { prisma: app.prisma, enlaces: ENLACES_PRUEBA, canales, whatsapp, ahora, reloj: () => ahora },
    { gimnasioId: g.gimnasio.id, id },
  );
}

/** Un aviso del ciclo que quedó de antes. `dia`: cuándo salió (o debía salir). */
function anotarAviso(
  membresia: { id: string; vencimiento: Date },
  datos: { tipo: TipoAviso; numero?: number; estado?: 'pendiente' | 'enviado'; dia?: number },
) {
  const { tipo, numero = 1, estado = 'enviado', dia = 0 } = datos;
  const canal = tipo.startsWith('refuerzo_') ? 'whatsapp' : 'correo';
  return migrador.prisma.recordatorio.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      tipo,
      numero,
      estado,
      fechaObjetivo: fechaADate(sumarDias(HOY, dia)),
      cicloVencimiento: membresia.vencimiento,
      claveIdempotencia: `prueba:${membresia.id}:${tipo}:${String(numero)}`,
      ...(estado === 'enviado' ? { canal, enviadoEn: instante(dia) } : {}),
      actualizadoEn: instante(dia),
    },
  });
}

describe('cuándo se reserva un refuerzo', () => {
  it('el día que vence, con su clave, y sale por el número del gimnasio', async () => {
    const cuenta = await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio({ correo: true });

    await hastaElDia(0);

    const fila = await filaDe(membresia, 'refuerzo_vence_hoy');
    expect(fila).toMatchObject({
      claveIdempotencia: `${membresia.id}:refuerzo_vence_hoy:${HOY}:1`,
      numero: 1,
      estado: 'enviado',
      canal: 'whatsapp',
      intentos: 1,
      proveedorMensajeId: 'wamid.simulado-1',
    });
    expect(porWhatsapp()).toEqual([
      {
        token: cuenta.token,
        phoneNumberId: cuenta.phoneNumberId,
        destino: '+56912345678',
        mensaje: 'corexa_vence_hoy_v1',
        variables: ['Socia', g.gimnasio.nombre],
        referencia: fila.id,
        proveedorId: 'wamid.simulado-1',
      },
    ]);
    expect(plantillas()).toEqual(['aviso_vencimiento']);
  });

  it('cada gimnasio usa su propio número y su propia clave', async () => {
    const otro = await nuevoGimnasio();
    const primera = await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const segunda = await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    await socio();
    await socio({}, otro);

    await hastaElDia(0);

    expect(porWhatsapp().map((m) => [m.phoneNumberId, m.token])).toEqual([
      [primera.phoneNumberId, primera.token],
      [segunda.phoneNumberId, segunda.token],
    ]);
  });

  type Preparar = () => Promise<unknown>;
  const cambiarCuenta = (data: object) => () =>
    migrador.prisma.cuentaWhatsapp.update({ where: { gimnasioId: g.gimnasio.id }, data });
  const cambiarMensajes = (data: object) => () =>
    migrador.prisma.mensajeWhatsapp.updateMany({ where: { gimnasioId: g.gimnasio.id }, data });

  const noDisponible: [string, Preparar][] = [
    ['el plan no trae la función', () => darFunciones(migrador.prisma, g.gimnasio.id, [])],
    [
      'no hay cuenta',
      () => migrador.prisma.cuentaWhatsapp.delete({ where: { gimnasioId: g.gimnasio.id } }),
    ],
    ['está apagada', cambiarCuenta({ encendida: false })],
    ['está desconectada', cambiarCuenta({ encendida: false, desconectadaEn: instante() })],
    ['el mensaje no está aprobado', cambiarMensajes({ estado: 'pendiente' })],
    ['Meta lo pasó a promoción', cambiarMensajes({ categoria: 'MARKETING' })],
  ];

  it.each(noDisponible)('si %s, no crea ninguna fila de refuerzo', async (_caso, preparar) => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await preparar();
    const { membresia } = await socio({ correo: true });

    await hastaElDia(9);

    expect(await tiposDe(membresia)).toEqual(['preventivo', 'vencido', 'moroso']);
    expect(porWhatsapp()).toEqual([]);
  });

  it('sin WhatsApp en la instalación tampoco', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio({ correo: true });

    await ejecutar(instante(-3), { whatsapp: null });
    await ejecutar(instante(), { whatsapp: null });

    expect(await tiposDe(membresia)).toEqual(['preventivo']);
  });

  // Sin celular no se puede aceptar WhatsApp: lo impide la base (`socios_whatsapp_check`).
  it('a quien no aceptó WhatsApp tampoco', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio({ aceptaWhatsapp: false, correo: true });

    await hastaElDia(9);

    expect(await tiposDe(membresia)).toEqual(['preventivo', 'vencido', 'moroso']);
  });

  it('con el cobro automático activo no se le avisa que vence hoy', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { id, membresia } = await socio({ correo: true });
    const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, id);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado: 'activa',
    });

    await hastaElDia(0);

    expect(await tiposDe(membresia)).toEqual([]);
  });

  it('primero el correo, y mientras siga en curso no se reserva el refuerzo', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio({ correo: true });
    const generar = () => generarAvisos(app.prisma, g.gimnasio.id, instante(), whatsapp);

    await expect(generar()).resolves.toBe(1);
    await expect(generar()).resolves.toBe(0);
    expect(await tiposDe(membresia)).toEqual(['preventivo']);

    await migrador.prisma.recordatorio.updateMany({
      where: { membresiaId: membresia.id },
      data: { estado: 'omitido', motivoOmision: 'sin canal autorizado' },
    });
    await expect(generar()).resolves.toBe(1);
    expect(await tiposDe(membresia)).toEqual(['preventivo', 'refuerzo_vence_hoy']);
  });

  it('al encender no sale nada atrasado', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await cambiarCuenta({ encendida: false })();
    await socio();
    await hastaElDia(0);

    await cambiarCuenta({ encendida: true })();
    await correr(1);

    expect(porWhatsapp()).toEqual([]);
  });
});

describe('el tipo decide el canal', () => {
  beforeEach(async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
  });

  it('los avisos del plan salen por correo aunque acepte WhatsApp', async () => {
    const casos = await Promise.all([3, -1, -10].map((dias) => socio({ dias, correo: true })));

    await ejecutar();

    expect(porCorreo().sort()).toEqual(casos.map((c) => c.email).sort());
    expect(porWhatsapp()).toEqual([]);
  });

  it('quien solo aceptó WhatsApp recibe los dos refuerzos y nada más', async () => {
    await socio();

    await hastaElDia(30);

    expect(mensajesDeMeta()).toEqual(['corexa_vence_hoy_v1', 'corexa_pendiente_v1']);
    expect(porWhatsapp().map((m) => m.variables)).toEqual([
      ['Socia', g.gimnasio.nombre],
      ['Socia', g.gimnasio.nombre],
    ]);
    expect(porCorreo()).toEqual([]);
  });

  it('quien solo aceptó correo recibe los de siempre', async () => {
    await socio({ aceptaWhatsapp: false, correo: true });

    await hastaElDia(30);

    expect(plantillas()).toEqual([
      'aviso_vencimiento',
      'plan_vencido',
      'recordatorio_moroso',
      'recordatorio_moroso',
      'recordatorio_moroso',
    ]);
    expect(porWhatsapp()).toEqual([]);
  });

  it('con los dos permisos: el correo en sus días y WhatsApp el día 0 y el 9', async () => {
    await socio({ correo: true });
    const salidas: [dia: number, correos: number, whatsapps: number][] = [];

    for (let dia = -3; dia <= 21; dia += 1) {
      const correos = porCorreo().length;
      const whatsapps = porWhatsapp().length;
      await correr(dia);
      const nuevos = [porCorreo().length - correos, porWhatsapp().length - whatsapps] as const;
      if (nuevos[0] + nuevos[1] > 0) salidas.push([dia, ...nuevos]);
    }

    expect(salidas).toEqual([
      [-3, 1, 0],
      [0, 0, 1],
      [1, 1, 0],
      [6, 1, 0],
      [9, 0, 1],
      [13, 1, 0],
      [20, 1, 0],
    ]);
  });

  it.each([
    ['no se le puede entregar', { codigo: 131026 }],
    ['Meta rechaza la solicitud', { codigo: 100 }],
    ['no hay respuesta de Meta', 'sin_respuesta' as const],
  ])('si %s, el refuerzo nunca pasa a correo', async (_caso, falla) => {
    const { membresia } = await socio({ correo: true });
    await correr(-3);
    whatsapp.proveedor.fallarProximo(falla);

    await correr(0);
    await ejecutar(instante(0, 5 * HORA));

    expect(plantillas()).toEqual(['aviso_vencimiento']);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'fallido',
      canal: 'whatsapp',
      reintentable: false,
      intentos: 1,
    });
    expect(await cuentaDe()).toMatchObject({ problema: null });
  });

  it('si el proveedor lanza un error, queda la duda y sin datos del socio', async () => {
    const { membresia } = await socio();
    vi.spyOn(whatsapp.proveedor, 'enviar').mockRejectedValue(new Error('para +56912345678'));

    await hastaElDia(0);

    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      incierto: true,
      error: 'WhatsApp no dio una respuesta clara',
    });
  });
});

describe('justo antes de enviar, el refuerzo se vuelve a revisar', () => {
  beforeEach(async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
  });

  const omitido = { estado: 'omitido', motivoOmision: 'ya no corresponde', intentos: 0 };

  it('si pagó, no sale', async () => {
    const { membresia, fila } = await reservarVenceHoy();
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 30)) },
    });

    await expect(enviarFila(fila.id)).resolves.toBe('omitido');

    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject(omitido);
  });

  it('si cambió el día, no sale', async () => {
    const { membresia, fila } = await reservarVenceHoy();

    await expect(enviarFila(fila.id, instante(1))).resolves.toBe('omitido');

    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject(omitido);
  });

  it('si hoy ya salió otro aviso, no sale', async () => {
    const { membresia, fila } = await reservarVenceHoy();
    await anotarAviso(membresia, { tipo: 'pago_recibido' });

    await expect(enviarFila(fila.id)).resolves.toBe('omitido');

    expect(porWhatsapp()).toEqual([]);
  });

  it('si ya existe el segundo aviso de moroso, el de renovación pendiente no sale', async () => {
    const { membresia } = await socio({ dias: -9 });
    await anotarAviso(membresia, { tipo: 'moroso', dia: -3 });
    await generarAvisos(app.prisma, g.gimnasio.id, instante(), whatsapp);
    const { id } = await filaDe(membresia, 'refuerzo_pendiente');
    await anotarAviso(membresia, { tipo: 'moroso', numero: 2, estado: 'pendiente' });

    await expect(enviarFila(id)).resolves.toBe('omitido');

    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_pendiente')).toMatchObject(omitido);
  });
});

describe('un correo del plan espera su día', () => {
  const enEspera = { estado: 'pendiente', intentos: 0 };
  const soloCorreo = (dias: number) => socio({ dias, aceptaWhatsapp: false, correo: true });

  it('si hoy ya salió otro aviso, sale al día siguiente', async () => {
    const { email, membresia } = await soloCorreo(-1);
    await anotarAviso(membresia, { tipo: 'preventivo' });
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    const { id } = await filaDe(membresia, 'vencido');

    await expect(enviarFila(id)).resolves.toBe('sin_cambios');
    expect(await filaDe(membresia, 'vencido')).toMatchObject(enEspera);

    // La corrida del día lo mira una vez, sin gastar intentos.
    const resultado = await ejecutar();
    expect(resultado.resumen).toMatchObject({ enviados: 0, fallidos: 0, omitidos: 0, errores: 0 });
    expect(await filaDe(membresia, 'vencido')).toMatchObject(enEspera);
    expect(porCorreo()).toEqual([]);

    await correr(1);
    expect(porCorreo()).toEqual([email]);
  });

  it('uno de deuda cumple además los 3 días desde el anterior', async () => {
    const { email, membresia } = await soloCorreo(-10);
    await anotarAviso(membresia, { tipo: 'moroso', estado: 'pendiente' });
    await anotarAviso(membresia, { tipo: 'refuerzo_pendiente', dia: -1 });

    await correr(0, 1);
    expect(porCorreo()).toEqual([]);
    expect(await filaDe(membresia, 'moroso')).toMatchObject(enEspera);

    await correr(2);
    expect(porCorreo()).toEqual([email]);
  });

  it('con un intento anterior no espera: se cierra para no duplicarlo', async () => {
    const { membresia } = await soloCorreo(-1);
    canales.correo.programarFallo({ error: 'correo caído', reintentable: true });
    await correr(0);
    await anotarAviso(membresia, { tipo: 'preventivo' });

    await ejecutar(instante(0, HORA));

    expect(porCorreo()).toEqual([]);
    expect(await filaDe(membresia, 'vencido')).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      intentos: 1,
      error: 'correo caído',
    });
  });

  it('el comprobante nunca espera', async () => {
    const { email, membresia } = await socio({ dias: 30, correo: true });
    await anotarAviso(membresia, { tipo: 'preventivo' });
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(HOY),
        registradoPorId: g.admin.id,
        vencimientoAnterior: fechaADate(HOY),
        vencimientoNuevo: membresia.vencimiento,
      },
    });
    const fila = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: membresia.id,
        tipo: 'pago_recibido',
        fechaObjetivo: fechaADate(HOY),
        cicloVencimiento: membresia.vencimiento,
        claveIdempotencia: `pago:${pago.id}`,
        numero: 1,
        creadoEn: instante(),
        actualizadoEn: instante(),
      },
    });

    await expect(enviarFila(fila.id)).resolves.toBe('enviado');

    expect(porCorreo()).toEqual([email]);
    expect(porWhatsapp()).toEqual([]);
  });

  it('solo WhatsApp hasta el +9, acepta el correo el +10 y el repuesto sale el +12', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { id, email, membresia } = await socio();
    await hastaElDia(9);
    expect(mensajesDeMeta()).toEqual(['corexa_vence_hoy_v1', 'corexa_pendiente_v1']);

    await migrador.prisma.socio.update({
      where: { id },
      data: { aceptaCorreo: true, aceptaCorreoEn: instante(10) },
    });
    const repuestos = await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      reponerAvisoOmitido(tx, id, instante(10)),
    );
    expect(repuestos).toBe(1);

    await correr(10, 11);
    expect(porCorreo()).toEqual([]);
    expect(await filaDe(membresia, 'moroso')).toMatchObject(enEspera);
    await correr(12);
    expect(porCorreo()).toEqual([email]);
    expect(porWhatsapp()).toHaveLength(2);
  });

  /** El correo de "renovación pendiente" del +6 no sale por falta de cupo hasta el +8. */
  async function sinCupoHastaElOcho() {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const creado = await socio({ correo: true });
    await hastaElDia(5);
    for (const dia of [6, 7, 8]) {
      canales.correo.programarFallo({ error: 'sin cupo', reintentable: true, sinCupo: true });
      await correr(dia);
    }
    return creado;
  }

  it('sin cupo de correo del +6 al +9, el +9 sale el correo y no el WhatsApp', async () => {
    await sinCupoHastaElOcho();
    const correos = porCorreo().length;
    const whatsapps = porWhatsapp().length;

    await correr(9);
    await ejecutar(instante(9, HORA));

    expect(porCorreo()).toHaveLength(correos + 1);
    expect(plantillas().at(-1)).toBe('recordatorio_moroso');
    expect(porWhatsapp()).toHaveLength(whatsapps);
  });

  it('un correo atrasado que queda en duda cuenta desde el día en que se intentó', async () => {
    const { membresia } = await sinCupoHastaElOcho();
    canales.correo.programarFallo({
      error: 'sin respuesta',
      reintentable: false,
      incierto: true,
    });

    await correr(9);
    await ejecutar(instante(9, HORA));

    expect(await tiposDe(membresia)).not.toContain('refuerzo_pendiente');
  });
});

describe('errores de Meta: el refuerzo espera y los correos siguen', () => {
  beforeEach(async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
  });

  it('la tarjeta rechazada de un gimnasio no frena a los demás y avisa una sola vez', async () => {
    const otro = await nuevoGimnasio();
    const segunda = await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    const primero = await socio({ correo: true });
    const siguiente = await socio({ correo: true });
    await socio({}, otro);
    // Ni el soporte ni un administrador inactivo reciben el aviso.
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const soporte = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    const inactivo = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    await migrador.prisma.usuario.update({
      where: { id: soporte.id },
      data: { soporteDeId: superadmin.id },
    });
    await migrador.prisma.usuario.update({ where: { id: inactivo.id }, data: { activo: false } });
    await correr(-3);
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enEspera: 2, fallidos: 0, errores: 0 });
    expect(porCorreo().sort()).toEqual([primero.email, siguiente.email].sort());
    expect(porWhatsapp().map((m) => m.phoneNumberId)).toEqual([segunda.phoneNumberId]);
    expect(await cuentaDe()).toMatchObject({ problema: 'pago', problemaDesde: instante() });
    expect((await cuentaDe(otro)).problema).toBeNull();
    expect(alertas().map((c) => c.destino)).toEqual([g.admin.email]);
    const [alerta] = alertas();
    expect(alerta?.texto).toContain(TEXTO_PROBLEMA_WHATSAPP.pago);
    const todo = JSON.stringify(alertas());
    for (const dato of ['+56912345678', 'clave-ficticia', '131042']) {
      expect(todo).not.toContain(dato);
    }
    expect(await filaDe(primero.membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'pendiente',
      canal: 'whatsapp',
      intentos: 0,
    });

    // Al día siguiente ya pasó su turno, y el correo sale igual.
    await correr(1);
    expect(await filaDe(primero.membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'ya no corresponde',
    });
    expect(plantillas()).toContain('plan_vencido');
    expect(alertas()).toHaveLength(1);
  });

  it('avisa una vez por problema: otro problema distinto vuelve a avisar', async () => {
    const deps = { prisma: app.prisma, canales, appUrl: 'https://panel.example.com' };
    for (const [hora, problema] of (['pago', 'pago', 'clave', 'clave'] as const).entries()) {
      await anotarProblema(deps, g.gimnasio.id, problema, instante(0, hora * HORA));
    }
    expect(alertas()).toHaveLength(2);
    expect(await cuentaDe()).toMatchObject({
      problema: 'clave',
      problemaDesde: instante(0, 2 * HORA),
    });
  });

  it('si el correo al administrador falla o no está permitido, todo sigue', async () => {
    const { membresia } = await socio();
    canales.correoPermitido = (destino) => destino !== g.admin.email;
    await correr(-3);
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    await correr(0);
    expect(alertas()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({ estado: 'pendiente' });

    const otro = await nuevoGimnasio();
    await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    await socio({}, otro);
    vi.spyOn(canales.correo, 'enviarCorreo').mockRejectedValue(new Error('caído'));
    await ejecutar(instante(-3), { whatsapp: null });
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    const resultado = await ejecutar(instante(0, HORA));
    expect(resultado.resumen).toMatchObject({ errores: 0 });
  });

  it('por ritmo espera sin gastar el intento', async () => {
    const primero = await socio();
    const siguiente = await socio();
    await correr(-3);
    whatsapp.proveedor.fallarProximo({ estado: 429 });

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enviados: 1, enEspera: 1, fallidos: 0 });
    const filas = await Promise.all(
      [primero, siguiente].map((s) => filaDe(s.membresia, 'refuerzo_vence_hoy')),
    );
    expect(filas.map((f) => [f.estado, f.intentos, f.canal]).sort()).toEqual([
      ['enviado', 1, 'whatsapp'],
      ['pendiente', 0, 'whatsapp'],
    ]);
    // Muchas veces seguidas tampoco lo agota.
    for (const hora of [1, 2, 3, 4]) {
      whatsapp.proveedor.fallarProximo({ codigo: 130429 });
      await ejecutar(instante(0, hora * HORA));
    }
    await ejecutar(instante(0, 5 * HORA));
    expect(porWhatsapp()).toHaveLength(2);
  });

  it('con un problema en la cuenta se reserva y espera a que se resuelva', async () => {
    await conProblema('pago');
    const { membresia } = await socio();

    await hastaElDia(0);
    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'pendiente',
      intentos: 0,
    });
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { problema: null, problemaDesde: null },
    });
    await ejecutar(instante(0, HORA));

    expect(porWhatsapp()).toHaveLength(1);
  });

  const cambiosTrasReservar: [string, () => Promise<unknown>, object][] = [
    [
      'el gimnasio apagó WhatsApp',
      () =>
        migrador.prisma.cuentaWhatsapp.update({
          where: { gimnasioId: g.gimnasio.id },
          data: { encendida: false },
        }),
      { estado: 'omitido', motivoOmision: 'WhatsApp no configurado' },
    ],
    [
      'Meta pausó el mensaje',
      () =>
        migrador.prisma.mensajeWhatsapp.updateMany({
          where: { gimnasioId: g.gimnasio.id },
          data: { estado: 'pausado' },
        }),
      { estado: 'pendiente', canal: 'whatsapp' },
    ],
  ];

  it.each(cambiosTrasReservar)('si %s después de reservarlo', async (_caso, cambiar, queda) => {
    const { membresia, fila } = await reservarVenceHoy();
    await cambiar();

    await enviarFila(fila.id);

    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({ ...queda, intentos: 0 });
  });

  it('un mensaje que ya no está en Meta queda marcado y el aviso espera', async () => {
    const { membresia } = await socio();
    await correr(-3);
    whatsapp.proveedor.fallarProximo({ codigo: 132015 });

    await correr(0);

    const mensaje = await migrador.prisma.mensajeWhatsapp.findFirstOrThrow({
      where: { gimnasioId: g.gimnasio.id, nombre: 'corexa_vence_hoy_v1' },
    });
    expect(mensaje.estado).toBe('pausado');
    expect((await cuentaDe()).problema).toBeNull();
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'pendiente',
      intentos: 0,
    });
  });

  it('si la clave guardada no se puede descifrar, es un problema de la cuenta', async () => {
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenCifrado: 'esto-no-es-un-cifrado' },
    });
    const { membresia } = await socio();
    await correr(-3);

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enEspera: 1, errores: 0 });
    expect(await filaDe(membresia, 'refuerzo_vence_hoy')).toMatchObject({ intentos: 0 });
    expect(await cuentaDe()).toMatchObject({ problema: 'clave' });
    expect(alertas()).toHaveLength(1);
  });
});

describe('tope de 200 socios en 24 horas', () => {
  /** `cuantos` socios a los que ya se les envió por WhatsApp en ese instante. */
  async function yaEnviados(cuantos: number, enviadoEn: Date) {
    const usados = Array.from({ length: cuantos }, (_, i) => ({
      id: randomUUID(),
      membresiaId: randomUUID(),
      rut: `${String(30_000_000 + i)}-${calcularDigitoVerificador(String(30_000_000 + i))}`,
    }));
    const gimnasioId = g.gimnasio.id;
    await migrador.prisma.socio.createMany({
      data: usados.map(({ id, rut }) => ({
        id,
        gimnasioId,
        rut,
        nombre: 'Socia',
        apellido: 'De Prueba',
      })),
    });
    await migrador.prisma.membresia.createMany({
      data: usados.map(({ id, membresiaId }) => ({
        id: membresiaId,
        gimnasioId,
        socioId: id,
        planId: g.plan.id,
        creadoPorId: g.admin.id,
        inicio: fechaADate(sumarDias(HOY, -30)),
        vencimiento: fechaADate(sumarDias(HOY, 60)),
        estado: 'terminada' as const,
      })),
    });
    await migrador.prisma.recordatorio.createMany({
      data: usados.map(({ membresiaId }) => ({
        gimnasioId,
        membresiaId,
        tipo: 'refuerzo_vence_hoy' as const,
        canal: 'whatsapp' as const,
        estado: 'enviado' as const,
        numero: 1,
        fechaObjetivo: fechaADate(HOY),
        cicloVencimiento: fechaADate(HOY),
        claveIdempotencia: `tope:${membresiaId}`,
        enviadoEn,
        actualizadoEn: enviadoEn,
      })),
    });
    return usados;
  }

  it('el socio 201 espera; uno que ya está entre los 200 sigue', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const anteriores = await yaEnviados(199, instante(0, -HORA));
    const doscientos = await socio();
    await hastaElDia(0);
    expect(porWhatsapp()).toHaveLength(1);

    // La primera corrida solo anota el aviso previo (sin correo, se omite).
    const solo = await socio();
    await ejecutar(instante(0, HORA));
    const resultado = await ejecutar(instante(0, 2 * HORA));

    expect(anteriores).toHaveLength(199);
    expect(porWhatsapp()).toHaveLength(1);
    expect(resultado.resumen).toMatchObject({ enEspera: 1 });
    expect(await filaDe(solo.membresia, 'refuerzo_vence_hoy')).toMatchObject({
      estado: 'pendiente',
      intentos: 0,
    });

    // El tope es solo de WhatsApp: un correo sale igual.
    const conCorreo = await socio({ dias: -1, correo: true });
    await ejecutar(instante(0, 3 * HORA));
    expect(porCorreo()).toEqual([conCorreo.email]);

    // Otro aviso a quien ya estaba entre ellos.
    await migrador.prisma.membresia.update({
      where: { id: doscientos.membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 1)) },
    });
    await ejecutar(instante(1, -3 * HORA));
    await ejecutar(instante(1, -2 * HORA));
    expect(porWhatsapp()).toHaveLength(2);
  });

  it('lo incierto de un correo no cuenta', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await yaEnviados(200, instante(0, -HORA));
    await migrador.prisma.recordatorio.updateMany({
      where: { gimnasioId: g.gimnasio.id },
      data: { canal: 'correo', incierto: true },
    });
    await socio();

    await hastaElDia(0);

    expect(porWhatsapp()).toHaveLength(1);
  });
});

describe('botón para pagar', () => {
  const APP_URL = 'https://panel.example.com';
  const pagos: NonNullable<OpcionesJob['pagos']> = {
    proveedor: new PagosFake(),
    config: { APP_URL, API_URL: APP_URL, MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA },
  };
  const enlaceDe = (socioId: string) =>
    migrador.prisma.enlacePago.findFirst({ where: { socioId } });

  async function conCobro(aprobados?: readonly string[]) {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id, {
      funciones: ['whatsapp_automatico', 'cobro_en_linea'],
      ...(aprobados ? { aprobados } : {}),
    });
    await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
  }

  /** El día que vence, pasado ya el aviso previo. */
  async function elDiaQueVence(opciones: Partial<OpcionesJob> = {}) {
    await ejecutar(instante(-3), { pagos });
    await ejecutar(instante(), { pagos, ...opciones });
  }

  it('si el gimnasio cobra en línea, lleva el código del enlace del socio y no la URL', async () => {
    await conCobro();
    const { id, membresia } = await socio();
    const lineas: string[] = [];

    await elDiaQueVence({ registrar: (e) => lineas.push(JSON.stringify(e)) });

    const codigo = (await enlaceDe(id))?.codigo;
    expect(porWhatsapp()).toMatchObject([
      { mensaje: 'corexa_vence_hoy_pago_v1', codigoPago: codigo },
    ]);
    const guardado = lineas.join('\n') + JSON.stringify(await filasDe(membresia));
    expect(guardado).not.toContain(codigo);
  });

  it('sin la versión con botón aprobada, sale la simple y no se crea un enlace', async () => {
    await conCobro(['corexa_vence_hoy_v1']);
    const { id } = await socio();
    await elDiaQueVence();
    expect(mensajesDeMeta()).toEqual(['corexa_vence_hoy_v1']);
    expect(porWhatsapp()[0]).not.toHaveProperty('codigoPago');
    expect(await enlaceDe(id)).toBeNull();
  });

  it('sin cobro en línea, sale sin botón', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await socio();
    await elDiaQueVence();
    expect(mensajesDeMeta()).toEqual(['corexa_vence_hoy_v1']);
  });
});

describe('registros', () => {
  it('no llevan teléfonos, claves ni textos', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email } = await socio({ correo: true });
    await socio();
    await correr(-3);
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    const lineas: string[] = [];

    await ejecutar(instante(), { registrar: (e) => lineas.push(JSON.stringify(e)) });

    const guardado = [
      lineas.join('\n'),
      JSON.stringify(await migrador.prisma.ejecucionJob.findMany()),
      JSON.stringify(
        await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.gimnasio.id } }),
      ),
    ].join('\n');
    for (const dato of ['+56912345678', 'clave-ficticia', email, 'ignora este mensaje']) {
      expect(guardado).not.toContain(dato);
    }
  });
});
