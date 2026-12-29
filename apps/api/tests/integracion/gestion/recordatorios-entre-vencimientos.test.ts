import {
  fechaADate,
  parsearFechaISO,
  sumarDias,
  type FechaISO,
  type Pago,
  type TipoAviso,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
import { generarAvisos } from '../../../src/modules/recordatorios/generar.js';
import type { EnvioWhatsapp } from '../../../src/modules/whatsapp/canal-gimnasio.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearSocio } from '../../apoyo/fabricas.js';
import { conectarWhatsapp, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * El límite de cobranza no se olvida cuando cambia el vencimiento (diseño 2026-12-28, §1): la
 * separación entre avisos de deuda y "nunca dos el mismo día" miran todo lo que le llegó al
 * socio. Los contadores del moroso siguen siendo por ciclo. Planes por meses, con 5 días de
 * gracia; WhatsApp apagado salvo donde se dice.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let g: Awaited<ReturnType<typeof nuevoGimnasio>>;
let canales: CanalesFake;

const HOY = parsearFechaISO('2026-12-10') as FechaISO;
const HORA = 60;
/** Mediodía en Chile (horario de verano, UTC−3) del día HOY + dias, más `minutos`. */
const instante = (dias = 0, minutos = 0) =>
  new Date(Date.parse(`${sumarDias(HOY, dias)}T15:00:00Z`) + minutos * 60_000);

async function nuevoGimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: 'Mensual',
      precio: 25_000,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  return { gimnasio, admin, plan };
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  g = await nuevoGimnasio();
  canales = canalesFake();
});

afterEach(async () => {
  await prueba.esperarSegundoPlano();
  vi.useRealTimers();
});

afterAll(async () => {
  await prueba.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

/** Un socio que acepta correo y WhatsApp, con una membresía que vence `dias` después de HOY. */
async function socio(dias: number) {
  const creado = await crearSocio(migrador.prisma, g.gimnasio.id);
  const email = `socia.${creado.id}@example.com`;
  const datos = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      email,
      aceptaCorreo: true,
      aceptaCorreoEn: new Date(),
      aceptaWhatsapp: true,
      aceptaWhatsappEn: new Date(),
    },
  });
  return { ...datos, email, membresia: await membresiaDe(creado.id, dias) };
}
type Socio = Awaited<ReturnType<typeof socio>>;

function membresiaDe(socioId: string, dias: number, estado: 'activa' | 'terminada' = 'activa') {
  const vencimiento = sumarDias(HOY, dias);
  return migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
      estado,
    },
  });
}

interface Aviso {
  tipo: TipoAviso;
  /** Día, contado desde HOY, en que salió. */
  dia: number;
  /** Vencimiento del ciclo, en días desde HOY; por defecto, el de la membresía. */
  ciclo?: number;
  /** El proveedor lo rechazó: no llegó. */
  rechazado?: boolean;
  /** Quedó sin respuesta del proveedor: pudo llegar, en su último intento (`dia`). */
  incierto?: boolean;
}

/** Un aviso que quedó de antes. */
function anotar(membresia: { id: string; vencimiento: Date }, p: Aviso) {
  const ciclo = p.ciclo === undefined ? membresia.vencimiento : fechaADate(sumarDias(HOY, p.ciclo));
  return migrador.prisma.recordatorio.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      tipo: p.tipo,
      numero: 1,
      estado: p.rechazado || p.incierto ? 'fallido' : 'enviado',
      incierto: p.incierto ?? false,
      canal: 'correo',
      // Uno en duda estaba previsto para antes del último intento.
      fechaObjetivo: fechaADate(sumarDias(HOY, p.incierto ? p.dia - 5 : p.dia)),
      cicloVencimiento: ciclo,
      claveIdempotencia: `prueba:${membresia.id}:${p.tipo}:${String(p.dia)}`,
      enviadoEn: p.rechazado || p.incierto ? null : instante(p.dia),
      actualizadoEn: instante(p.dia),
    },
  });
}

const dependencias = (ahora: Date, whatsapp: EnvioWhatsapp | null) => ({
  prisma: app.prisma,
  enlaces: ENLACES_PRUEBA,
  canales,
  whatsapp,
  ahora,
  reloj: () => ahora,
});

function ejecutar(ahora: Date = instante(), whatsapp: EnvioWhatsapp | null = null) {
  return ejecutarRecordatorios({
    ...dependencias(ahora, whatsapp),
    bloquear: () => app.intentarBloqueo('prueba:entre-vencimientos'),
  });
}

/** Los avisos de moroso que salieron a ese socio, por ciclo. */
async function morosos({ id }: Socio) {
  const filas = await migrador.prisma.recordatorio.findMany({
    where: { membresia: { socioId: id }, tipo: 'moroso', estado: 'enviado' },
    orderBy: { enviadoEn: 'asc' },
  });
  return filas.map((f) => ({
    enviadoEn: f.enviadoEn,
    ciclo: f.cicloVencimiento,
    numero: f.numero,
  }));
}

const delJob = ({ email }: Socio) =>
  canales.correo.enviados.filter((m) => m.destino === email).map((m) => m.plantilla);

/** Una petición del administrador con el reloj puesto en ese instante. */
async function pedir(ahora: Date, method: 'POST' | 'PUT', url: string, payload: object) {
  vi.useFakeTimers({ toFake: ['Date'], now: ahora });
  const token = accessTokenDe(await login(prueba.app, g.admin.email));
  const respuesta = await prueba.app.inject({
    method,
    url,
    payload,
    headers: conToken(token),
    remoteAddress: ipNueva(),
  });
  await prueba.esperarSegundoPlano();
  vi.useRealTimers();
  return respuesta;
}

async function pagarUnMes(s: Socio, ahora: Date, vencimientoEsperado: FechaISO) {
  const respuesta = await pedir(ahora, 'POST', `/v1/socios/${s.id}/pagos`, {
    monto: 25_000,
    medio: 'efectivo',
    fechaPago: ahora.toISOString().slice(0, 10),
    vencimientoEsperado,
  });
  expect(respuesta.statusCode, respuesta.body).toBe(201);
  return respuesta.json<{ pago: Pago }>().pago;
}

/** Vence el 1 de octubre: debe dos meses y, pagando uno, sigue moroso (1 de noviembre). */
const ATRASADO = -70;
const CICLO_ANTERIOR = parsearFechaISO('2026-10-01') as FechaISO;
const CICLO_PAGADO = parsearFechaISO('2026-11-01') as FechaISO;

describe('el vencimiento cambia y el socio sigue debiendo', () => {
  it('tras un pago parcial espera 3 días y parte la numeración de nuevo', async () => {
    const s = await socio(ATRASADO);
    await ejecutar();
    await pagarUnMes(s, instante(0, HORA), CICLO_PAGADO);

    await ejecutar(instante(1));
    await ejecutar(instante(2));
    expect(delJob(s)).toEqual(['recordatorio_moroso']);

    await ejecutar(instante(3));

    expect(await morosos(s)).toEqual([
      { enviadoEn: instante(), ciclo: fechaADate(CICLO_ANTERIOR), numero: 1 },
      { enviadoEn: instante(3), ciclo: fechaADate(CICLO_PAGADO), numero: 1 },
    ]);
  });

  it('al corregir el inicio no sale otro aviso de deuda el mismo día', async () => {
    const s = await socio(ATRASADO);
    await ejecutar();
    // Sin pagos, el vencimiento se recalcula desde el inicio nuevo.
    const respuesta = await pedir(instante(0, HORA), 'PUT', `/v1/socios/${s.id}/membresia`, {
      planId: g.plan.id,
      inicio: '2026-09-15',
      vencimientoEsperado: '2026-10-15',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);

    await ejecutar(instante(0, 2 * HORA));

    expect(delJob(s)).toEqual(['recordatorio_moroso']);
  });

  it('al anular un pago se respetan los avisos del ciclo que se cerró', async () => {
    const s = await socio(ATRASADO);
    const pago = await pagarUnMes(s, instante(-1), CICLO_PAGADO);
    await ejecutar();
    const respuesta = await pedir(instante(0, HORA), 'POST', `/v1/pagos/${pago.id}/anular`, {
      motivo: 'Cobro mal registrado',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);

    await ejecutar(instante(1));
    await ejecutar(instante(2));
    expect(delJob(s)).toEqual(['recordatorio_moroso']);

    await ejecutar(instante(3));
    expect((await morosos(s))[1]).toEqual({
      enviadoEn: instante(3),
      ciclo: fechaADate(CICLO_ANTERIOR),
      numero: 1,
    });
  });

  it('no pasa de 2 avisos en 7 días aunque estén repartidos en dos ciclos', async () => {
    const s = await socio(-20);
    await anotar(s.membresia, { tipo: 'moroso', dia: -6, ciclo: -80 });
    await anotar(s.membresia, { tipo: 'moroso', dia: -3, ciclo: -50 });

    await ejecutar();
    expect(delJob(s)).toEqual([]);

    await ejecutar(instante(1));
    expect(delJob(s)).toEqual(['recordatorio_moroso']);
  });

  it('una membresía nueva que parte atrasada respeta lo que salió por la anterior', async () => {
    const s = await socio(-20);
    const anterior = await membresiaDe(s.id, -50, 'terminada');
    await anotar(anterior, { tipo: 'moroso', dia: -1 });

    await ejecutar();

    expect(delJob(s)).toEqual([]);
  });

  it('una fila que ya estaba pendiente espera al enviarse, sin gastar el intento', async () => {
    const s = await socio(-20);
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    const { id } = await migrador.prisma.recordatorio.findFirstOrThrow({
      where: { membresiaId: s.membresia.id },
    });
    await anotar(s.membresia, { tipo: 'moroso', dia: -1, ciclo: -50 });

    await expect(
      enviarRecordatorio(dependencias(instante(), null), { gimnasioId: g.gimnasio.id, id }),
    ).resolves.toBe('sin_cambios');

    expect(await migrador.prisma.recordatorio.findUniqueOrThrow({ where: { id } })).toMatchObject({
      estado: 'pendiente',
      intentos: 0,
    });
    expect(delJob(s)).toEqual([]);
  });

  it('uno en duda cuenta desde su último intento; uno rechazado no cuenta', async () => {
    const enDuda = await socio(-20);
    const rechazado = await socio(-20);
    await anotar(enDuda.membresia, { tipo: 'moroso', dia: -1, ciclo: -50, incierto: true });
    await anotar(rechazado.membresia, { tipo: 'moroso', dia: -1, ciclo: -50, rechazado: true });

    await ejecutar();

    expect(delJob(enDuda)).toEqual([]);
    expect(delJob(rechazado)).toEqual(['recordatorio_moroso']);
  });

  it('los avisos de un socio no hacen esperar a otro', async () => {
    const conAviso = await socio(-20);
    const sinAviso = await socio(-20);
    await anotar(conAviso.membresia, { tipo: 'moroso', dia: -1, ciclo: -50 });

    await ejecutar();

    expect(delJob(conAviso)).toEqual([]);
    expect(delJob(sinAviso)).toEqual(['recordatorio_moroso']);
  });

  it('el WhatsApp de renovación pendiente también espera 3 días', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const whatsapp = envioWhatsappDePrueba();
    const s = await socio(-20);
    // El primer correo de moroso no llegó: el único aviso de deuda que le llegó es el anterior.
    await anotar(s.membresia, { tipo: 'moroso', dia: -3, rechazado: true });
    await anotar(s.membresia, { tipo: 'vencido', dia: -1, ciclo: -50 });

    await ejecutar(instante(0), whatsapp);
    await ejecutar(instante(1), whatsapp);
    expect(whatsapp.proveedor.enviados).toEqual([]);

    await ejecutar(instante(2), whatsapp);
    expect(whatsapp.proveedor.enviados).toHaveLength(1);
  });
});
