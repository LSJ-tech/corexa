import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fechaADate, parsearFechaISO, sumarDias, type FechaISO } from '@corexa/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import type { Canales } from '../../../src/modules/mensajeria/fabrica.js';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
import { clavePagoRecibido, generarAvisos } from '../../../src/modules/recordatorios/generar.js';
import { envioFallido } from '../../../src/modules/whatsapp/proveedor.js';
import type { ProveedorWhatsappSimulado } from '../../../src/modules/whatsapp/simulado.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearGimnasioCompleto,
  crearSocio,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';
import { PagosFake } from '../../apoyo/pagos-fake.js';
import { conectarWhatsapp, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * Job de recordatorios contra PostgreSQL real y canales simulados. El job recorre todos
 * los gimnasios activos, así que cada prueba deja activo solo el suyo.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

const HOY = parsearFechaISO('2026-12-10') as FechaISO;
const HORA = 60;

/** Mediodía en Chile (horario de verano, UTC−3) del día HOY + dias, más `minutos`. */
function instante(dias = 0, minutos = 0): Date {
  return new Date(Date.parse(`${sumarDias(HOY, dias)}T15:00:00Z`) + minutos * 60_000);
}

let g: GimnasioCompleto;
let canales: CanalesFake;
let whatsapp: ReturnType<typeof envioWhatsappDePrueba>;
/** El Meta simulado de la prueba: aquí queda lo "enviado" por WhatsApp. */
let meta: ProveedorWhatsappSimulado;

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  g = await crearGimnasioCompleto(migrador.prisma);
  // La membresía de la fábrica no genera avisos: cada prueba crea las suyas.
  await migrador.prisma.membresia.update({
    where: { id: g.membresia.id },
    data: { estado: 'terminada' },
  });
  canales = canalesFake();
  await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
  whatsapp = envioWhatsappDePrueba();
  meta = whatsapp.proveedor;
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

interface Caso {
  /** Días entre HOY y el vencimiento (negativo: ya venció). */
  dias: number;
  whatsapp?: boolean;
  correo?: boolean;
  socioActivo?: boolean;
  estado?: 'activa' | 'congelada' | 'terminada';
}

async function crearCaso(caso: Caso) {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  const email = `socia.${socio.id}@example.com`;
  const whatsapp = caso.whatsapp ?? true;
  const correo = caso.correo ?? false;
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: {
      aceptaWhatsapp: whatsapp,
      aceptaWhatsappEn: whatsapp ? new Date() : null,
      aceptaCorreo: correo,
      aceptaCorreoEn: correo ? new Date() : null,
      email,
      telefono: '+56912345678',
      activo: caso.socioActivo ?? true,
    },
  });
  const vencimiento = sumarDias(HOY, caso.dias);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
      estado: caso.estado ?? 'activa',
    },
  });
  return { socio, email, membresia, vencimiento };
}

function ejecutar(ahora: Date = instante(), usar: Canales = canales) {
  return ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales: usar,
    whatsapp,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:job'),
  });
}

/** Sin bloqueo: así se comprueba que la reserva de cada fila basta para no duplicar. */
function ejecutarSinBloqueo(ahora: Date, usar: Canales) {
  return ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales: usar,
    whatsapp,
    ahora,
    reloj: () => ahora,
    bloquear: () => Promise.resolve(() => Promise.resolve()),
  });
}

function porNumero() {
  return migrador.prisma.recordatorio.findMany({
    where: { gimnasioId: g.gimnasio.id },
    orderBy: { numero: 'asc' },
  });
}

function filas() {
  return migrador.prisma.recordatorio.findMany({
    where: { gimnasioId: g.gimnasio.id },
    orderBy: [{ claveIdempotencia: 'asc' }],
  });
}

async function unicaFila() {
  const todas = await filas();
  expect(todas).toHaveLength(1);
  const [fila] = todas;
  if (!fila) throw new Error('No hay recordatorio.');
  return fila;
}

const enviados = () => meta.enviados.length + canales.correo.enviados.length;

/** El mensaje de Meta de cada aviso, sin botón. */
const mensajes = () => meta.enviados.map((m) => m.mensaje);
/** Meta rechaza la próxima solicitud (no llega y no se reintenta). */
const rechazarProximo = () => {
  meta.fallarProximo({ codigo: 100 });
};
/** Todas las llamadas fallan así, sin respuesta del número. */
const metaSiempre = (tipo: 'rechazado' | 'dudoso') =>
  vi.spyOn(meta, 'enviar').mockResolvedValue(envioFallido(tipo, null));

describe('qué se envía', () => {
  it('preventivo: una sola vez por ciclo, con la plantilla y las variables correctas', async () => {
    const { membresia, vencimiento } = await crearCaso({ dias: 3 });

    await ejecutar();
    await ejecutar(instante(1));
    await ejecutar(instante(3));

    const fila = await unicaFila();
    expect(meta.enviados).toMatchObject([
      {
        destino: '+56912345678',
        mensaje: 'corexa_por_vencer_v1',
        variables: ['Socia', g.gimnasio.nombre, '13-12-2026'],
        referencia: fila.id,
      },
    ]);
    expect(fila.claveIdempotencia).toBe(`${membresia.id}:preventivo:${vencimiento}:1`);
    expect(fila).toMatchObject({
      tipo: 'preventivo',
      canal: 'whatsapp',
      estado: 'enviado',
      intentos: 1,
      numero: 1,
      cicloVencimiento: fechaADate(vencimiento),
      fechaObjetivo: fechaADate(HOY),
      proveedorMensajeId: 'wamid.simulado-1',
      enviadoEn: instante(),
    });
  });

  it('vencido: al día siguiente del vencimiento y una sola vez', async () => {
    await crearCaso({ dias: -1 });

    await ejecutar();
    await ejecutar(instante(1));

    expect(mensajes()).toEqual(['corexa_vencido_v1']);
  });

  it('sin días de gracia deja dos días completos entre el de vencido y el de moroso', async () => {
    await migrador.prisma.gimnasio.update({
      where: { id: g.gimnasio.id },
      data: { diasGracia: 0 },
    });
    await crearCaso({ dias: -1 });
    const totales: number[] = [];
    for (const dia of [0, 1, 2, 3, 9, 10]) {
      await ejecutar(instante(dia));
      totales.push(enviados());
    }

    expect(totales).toEqual([1, 1, 1, 2, 2, 3]);
    expect(mensajes().slice(0, 2)).toEqual(['corexa_vencido_v1', 'corexa_moroso_v1']);
  });

  it('moroso: cada 7 días, máximo 3 por ciclo, y un pago reinicia el ciclo', async () => {
    const { membresia } = await crearCaso({ dias: -6 });
    const totales: number[] = [];
    for (const dia of [0, 6, 7, 13, 14, 21, 40]) {
      await ejecutar(instante(dia));
      totales.push(enviados());
    }
    expect(totales).toEqual([1, 1, 2, 2, 3, 3, 3]);
    expect((await filas()).map((f) => f.numero)).toEqual([1, 2, 3]);

    // El pago extiende el vencimiento: ciclo nuevo, contadores en cero.
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 44)) },
    });
    await ejecutar(instante(50));
    const ultima = await migrador.prisma.recordatorio.findUniqueOrThrow({
      where: { id: meta.enviados.at(-1)?.referencia ?? '' },
    });
    expect(ultima.claveIdempotencia).toBe(`${membresia.id}:moroso:${sumarDias(HOY, 44)}:1`);
  });

  it('no avisa a membresías congeladas o terminadas, socios inactivos ni gimnasios inactivos', async () => {
    await crearCaso({ dias: -1, estado: 'congelada' });
    await crearCaso({ dias: -1, estado: 'terminada' });
    await crearCaso({ dias: -1, socioActivo: false });

    const resultado = await ejecutar();

    expect(resultado.resumen.generados).toBe(0);
    expect(await filas()).toEqual([]);

    await crearCaso({ dias: -1 });
    await migrador.prisma.gimnasio.update({
      where: { id: g.gimnasio.id },
      data: { activo: false },
    });
    await ejecutar();
    expect(enviados()).toBe(0);
  });
});

describe('morosos: cada 7 días y máximo 3 enviados', () => {
  it('tras un fallo vuelve a avisar 7 días después, con el número siguiente', async () => {
    const { membresia, vencimiento } = await crearCaso({ dias: -6 });
    rechazarProximo();

    for (const dia of [0, 6]) await ejecutar(instante(dia));
    expect(enviados()).toBe(0);
    await ejecutar(instante(7));

    expect(meta.enviados).toHaveLength(1);
    const enviada = (await porNumero()).find((f) => f.estado === 'enviado');
    expect(enviada?.claveIdempotencia).toBe(`${membresia.id}:moroso:${vencimiento}:2`);
  });

  it('con el consentimiento dado después, avisa 7 días después del omitido', async () => {
    const { socio } = await crearCaso({ dias: -6, whatsapp: false });
    await ejecutar();
    await migrador.prisma.socio.update({
      where: { id: socio.id },
      data: { aceptaWhatsapp: true, aceptaWhatsappEn: new Date() },
    });

    await ejecutar(instante(1));
    expect(enviados()).toBe(0);
    await ejecutar(instante(7));

    expect(enviados()).toBe(1);
    expect((await porNumero()).map((f) => f.estado)).toEqual(['omitido', 'enviado']);
  });

  it('llega a 3 enviados con éxito aunque haya fallos intercalados, y ahí se detiene', async () => {
    await crearCaso({ dias: -6 });
    for (const dia of [0, 7, 14, 21, 28, 35, 42]) {
      if (dia === 0 || dia === 14) rechazarProximo();
      await ejecutar(instante(dia));
    }

    expect(enviados()).toBe(3);
    expect((await porNumero()).map((f) => f.estado)).toEqual([
      'fallido',
      'enviado',
      'fallido',
      'enviado',
      'enviado',
    ]);
  });

  const dudoso = { error: 'sin respuesta', reintentable: false, incierto: true } as const;

  it('un fallo en que pudo haber llegado cuenta dentro de los 3', async () => {
    await crearCaso({ dias: -6 });
    meta.fallarProximo('sin_respuesta');

    for (const dia of [0, 7, 14, 21, 28]) await ejecutar(instante(dia));

    expect(enviados()).toBe(2);
    expect((await porNumero()).map((f) => [f.estado, f.incierto])).toEqual([
      ['fallido', true],
      ['enviado', false],
      ['enviado', false],
    ]);
  });

  it('un dudoso que después sale en el reintento cuenta una sola vez', async () => {
    await crearCaso({ dias: -6, whatsapp: false, correo: true });
    canales.correo.programarFallo({ ...dudoso, reintentable: true });
    await ejecutar();
    await ejecutar(instante(0, HORA));

    for (const dia of [7, 14, 21]) await ejecutar(instante(dia));

    expect((await porNumero()).map((f) => [f.estado, f.intentos])).toEqual([
      ['enviado', 2],
      ['enviado', 1],
      ['enviado', 1],
    ]);
  });

  it.each([
    ['un reintento rechazado con certeza no borra la duda anterior', false],
    ['el rechazo del correo de respaldo no borra la duda de WhatsApp', true],
  ])('%s', async (_caso, conRespaldo) => {
    await crearCaso({ dias: -6, whatsapp: conRespaldo, correo: true });
    const rechazo = { error: 'rechazado', reintentable: false };
    if (conRespaldo) {
      meta.fallarProximo('sin_respuesta');
      canales.correo.programarFallo(rechazo);
      await ejecutar();
    } else {
      canales.correo.programarFallo({ ...dudoso, reintentable: true });
      canales.correo.programarFallo(rechazo);
      await ejecutar();
      await ejecutar(instante(0, HORA));
    }

    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      error: 'rechazado',
      incierto: true,
    });
  });

  it('un envío abandonado cuenta dentro de los 3 (pudo haber llegado)', async () => {
    await crearCaso({ dias: -6 });
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    // Como si el proceso hubiera muerto esperando al proveedor.
    await migrador.prisma.recordatorio.updateMany({
      where: { gimnasioId: g.gimnasio.id },
      data: { estado: 'enviando', intentos: 1, actualizadoEn: instante() },
    });

    for (const dia of [1, 6, 7, 14, 21, 28]) await ejecutar(instante(dia));

    expect(enviados()).toBe(2);
    expect((await porNumero()).map((f) => [f.estado, f.error, f.incierto])).toEqual([
      ['fallido', 'resultado incierto', true],
      ['enviado', null, false],
      ['enviado', null, false],
    ]);
  });

  it.each(['pendiente', 'enviando'] as const)(
    'no reserva otro mientras haya uno %s, aunque pasen 7 días',
    async (estado) => {
      await crearCaso({ dias: -6 });
      await generarAvisos(app.prisma, g.gimnasio.id, instante());
      await migrador.prisma.recordatorio.updateMany({
        where: { gimnasioId: g.gimnasio.id },
        data: { estado },
      });

      await expect(generarAvisos(app.prisma, g.gimnasio.id, instante(8))).resolves.toBe(0);
    },
  );
});

describe('canal y consentimiento', () => {
  it('sin WhatsApp autorizado usa el correo', async () => {
    const { email } = await crearCaso({ dias: -1, whatsapp: false, correo: true });
    await ejecutar();
    expect(canales.correo.enviados.map((m) => m.destino)).toEqual([email]);
    expect(meta.enviados).toEqual([]);
  });

  const omisiones: [string, Omit<Caso, 'dias'>, Partial<Canales>, string][] = [
    ['sin consentimientos', { whatsapp: false }, {}, 'sin canal autorizado'],
    [
      'correo fuera de la lista de prueba (CORREO_SOLO_A)',
      { whatsapp: false, correo: true },
      { correoPermitido: () => false },
      'fuera de la lista de prueba',
    ],
  ];

  it.each(omisiones)('%s: queda omitido', async (_nombre, caso, cambios, motivo) => {
    await crearCaso({ dias: -1, ...caso });

    await ejecutar(instante(), { ...canales, ...cambios });

    expect(await unicaFila()).toMatchObject({
      estado: 'omitido',
      motivoOmision: motivo,
      canal: null,
      intentos: 0,
      enviadoEn: null,
    });
    expect(enviados()).toBe(0);
  });

  it('solo WhatsApp y está apagado: queda omitido', async () => {
    await crearCaso({ dias: -1 });
    whatsapp = null as unknown as typeof whatsapp;

    await ejecutar();

    expect(await unicaFila()).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'WhatsApp no configurado',
      canal: null,
      intentos: 0,
      enviadoEn: null,
    });
    expect(enviados()).toBe(0);
  });

  it('un omitido sigue omitido para esa clave aunque después se dé el consentimiento', async () => {
    const { socio } = await crearCaso({ dias: -1, whatsapp: false });
    await ejecutar();
    await migrador.prisma.socio.update({
      where: { id: socio.id },
      data: { aceptaWhatsapp: true, aceptaWhatsappEn: new Date() },
    });

    await ejecutar(instante(1));

    expect(await unicaFila()).toMatchObject({ estado: 'omitido' });
    expect(enviados()).toBe(0);
  });

  it('con WhatsApp apagado usa el correo autorizado', async () => {
    await crearCaso({ dias: -1, correo: true });
    whatsapp = null as unknown as typeof whatsapp;
    await ejecutar();
    expect(canales.correo.enviados).toHaveLength(1);
  });

  it('si WhatsApp falla y acepta correo, se envía por correo', async () => {
    await crearCaso({ dias: -1, correo: true });
    meta.fallarProximo({ codigo: 131026 });

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enviados: 1, fallidos: 0 });
    expect(canales.correo.enviados).toHaveLength(1);
    expect(await unicaFila()).toMatchObject({
      estado: 'enviado',
      canal: 'correo',
      intentos: 1,
      error: null,
    });
  });

  it('si WhatsApp falla y no acepta correo, no usa el correo', async () => {
    await crearCaso({ dias: -1, correo: false });
    meta.fallarProximo({ codigo: 131026 });

    await ejecutar();
    await ejecutar(instante(0, 5 * HORA));

    expect(enviados()).toBe(0);
    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      canal: 'whatsapp',
      error: 'No se puede entregar el mensaje a este número (131026)',
      reintentable: false,
      intentos: 1,
    });
  });

  it('no pasa al correo si entre medio se registró un pago', async () => {
    const { membresia } = await crearCaso({ dias: -1, correo: true });
    // WhatsApp falla y, mientras tanto, el socio paga.
    vi.spyOn(meta, 'enviar').mockImplementation(async () => {
      await migrador.prisma.membresia.update({
        where: { id: membresia.id },
        data: { vencimiento: fechaADate(sumarDias(HOY, 29)) },
      });
      return envioFallido('socio', 131026);
    });

    await ejecutar();

    expect(canales.correo.enviados).toEqual([]);
    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      canal: 'whatsapp',
      error: 'No se puede entregar el mensaje a este número (131026)',
    });
  });

  it('al reintentar el correo no vuelve a usar el WhatsApp que ya falló', async () => {
    await crearCaso({ dias: -1, correo: true });
    meta.fallarProximo('sin_respuesta');
    canales.correo.programarFallo({ error: 'correo caído', reintentable: true });
    await ejecutar();
    const porWhatsapp = vi.spyOn(meta, 'enviar');

    await ejecutar(instante(0, HORA));

    expect(porWhatsapp).not.toHaveBeenCalled();
    expect(canales.correo.enviados).toHaveLength(1);
  });

  it('un canal que lanza un error queda fallido, sin reintento ni datos del destinatario', async () => {
    await crearCaso({ dias: -1 });
    vi.spyOn(meta, 'enviar').mockRejectedValue(new Error('falló para +56912345678'));

    await ejecutar();

    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      error: 'WhatsApp no dio una respuesta clara',
      reintentable: false,
      incierto: true,
    });
  });

  it('el correo que lanza un error también queda en duda y sin datos', async () => {
    await crearCaso({ dias: -1, whatsapp: false, correo: true });
    vi.spyOn(canales.correo, 'enviar').mockRejectedValue(new Error('falló para alguien'));

    await ejecutar();

    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      error: 'Error inesperado al enviar',
      reintentable: false,
      incierto: true,
    });
  });
});

describe('reintentos', () => {
  const caido = { error: 'proveedor caído', reintentable: true };
  /** Los reintentos son del correo: WhatsApp no tiene clave de idempotencia y no repite. */
  const porCorreo = (dias: number) => crearCaso({ dias, whatsapp: false, correo: true });

  it('espera 1 h y luego 4 h, con máximo 3 intentos', async () => {
    await porCorreo(-1);
    canales.correo.programarFallo(caido, 10);
    const enviar = vi.spyOn(canales.correo, 'enviar');
    const llamadas: number[] = [];
    for (const minutos of [0, 30, HORA, 3 * HORA, 5 * HORA, 9 * HORA]) {
      await ejecutar(instante(0, minutos));
      llamadas.push(enviar.mock.calls.length);
    }

    expect(llamadas).toEqual([1, 1, 2, 2, 3, 3]);
    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      intentos: 3,
      reintentable: false,
    });
    // El reintento usa la misma clave: no es un aviso nuevo.
    expect(new Set(enviar.mock.calls.map(([m]) => m.claveIdempotencia)).size).toBe(1);
  });

  it('un reintento exitoso queda enviado y no cuenta como aviso nuevo', async () => {
    await porCorreo(-6);
    canales.correo.programarFallo(caido);
    await ejecutar();
    await ejecutar(instante(0, HORA));

    expect(await unicaFila()).toMatchObject({ estado: 'enviado', intentos: 2, numero: 1 });
  });

  it('no reintenta pasadas 24 horas (Resend ya olvidó la clave)', async () => {
    await porCorreo(-1);
    canales.correo.programarFallo(caido);
    await ejecutar();

    await ejecutar(instante(1));

    expect(enviados()).toBe(0);
    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      intentos: 1,
      reintentable: false,
    });
  });

  it('no reintenta si el ciclo ya no está vigente', async () => {
    const { membresia } = await porCorreo(-1);
    canales.correo.programarFallo(caido);
    await ejecutar();
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 29)) },
    });

    await ejecutar(instante(0, HORA));

    expect(enviados()).toBe(0);
    expect(await unicaFila()).toMatchObject({
      estado: 'fallido',
      intentos: 1,
      reintentable: false,
      error: 'proveedor caído',
    });
  });

  it('un moroso que falla siempre se vuelve a intentar cada 7 días, no cada día', async () => {
    await crearCaso({ dias: -6 });
    const enviar = metaSiempre('rechazado');
    const llamadas: number[] = [];
    for (const dia of [0, 1, 6, 7, 13, 14, 21]) {
      await ejecutar(instante(dia));
      llamadas.push(enviar.mock.calls.length);
    }

    expect(llamadas).toEqual([1, 1, 1, 2, 2, 3, 4]);
    // Los fallidos no consumen el máximo de 3: solo los enviados con éxito.
    expect((await porNumero()).map((f) => [f.numero, f.estado])).toEqual([
      [1, 'fallido'],
      [2, 'fallido'],
      [3, 'fallido'],
      [4, 'fallido'],
    ]);
  });
});

describe('sin duplicados', () => {
  it('con el bloqueo tomado, registra la ejecución y no envía', async () => {
    await crearCaso({ dias: -1 });
    const liberar = await app.intentarBloqueo('prueba:job');
    expect(liberar).not.toBeNull();
    try {
      const resultado = await ejecutar();
      expect(resultado.estado).toBe('bloqueada');
      expect(enviados()).toBe(0);
      expect(await filas()).toEqual([]);
    } finally {
      await liberar?.();
    }
    // Liberado, la siguiente ejecución sí corre.
    await expect(ejecutar()).resolves.toMatchObject({ estado: 'completada' });
    expect(enviados()).toBe(1);
  });

  it('dos ejecuciones a la vez no envían dos veces', async () => {
    for (let i = 0; i < 5; i += 1) await crearCaso({ dias: -1 });

    const resultados = await Promise.all([ejecutar(), ejecutar()]);

    expect(resultados.map((r) => r.estado)).toContain('completada');
    expect(enviados()).toBe(5);
  });

  it('aun sin bloqueo, cada fila la envía una sola de las dos ejecuciones', async () => {
    for (let i = 0; i < 8; i += 1) await crearCaso({ dias: -1 });

    await Promise.all([
      ejecutarSinBloqueo(instante(), canales),
      ejecutarSinBloqueo(instante(), canales),
    ]);

    const claves = meta.enviados.map((m) => m.referencia);
    expect(claves).toHaveLength(8);
    expect(new Set(claves).size).toBe(8);
  });

  it('dos envíos simultáneos de la misma fila: solo uno llama al proveedor', async () => {
    await crearCaso({ dias: -1 });
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    const { id } = await unicaFila();
    const deps = {
      enlaces: ENLACES_PRUEBA,
      prisma: app.prisma,
      canales,
      whatsapp,
      ahora: instante(),
    };
    const fila = { gimnasioId: g.gimnasio.id, id };

    const resultados = await Promise.all([
      enviarRecordatorio(deps, fila),
      enviarRecordatorio(deps, fila),
      enviarRecordatorio(deps, fila),
    ]);

    expect(resultados.sort()).toEqual(['enviado', 'sin_cambios', 'sin_cambios']);
    expect(enviados()).toBe(1);
  });

  it('si muere a mitad, no repite los enviados ni el que quedó en duda', async () => {
    for (let i = 0; i < 3; i += 1) await crearCaso({ dias: -1 });
    const llamadas: string[] = [];
    const entregados: string[] = [];
    // El segundo envío nunca vuelve: el proceso "muere" esperando la respuesta.
    const enviar = meta.enviar.bind(meta);
    vi.spyOn(meta, 'enviar').mockImplementation((token, numero, datos) => {
      llamadas.push(datos.referencia);
      if (llamadas.length === 2) return new Promise(() => undefined);
      entregados.push(datos.referencia);
      return enviar(token, numero, datos);
    });
    void ejecutarSinBloqueo(instante(), canales);
    await vi.waitFor(
      () => {
        expect(llamadas).toHaveLength(2);
      },
      { timeout: 10_000 },
    );

    // Antes de 30 minutos la fila en duda sigue "enviando"; la pendiente se envía.
    const segunda = await ejecutar(instante(0, 10));
    expect(segunda.resumen).toMatchObject({ enviados: 1, inciertos: 0 });
    expect((await filas()).filter((f) => f.estado === 'enviando')).toHaveLength(1);

    const tercera = await ejecutar(instante(0, 31));
    expect(tercera.resumen).toMatchObject({ enviados: 0, inciertos: 1 });
    await ejecutar(instante(0, 6 * HORA));

    expect(llamadas).toHaveLength(3);
    expect(new Set(llamadas).size).toBe(3);
    expect(entregados).toHaveLength(2);
    expect((await filas()).filter((f) => f.estado === 'fallido')).toMatchObject([
      { error: 'resultado incierto', reintentable: false, intentos: 1 },
    ]);
  });

  it('revalida antes de enviar: un pago entre la selección y el envío no avisa deuda', async () => {
    const { membresia } = await crearCaso({ dias: -1 });
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 30)) },
    });
    const { id } = await unicaFila();

    await expect(
      enviarRecordatorio(
        { enlaces: ENLACES_PRUEBA, prisma: app.prisma, canales, whatsapp, ahora: instante() },
        { gimnasioId: g.gimnasio.id, id },
      ),
    ).resolves.toBe('omitido');

    expect(enviados()).toBe(0);
    expect(await unicaFila()).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'ya no corresponde',
      intentos: 0,
    });
  });

  it.each([
    ['el ciclo cambió, aunque el socio siga vencido', -1, -2, 0],
    ['el aviso ya no es el que toca (preventivo de un plan ya vencido)', 0, 0, 1],
  ])('no envía si %s', async (_caso, dias, nuevoVencimiento, diasDespues) => {
    const { membresia } = await crearCaso({ dias });
    await generarAvisos(app.prisma, g.gimnasio.id, instante());
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, nuevoVencimiento)) },
    });
    const { id } = await unicaFila();

    await expect(
      enviarRecordatorio(
        {
          enlaces: ENLACES_PRUEBA,
          prisma: app.prisma,
          canales,
          whatsapp,
          ahora: instante(diasDespues),
        },
        { gimnasioId: g.gimnasio.id, id },
      ),
    ).resolves.toBe('omitido');
    expect(enviados()).toBe(0);
  });
});

describe('ventana y registro de ejecuciones', () => {
  function ultimaEjecucion() {
    return migrador.prisma.ejecucionJob.findFirstOrThrow({ orderBy: { id: 'desc' } });
  }

  it.each([
    ['verano, 08:59', '2026-12-10T11:59:00Z'],
    ['verano, 21:00', '2026-12-11T00:00:00Z'],
    ['invierno, 08:59', '2026-07-10T12:59:00Z'],
  ])('fuera de la ventana (%s) no envía y registra la ejecución', async (_caso, iso) => {
    await crearCaso({ dias: -1 });

    const resultado = await ejecutar(new Date(iso));

    expect(resultado.estado).toBe('fuera_de_ventana');
    expect(enviados()).toBe(0);
    expect(await filas()).toEqual([]);
    const ejecucion = await ultimaEjecucion();
    expect(ejecucion).toMatchObject({ nombre: 'recordatorios', estado: 'fuera_de_ventana' });
    expect(ejecucion.terminadoEn).not.toBeNull();
  });

  it('corta al salir de la ventana a mitad de la ejecución y deja el resto pendiente', async () => {
    for (let i = 0; i < 3; i += 1) await crearCaso({ dias: -1 });
    // 20:59 en Chile; cada envío "tarda" dos minutos.
    let momento = new Date('2026-12-10T23:59:00Z');
    const enviar = meta.enviar.bind(meta);
    vi.spyOn(meta, 'enviar').mockImplementation((...datos) => {
      momento = new Date(momento.getTime() + 2 * 60_000);
      return enviar(...datos);
    });

    const resultado = await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales,
      whatsapp,
      ahora: momento,
      reloj: () => momento,
      bloquear: () => app.intentarBloqueo('prueba:job'),
    });

    expect(resultado).toMatchObject({ estado: 'completada', resumen: { enviados: 1 } });
    const estados = (await filas()).map((f) => f.estado).sort();
    expect(estados).toEqual(['enviado', 'pendiente', 'pendiente']);
    // La hora guardada es la del envío, no la del comienzo de la ejecución.
    const enviada = (await filas()).find((f) => f.estado === 'enviado');
    expect(enviada?.enviadoEn).toEqual(new Date('2026-12-11T00:01:00Z'));
    expect(enviada?.actualizadoEn).toEqual(new Date('2026-12-11T00:01:00Z'));

    await ejecutar(instante(1));
    expect(enviados()).toBe(3);
  });

  it('sin reloj inyectado, usa la hora de inicio más lo que ha pasado', async () => {
    await crearCaso({ dias: -1 });
    const enviar = meta.enviar.bind(meta);
    vi.spyOn(meta, 'enviar').mockImplementation(async (...datos) => {
      await new Promise((resolver) => setTimeout(resolver, 120));
      return enviar(...datos);
    });

    await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales,
      whatsapp,
      ahora: instante(),
      bloquear: () => app.intentarBloqueo('prueba:job'),
    });

    const { enviadoEn } = await unicaFila();
    expect(enviadoEn?.getTime()).toBeGreaterThanOrEqual(instante().getTime() + 100);
  });

  it('deja un resumen en ejecuciones_job y registros sin datos personales', async () => {
    const { socio, email } = await crearCaso({ dias: -1, correo: true });
    const lineas: string[] = [];

    await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales,
      whatsapp,
      ahora: instante(),
      bloquear: () => app.intentarBloqueo('prueba:job'),
      registrar: (evento) => lineas.push(JSON.stringify(evento)),
    });

    expect(await ultimaEjecucion()).toMatchObject({
      estado: 'completada',
      resumen: { gimnasios: 1, generados: 1, enviados: 1, fallidos: 0, omitidos: 0, errores: 0 },
    });
    const registros = lineas.join('\n');
    expect(registros).toContain('enviado');
    for (const dato of [socio.nombre, socio.apellido, socio.rut, email, '+56912345678']) {
      expect(registros).not.toContain(dato);
    }
  });

  it('el script en modo fake corre y no envía nada real', () => {
    const salida = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'src/jobs/recordatorios.ts'],
      {
        cwd: fileURLToPath(new URL('../../..', import.meta.url)),
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DATABASE_URL: process.env.TEST_DATABASE_URL,
          JWT_ACCESS_SECRET: 'secreto-de-prueba-con-al-menos-32-caracteres',
          CORREO_MODO: 'fake',
          WHATSAPP_MODO: 'fake',
        },
      },
    ).toString();
    expect(salida).toContain('"evento":"job_terminado"');
    expect(salida).toContain('"correo":"fake"');
  });
});

describe('pago_recibido', () => {
  async function crearAvisoDePago(anulado = false) {
    const { membresia, vencimiento } = await crearCaso({ dias: 30 });
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(HOY),
        registradoPorId: g.admin.id,
        vencimientoAnterior: fechaADate(HOY),
        vencimientoNuevo: fechaADate(vencimiento),
        ...(anulado
          ? { anulado, anuladoEn: new Date(), anuladoPorId: g.admin.id, motivoAnulacion: 'Error' }
          : {}),
      },
    });
    // Así lo insertará el registro de pagos: pendiente y con el contexto del usuario.
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      tx.recordatorio.create({
        data: {
          gimnasioId: g.gimnasio.id,
          membresiaId: membresia.id,
          tipo: 'pago_recibido',
          fechaObjetivo: fechaADate(HOY),
          cicloVencimiento: fechaADate(vencimiento),
          numero: 1,
          claveIdempotencia: clavePagoRecibido(pago.id),
          creadoEn: instante(),
          actualizadoEn: instante(),
        },
      }),
    );
    return { pago };
  }

  it('el job envía los pendientes una sola vez', async () => {
    const { pago } = await crearAvisoDePago();

    await ejecutar();
    await ejecutar(instante(0, 5 * HORA));

    expect(meta.enviados).toMatchObject([
      {
        destino: '+56912345678',
        mensaje: 'corexa_pago_recibido_v1',
        variables: ['Socia', '$25.000', '09-01-2027'],
      },
    ]);
    expect(await unicaFila()).toMatchObject({ claveIdempotencia: `pago:${pago.id}` });
  });

  it('reintenta el que falló de forma reintentable', async () => {
    await crearAvisoDePago();
    // Con el límite de Meta queda pendiente sin gastar el intento y sale en la pasada siguiente.
    meta.fallarProximo({ estado: 429 });
    await ejecutar();
    expect(await unicaFila()).toMatchObject({ estado: 'pendiente', intentos: 0 });
    await ejecutar(instante(0, HORA));
    expect(await unicaFila()).toMatchObject({ estado: 'enviado', intentos: 1 });
  });

  it('de un pago anulado no avisa', async () => {
    await crearAvisoDePago(true);
    await ejecutar();
    expect(enviados()).toBe(0);
    expect(await unicaFila()).toMatchObject({ estado: 'omitido', motivoOmision: 'pago anulado' });
  });
});

describe('enlace de pago en los avisos', () => {
  const APP_URL = 'https://panel.example.com';
  const proveedor = new PagosFake();
  type Pagos = NonNullable<OpcionesJob['pagos']>;
  const pagos: Pagos = {
    proveedor,
    config: { APP_URL, API_URL: APP_URL, MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA },
  };

  async function conFuncion(funciones: string[] = ['cobro_en_linea', 'whatsapp_automatico']) {
    const plan = await migrador.prisma.planComercial.create({
      data: { nombre: `Plan ${randomUUID().slice(0, 8)}`, precioMensual: 30_000, funciones },
    });
    await migrador.prisma.suscripcion.upsert({
      where: { gimnasioId: g.gimnasio.id },
      create: { gimnasioId: g.gimnasio.id, planId: plan.id, precioMensual: 30_000 },
      update: { planId: plan.id },
    });
  }

  /** Un gimnasio que sí puede cobrar: plan Pro y cuenta conectada y encendida. */
  async function conCobroEncendido() {
    await conFuncion();
    return crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
  }

  function ejecutarConPagos(
    opciones: { pagos?: Pagos | null; registrar?: (linea: string) => void } = {},
    ahora: Date = instante(),
  ) {
    return ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: ENLACES_PRUEBA,
      canales,
      whatsapp,
      ahora,
      reloj: () => ahora,
      bloquear: () => app.intentarBloqueo('prueba:job'),
      pagos: opciones.pagos === undefined ? pagos : opciones.pagos,
      registrar: (evento) => opciones.registrar?.(JSON.stringify(evento)),
    });
  }

  const porCorreo = () => crearCaso({ dias: -1, whatsapp: false, correo: true });

  const enlacesDe = (socioId: string) =>
    migrador.prisma.enlacePago.findMany({ where: { socioId } });

  async function urlDe(socioId: string): Promise<string> {
    const [enlace] = await enlacesDe(socioId);
    return `${APP_URL}/pagar/${enlace?.codigo ?? 'sin-enlace'}`;
  }

  it('el job agrega urlPago solo si el gimnasio tiene la función, el cobro encendido y la cuenta conectada', async () => {
    async function avisoSinEnlace(usar: Pagos | null = pagos) {
      const { socio, email } = await porCorreo();
      const antes = canales.correo.enviados.length;
      await ejecutarConPagos({ pagos: usar });
      expect(canales.correo.enviados).toHaveLength(antes + 1);
      const mensaje = canales.correo.enviados.at(-1);
      expect(mensaje?.destino).toBe(email);
      expect(mensaje).not.toHaveProperty('urlPago');
      expect(await enlacesDe(socio.id)).toEqual([]);
    }

    // Plan Básico, aunque tenga la cuenta encendida.
    await conFuncion([]);
    const cuenta = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
    await avisoSinEnlace();

    // Plan Pro sin cuenta conectada, y con la cuenta conectada pero apagada.
    await conFuncion();
    await migrador.prisma.cuentaCobro.delete({ where: { id: cuenta.id } });
    await avisoSinEnlace();
    const apagada = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, {
      conectada: true,
      encendido: false,
    });
    await avisoSinEnlace();

    // Todo en orden, pero la instalación no puede cobrar (PAGOS_MODO=apagado o sin clave).
    await migrador.prisma.cuentaCobro.update({
      where: { id: apagada.id },
      data: { encendido: true },
    });
    await avisoSinEnlace(null);
    await avisoSinEnlace({
      proveedor,
      config: { APP_URL, API_URL: APP_URL, MP_CLAVE_CIFRADO: undefined },
    });

    // Con todo: el correo lleva el enlace del socio, creado por el sistema.
    const { socio, email } = await porCorreo();
    await ejecutarConPagos();
    const mensaje = canales.correo.enviados.at(-1);
    expect(mensaje?.destino).toBe(email);
    expect(mensaje?.urlPago).toBe(await urlDe(socio.id));
    expect(await enlacesDe(socio.id)).toEqual([expect.objectContaining({ creadoPorId: null })]);
  });

  it('WhatsApp recibe solo el código y el correo de respaldo la URL, del mismo enlace', async () => {
    await conCobroEncendido();
    const { socio } = await crearCaso({ dias: -1, correo: true });
    meta.fallarProximo({ codigo: 131026 });
    const porWhatsapp = vi.spyOn(meta, 'enviar');

    await ejecutarConPagos();

    const url = await urlDe(socio.id);
    expect(porWhatsapp).toHaveBeenCalledTimes(1);
    expect(porWhatsapp.mock.calls[0]?.[2]).toMatchObject({
      mensaje: 'corexa_vencido_pago_v1',
      codigoPago: url.slice(url.lastIndexOf('/') + 1),
    });
    expect(porWhatsapp.mock.calls[0]?.[2]).not.toHaveProperty('urlPago');
    expect(canales.correo.enviados.map((m) => m.urlPago)).toEqual([url]);

    // Sin correo y sin la versión con botón aprobada no se crea un enlace que nadie va a ver.
    await migrador.prisma.mensajeWhatsapp.updateMany({
      where: { gimnasioId: g.gimnasio.id, nombre: 'corexa_por_vencer_pago_v1' },
      data: { estado: 'pendiente' },
    });
    const soloWhatsapp = await crearCaso({ dias: 3, correo: false });
    await ejecutarConPagos();
    expect(porWhatsapp).toHaveBeenCalledTimes(2);
    expect(porWhatsapp.mock.calls[1]?.[2]).not.toHaveProperty('codigoPago');
    expect(await enlacesDe(soloWhatsapp.socio.id)).toEqual([]);
  });

  it('si crear el enlace falla, el aviso sale igual, sin botón', async () => {
    await conCobroEncendido();
    const { socio } = await porCorreo();
    const lineas: string[] = [];
    await migrador.prisma.$executeRawUnsafe(`
      CREATE FUNCTION falla_de_prueba() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'falla de prueba'; END $$`);
    try {
      await migrador.prisma.$executeRawUnsafe(`
        CREATE TRIGGER falla_de_prueba BEFORE INSERT ON enlaces_pago
        FOR EACH ROW EXECUTE FUNCTION falla_de_prueba()`);
      const resultado = await ejecutarConPagos({ registrar: (linea) => lineas.push(linea) });

      expect(resultado).toMatchObject({
        estado: 'completada',
        resumen: { enviados: 1, fallidos: 0, errores: 0 },
      });
    } finally {
      await migrador.prisma.$executeRawUnsafe('DROP FUNCTION falla_de_prueba() CASCADE');
    }
    expect(canales.correo.enviados).toHaveLength(1);
    expect(canales.correo.enviados[0]).not.toHaveProperty('urlPago');
    expect(await unicaFila()).toMatchObject({ estado: 'enviado', intentos: 1, error: null });
    expect(await enlacesDe(socio.id)).toEqual([]);
    expect(lineas.join('\n')).toContain('error_enlace_pago');
  });

  it('con el turno del socio tomado no espera: el aviso sale sin botón', async () => {
    await conCobroEncendido();
    const { socio } = await porCorreo();

    await migrador.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${socio.id}, 0))`;
        await ejecutarConPagos();
      },
      { timeout: 15_000 },
    );

    expect(canales.correo.enviados).toHaveLength(1);
    expect(canales.correo.enviados[0]).not.toHaveProperty('urlPago');
    expect(await unicaFila()).toMatchObject({ estado: 'enviado', intentos: 1 });
  });

  it('el reintento lleva el mismo enlace, y el enlace no queda en registros, errores ni auditoría', async () => {
    await conCobroEncendido();
    const { socio } = await porCorreo();
    const lineas: string[] = [];
    const registrar = (linea: string) => lineas.push(linea);
    canales.correo.programarFallo({ error: 'Resend respondió 500', reintentable: true });
    const enviar = vi.spyOn(canales.correo, 'enviar');

    await ejecutarConPagos({ registrar });
    await ejecutarConPagos({ registrar }, instante(0, HORA));

    const url = await urlDe(socio.id);
    expect(enviar.mock.calls.map(([mensaje]) => mensaje.urlPago)).toEqual([url, url]);
    expect(await enlacesDe(socio.id)).toHaveLength(1);
    const codigo = url.slice(url.lastIndexOf('/') + 1);
    const guardado = [
      lineas.join('\n'),
      JSON.stringify(await filas()),
      JSON.stringify(
        await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.gimnasio.id } }),
      ),
      JSON.stringify(await migrador.prisma.ejecucionJob.findMany()),
    ].join('\n');
    expect(guardado).not.toContain(codigo);
  });
});

describe('enlace para dejar de recibir correos', () => {
  it('lo llevan los tres avisos del plan, cada uno con el código de su socio', async () => {
    const casos = await Promise.all(
      [3, -1, -10].map((dias) => crearCaso({ dias, whatsapp: false, correo: true })),
    );

    await ejecutar();

    const { correo } = canales;
    expect(correo.enviados.map((m) => m.plantilla).sort()).toEqual([
      'aviso_vencimiento',
      'plan_vencido',
      'recordatorio_moroso',
    ]);
    for (const { socio, email } of casos) {
      const enviado = correo.enviados.find((m) => m.destino === email);
      expect(enviado?.baja).toEqual({
        gimnasio: g.gimnasio.nombre,
        pagina: `${ENLACES_PRUEBA.APP_URL}/avisos-correo/${socio.codigoAvisos}`,
        unClic: `${ENLACES_PRUEBA.API_URL}/v1/avisos-correo/${socio.codigoAvisos}/baja`,
      });
    }
  });
});
