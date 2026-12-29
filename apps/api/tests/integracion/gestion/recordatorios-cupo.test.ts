import { fechaADate, parsearFechaISO, sumarDias, type FechaISO } from '@corexa/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
import { clavePagoRecibido } from '../../../src/modules/recordatorios/generar.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { crearGimnasioCompleto, crearSocio, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/** Casos del job antes de encenderlo: cupo del proveedor, avisos viejos y ejecuciones colgadas. */
const app = conectarComoApp();
const migrador = conectarComoMigrador();
const HOY = parsearFechaISO('2026-12-10') as FechaISO;
/** Mediodía en Chile del día HOY + dias. */
const instante = (dias = 0) => new Date(`${sumarDias(HOY, dias)}T15:00:00Z`);

let g: GimnasioCompleto;
let canales: CanalesFake;

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  g = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.membresia.update({
    where: { id: g.membresia.id },
    data: { estado: 'terminada' },
  });
  canales = canalesFake();
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

/** Socio por vencer que autorizó correo. */
async function porVencer() {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: { aceptaCorreo: true, aceptaCorreoEn: new Date(), email: `s.${socio.id}@example.com` },
  });
  return migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate(sumarDias(HOY, -27)),
      vencimiento: fechaADate(sumarDias(HOY, 3)),
    },
  });
}

const ejecutar = (ahora = instante(), pausar?: () => Promise<void>) =>
  ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:cupo'),
    ...(pausar ? { pausar } : {}),
  });

const filas = () =>
  migrador.prisma.recordatorio.findMany({
    where: { gimnasioId: g.gimnasio.id },
    orderBy: { id: 'asc' },
    select: { estado: true, intentos: true },
  });

describe('cupo diario del proveedor agotado', () => {
  it('detiene la tarea sin gastar intentos, y al día siguiente salen', async () => {
    await porVencer();
    await porVencer();
    canales.correo.programarFallo({
      error: 'Resend respondió 429 (daily_quota_exceeded)',
      reintentable: true,
      sinCupo: true,
    });

    const primera = await ejecutar();

    expect(primera.resumen).toMatchObject({ enviados: 0, fallidos: 0 });
    expect(await filas()).toEqual([
      { estado: 'pendiente', intentos: 0 },
      { estado: 'pendiente', intentos: 0 },
    ]);

    const siguiente = await ejecutar(instante(1));
    expect(siguiente.resumen.enviados).toBe(2);
  });
});

describe('avisos antes de encender la tarea', () => {
  it('espacia los envíos para respetar el límite del proveedor', async () => {
    await porVencer();
    await porVencer();
    let pausas = 0;
    await ejecutar(instante(), () => {
      pausas += 1;
      return Promise.resolve();
    });
    expect(pausas).toBe(2);
  });

  it('un aviso de pago de hace más de 3 días ya no se envía', async () => {
    const membresia = await porVencer();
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
    const aviso = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: membresia.id,
        tipo: 'pago_recibido',
        numero: 1,
        fechaObjetivo: fechaADate(HOY),
        cicloVencimiento: membresia.vencimiento,
        claveIdempotencia: clavePagoRecibido(pago.id),
        creadoEn: instante(-4),
      },
    });

    const resultado = await enviarRecordatorio(
      { enlaces: ENLACES_PRUEBA, prisma: app.prisma, canales, whatsapp: null, ahora: instante() },
      { gimnasioId: g.gimnasio.id, id: aviso.id },
    );

    expect(resultado).toBe('omitido');
    expect(canales.correo.enviados).toHaveLength(0);
  });

  it('una ejecución que quedó a medias se cierra como fallida', async () => {
    const colgada = await migrador.prisma.ejecucionJob.create({
      data: { nombre: 'recordatorios', iniciadoEn: instante(-1) },
    });
    await ejecutar();
    const despues = await migrador.prisma.ejecucionJob.findUniqueOrThrow({
      where: { id: colgada.id },
    });
    expect(despues.estado).toBe('fallida');
  });
});
