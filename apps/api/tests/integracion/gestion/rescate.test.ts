import {
  ACCIONES_AUDITORIA,
  PERMISO_RESCATE_DESDE,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ListaRescate,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { exigirListaRescate, listaDeRescate } from '../../../src/modules/rescate/consultas.js';
import { deshacerContacto, marcarContactado } from '../../../src/modules/rescate/contactos.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await bdApp.cerrar();
  await migrador.cerrar();
});

/** Mediodía de un día fijo: las pruebas de bordes no dependen de la hora a la que corren. */
const AHORA = new Date('2026-06-10T16:00:00Z');
const HOY = hoyEnChile(AHORA);
const dia = (dias: number): FechaISO => sumarDias(HOY, dias);
/** Un instante a mediodía (de Chile, aprox.) de la fecha indicada. */
const mediodia = (fecha: FechaISO) => new Date(`${fecha}T16:00:00Z`);

async function gimnasio(encendida = true) {
  const creado = await crearGimnasio(migrador.prisma);
  await migrador.prisma.gimnasio.update({
    where: { id: creado.id },
    data: { listaRescate: encendida },
  });
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: creado.id, rol: 'admin' });
  return {
    id: creado.id,
    adminId: admin.id,
    plan: await crearPlan(migrador.prisma, creado.id),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

interface OpcionesSocio {
  inicio?: FechaISO;
  vencimiento?: FechaISO;
  reactivadaEl?: FechaISO;
  estado?: 'activa' | 'congelada' | 'terminada';
  sinPlan?: boolean;
  activo?: boolean;
  nombre?: string;
  telefono?: string | null;
  aceptaWhatsapp?: boolean;
  /** Cuándo aceptó; si no se dice, con el texto vigente. */
  aceptaWhatsappEn?: Date;
  /** Fechas de sus ingresos válidos. */
  ingresos?: FechaISO[];
}

/** Socio activo con un plan antiguo y al día, salvo que se diga otra cosa. */
async function socio(g: Gimnasio, apellido: string, o: OpcionesSocio = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      apellido,
      nombre: o.nombre ?? 'Socia',
      activo: o.activo ?? true,
      ...(o.telefono === undefined ? {} : { telefono: o.telefono }),
      ...(o.aceptaWhatsapp === true
        ? {
            aceptaWhatsapp: true,
            aceptaWhatsappEn: o.aceptaWhatsappEn ?? new Date(PERMISO_RESCATE_DESDE),
          }
        : {}),
    },
  });
  if (o.sinPlan !== true) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: creado.id,
      planId: g.plan.id,
      creadoPorId: g.adminId,
      estado: o.estado ?? 'activa',
    });
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: {
        inicio: fechaADate(o.inicio ?? dia(-200)),
        vencimiento: fechaADate(o.vencimiento ?? dia(30)),
        ...(o.reactivadaEl === undefined ? {} : { reactivadaEl: fechaADate(o.reactivadaEl) }),
      },
    });
  }
  for (const fecha of o.ingresos ?? []) await ingreso(g, creado.id, fecha);
  return creado;
}

function ingreso(g: Gimnasio, socioId: string, fecha: FechaISO, instante = mediodia(fecha)) {
  return migrador.prisma.asistencia.create({
    data: {
      gimnasioId: g.id,
      socioId,
      registradoEn: instante,
      fecha: fechaADate(fecha),
      origen: 'recepcion',
      registradoPorId: g.adminId,
      estadoCobranza: 'al_dia',
    },
  });
}

const anular = (asistenciaId: string, g: Gimnasio) =>
  migrador.prisma.asistencia.update({
    where: { id: asistenciaId },
    data: { anuladaEn: AHORA, anuladaPorId: g.adminId, motivoAnulacion: 'Error de prueba' },
  });

/** Alguien que vino hoy, para que la lista sea confiable. */
const alguienVino = (g: Gimnasio, hoy: FechaISO = HOY) => socio(g, 'Al Dia', { ingresos: [hoy] });

const contacto = (g: Gimnasio, socioId: string, creadoEn: Date, anuladoEn?: Date) =>
  migrador.prisma.contactoRescate.create({
    data: {
      gimnasioId: g.id,
      socioId,
      usuarioId: g.adminId,
      creadoEn,
      anuladoEn: anuladoEn ?? null,
    },
  });

const lista = (g: Gimnasio, ahora = AHORA): Promise<ListaRescate> =>
  enContexto(bdApp.prisma, contextoDe(g.adminId, g.id), async (tx) =>
    listaDeRescate(tx, await exigirListaRescate(tx, g.id), ahora),
  );

const porContactar = async (g: Gimnasio, ahora = AHORA) =>
  (await lista(g, ahora)).porContactar.map((s) => [s.apellido, s.dias, s.grupo]);

describe('quién está por contactar', () => {
  it('desde los 7 días sin venir, agrupados y los más recientes primero', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    for (const dias of [30, 6, 15, 7, 29, 14]) {
      await socio(g, `Hace ${String(dias).padStart(2, '0')}`, { ingresos: [dia(-dias)] });
    }

    expect(await porContactar(g)).toEqual([
      ['Hace 07', 7, '7_14'],
      ['Hace 14', 14, '7_14'],
      ['Hace 15', 15, '15_29'],
      ['Hace 29', 29, '15_29'],
      ['Hace 30', 30, '30_mas'],
    ]);
  });

  it('con los mismos días, por apellido y nombre, sin distinguir mayúsculas', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    await socio(g, 'Zamora', { ingresos: [dia(-8)] });
    await socio(g, 'araya', { nombre: 'Berta', ingresos: [dia(-8)] });
    await socio(g, 'Araya', { nombre: 'Ana', ingresos: [dia(-8)] });

    const r = await lista(g);
    expect(r.porContactar.map((s) => `${s.apellido} ${s.nombre}`)).toEqual([
      'Araya Ana',
      'araya Berta',
      'Zamora Socia',
    ]);
  });

  it('entrega el plan y cuenta desde el último ingreso válido, no desde uno anulado', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const s = await socio(g, 'Con Anulado', { ingresos: [dia(-20)] });
    await anular((await ingreso(g, s.id, dia(-2))).id, g);

    const r = await lista(g);
    expect(r.porContactar).toEqual([
      {
        socioId: s.id,
        nombre: 'Socia',
        apellido: 'Con Anulado',
        plan: g.plan.nombre,
        dias: 20,
        grupo: '15_29',
        telefono: null,
        permisoAntiguo: false,
      },
    ]);
  });

  it('quedan fuera el congelado, el moroso, el inactivo y quien no tiene plan vigente', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const ausente = { ingresos: [dia(-10)] };
    await socio(g, 'Congelado', { ...ausente, estado: 'congelada' });
    await socio(g, 'Moroso', { ...ausente, vencimiento: dia(-6) });
    await socio(g, 'Inactivo', { ...ausente, activo: false });
    await socio(g, 'Sin Plan', { ...ausente, sinPlan: true });
    await socio(g, 'Terminada', { ...ausente, estado: 'terminada' });
    // Los días de gracia son 5: el último en que todavía no es moroso.
    await socio(g, 'Vencido En Gracia', { ...ausente, vencimiento: dia(-5) });
    await socio(g, 'Por Vencer', { ...ausente, vencimiento: dia(0) });

    const r = await lista(g);
    expect(r.porContactar.map((s) => s.apellido)).toEqual(['Por Vencer', 'Vencido En Gracia']);
    expect(r.sinMarcar).toBe(0);
  });

  it('un plan recién asignado o reactivado da 7 días antes de aparecer', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const antiguo = { ingresos: [dia(-40)] };
    await socio(g, 'Plan De 6', { ...antiguo, inicio: dia(-6) });
    await socio(g, 'Plan De 7', { ...antiguo, inicio: dia(-7) });
    await socio(g, 'Reactivado De 6', { ...antiguo, reactivadaEl: dia(-6) });
    await socio(g, 'Reactivado De 7', { ...antiguo, reactivadaEl: dia(-7) });
    await socio(g, 'Plan Futuro', { ...antiguo, inicio: dia(3) });

    expect(await porContactar(g)).toEqual([
      ['Plan De 7', 7, '7_14'],
      ['Reactivado De 7', 7, '7_14'],
    ]);
  });
});

describe('quién nunca ha marcado', () => {
  it('solo suma en sinMarcar, aunque su plan sea de hoy', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    await socio(g, 'Nunca');
    await socio(g, 'Nuevo', { inicio: HOY });
    const soloAnulado = await socio(g, 'Solo Anulado');
    await anular((await ingreso(g, soloAnulado.id, dia(-10))).id, g);
    await socio(g, 'Nunca Moroso', { vencimiento: dia(-30) });
    await socio(g, 'Nunca Inactivo', { activo: false });
    await socio(g, 'Nunca Congelado', { estado: 'congelada' });
    await socio(g, 'Nunca Sin Plan', { sinPlan: true });

    const r = await lista(g);
    expect(r.sinMarcar).toBe(3);
    expect(r.porContactar).toEqual([]);
  });
});

describe('gimnasio sin ingresos recientes', () => {
  it('con un ingreso hace 6 días la lista es confiable', async () => {
    const g = await gimnasio();
    await socio(g, 'Vino Hace 6', { ingresos: [dia(-6)] });
    await socio(g, 'Ausente', { ingresos: [dia(-10)] });

    const r = await lista(g);
    expect(r.confiable).toBe(true);
    expect(r.porContactar.map((s) => s.apellido)).toEqual(['Ausente']);
  });

  it('a los 7 días no se muestra a nadie, pero sí lo demás', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente', { ingresos: [dia(-7)] });
    await socio(g, 'Nunca');
    await contacto(g, s.id, mediodia(dia(-20)));
    // Un ingreso anulado no la vuelve confiable.
    await anular((await ingreso(g, s.id, dia(-1))).id, g);

    const r = await lista(g);
    expect(r.confiable).toBe(false);
    expect(r.porContactar).toEqual([]);
    expect(r.sinMarcar).toBe(1);
    expect(r.contactados.map((c) => c.apellido)).toEqual(['Ausente']);
  });
});

describe('contactos', () => {
  it('un contacto oculta 13 días y a los 14 el socio reaparece', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const trece = await socio(g, 'Trece', { ingresos: [dia(-40)] });
    const catorce = await socio(g, 'Catorce', { ingresos: [dia(-40)] });
    await contacto(g, trece.id, mediodia(dia(-13)));
    await contacto(g, catorce.id, mediodia(dia(-14)));

    const r = await lista(g);
    expect(r.porContactar.map((s) => s.apellido)).toEqual(['Catorce']);
    // Quien reaparece sigue en el historial de contactados.
    expect(r.contactados.map((c) => c.apellido)).toEqual(['Trece', 'Catorce']);
  });

  it('muestra quién contactó, y solo deshace lo de hoy', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const hoy = await socio(g, 'Hoy', { ingresos: [dia(-10)] });
    const ayer = await socio(g, 'Ayer', { ingresos: [dia(-10)] });
    const deHoy = await contacto(g, hoy.id, mediodia(HOY));
    const deAyer = await contacto(g, ayer.id, mediodia(dia(-1)));

    const r = await lista(g);
    expect(r.porContactar).toEqual([]);
    expect(r.contactados).toEqual([
      {
        id: deHoy.id,
        socioId: hoy.id,
        nombre: 'Socia',
        apellido: 'Hoy',
        contactadoPor: 'Usuario de prueba',
        contactadoEn: deHoy.creadoEn.toISOString(),
        volvioEl: null,
        sePuedeDeshacer: true,
      },
      expect.objectContaining({ id: deAyer.id, sePuedeDeshacer: false }),
    ]);
  });

  it('una fila por socio, la de su contacto vigente más reciente de los últimos 30 días', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const repetido = await socio(g, 'Repetido', { ingresos: [dia(-60)] });
    await contacto(g, repetido.id, mediodia(dia(-25)));
    const reciente = await contacto(g, repetido.id, mediodia(dia(-3)));
    const viejo = await socio(g, 'Viejo', { ingresos: [dia(-60)] });
    await contacto(g, viejo.id, mediodia(dia(-30)));
    const enElBorde = await socio(g, 'Borde', { ingresos: [dia(-60)] });
    const borde = await contacto(g, enElBorde.id, mediodia(dia(-29)));

    const r = await lista(g);
    expect(r.contactados.map((c) => c.id)).toEqual([reciente.id, borde.id]);
  });

  it('un contacto anulado no oculta ni figura, y vuelve a contar el anterior', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const solo = await socio(g, 'Solo Anulado', { ingresos: [dia(-10)] });
    await contacto(g, solo.id, mediodia(dia(-1)), AHORA);
    const conAnterior = await socio(g, 'Con Anterior', { ingresos: [dia(-40)] });
    const anterior = await contacto(g, conAnterior.id, mediodia(dia(-20)));
    await contacto(g, conAnterior.id, mediodia(dia(-1)), AHORA);

    const r = await lista(g);
    expect(r.porContactar.map((s) => s.apellido)).toEqual(['Solo Anulado', 'Con Anterior']);
    expect(r.contactados.map((c) => c.id)).toEqual([anterior.id]);
  });

  it('volvió con el primer ingreso posterior al contacto, y deja de figurar si se anula', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const s = await socio(g, 'Volvio', { ingresos: [dia(-20)] });
    // El mismo día, antes del contacto: no cuenta.
    await ingreso(g, s.id, dia(-5), new Date(`${dia(-5)}T13:00:00Z`));
    await contacto(g, s.id, new Date(`${dia(-5)}T16:00:00Z`));
    const volvioEl = async () => (await lista(g)).contactados[0]?.volvioEl;
    expect(await volvioEl()).toBeNull();

    const primero = await ingreso(g, s.id, dia(-5), new Date(`${dia(-5)}T20:00:00Z`));
    const segundo = await ingreso(g, s.id, dia(-2));
    expect(await volvioEl()).toBe(dia(-5));

    await anular(primero.id, g);
    expect(await volvioEl()).toBe(dia(-2));
    await anular(segundo.id, g);
    expect(await volvioEl()).toBeNull();
  });
});

describe('teléfono', () => {
  it('sale solo si es celular y aceptó WhatsApp', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const ausente = { ingresos: [dia(-10)] };
    await socio(g, 'A Con Permiso', { ...ausente, aceptaWhatsapp: true });
    await socio(g, 'B Sin Permiso', ausente);
    // La base no deja aceptar WhatsApp sin celular: estos dos quedan siempre sin permiso.
    await socio(g, 'C Fijo', { ...ausente, telefono: '+56221234567' });
    await socio(g, 'D Sin Telefono', { ...ausente, telefono: null });

    const r = await lista(g);
    expect(r.porContactar.map((s) => s.telefono)).toEqual(['+56912345678', null, null, null]);
  });
});

describe('permiso con el texto nuevo', () => {
  const instante = new Date(PERMISO_RESCATE_DESDE).getTime();

  it.each([
    ['un segundo antes', -1000, null, true],
    ['en el instante exacto', 0, '+56912345678', false],
    ['después', 1000, '+56912345678', false],
  ])('aceptado %s', async (_caso, desvio, telefono, permisoAntiguo) => {
    const g = await gimnasio();
    await alguienVino(g);
    await socio(g, 'Ausente', {
      ingresos: [dia(-10)],
      aceptaWhatsapp: true,
      aceptaWhatsappEn: new Date(instante + desvio),
    });

    const r = await lista(g);
    expect(r.porContactar).toMatchObject([{ telefono, permisoAntiguo }]);
  });

  it('sin permiso no es un permiso antiguo', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    await socio(g, 'Ausente', { ingresos: [dia(-10)] });

    expect((await lista(g)).porContactar).toMatchObject([
      { telefono: null, permisoAntiguo: false },
    ]);
  });

  // El permiso aceptado sin fecha no se prueba aquí: el CHECK `socios_whatsapp_check` lo impide.
});

describe('fechas de Chile', () => {
  it('cerca de medianoche manda el día de Chile, no el de UTC', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    await socio(g, 'Ausente', { ingresos: ['2026-06-04' as FechaISO] });
    // 10-06 a las 23:30 en Chile (UTC-4) ya es 11 en UTC: van 6 días.
    expect(await porContactar(g, new Date('2026-06-11T03:30:00Z'))).toEqual([]);
    // 11-06 a las 00:30 en Chile: 7 días.
    expect(await porContactar(g, new Date('2026-06-11T04:30:00Z'))).toEqual([
      ['Ausente', 7, '7_14'],
    ]);
  });

  it.each([
    // Termina el horario de verano (05-04-2026): el plazo tiene una hora de más.
    {
      cambio: 'de abril',
      contactadoEn: '2026-03-29T02:30:00Z', // 28-03 23:30 (UTC-3)
      dia13: '2026-04-11T03:30:00Z', // 10-04 23:30 (UTC-4)
      dia14: '2026-04-11T04:30:00Z', // 11-04 00:30
    },
    // Empieza el horario de verano (06-09-2026): el plazo tiene una hora de menos.
    {
      cambio: 'de septiembre',
      contactadoEn: '2026-08-29T04:30:00Z', // 29-08 00:30 (UTC-4)
      dia13: '2026-09-12T02:30:00Z', // 11-09 23:30 (UTC-3)
      dia14: '2026-09-12T03:30:00Z', // 12-09 00:30
    },
  ])('cuenta los días del contacto aunque haya cambio de hora $cambio', async (caso) => {
    const g = await gimnasio();
    const antes = hoyEnChile(new Date(caso.contactadoEn));
    await alguienVino(g, hoyEnChile(new Date(caso.dia13)));
    const s = await socio(g, 'Ausente', {
      inicio: sumarDias(antes, -200),
      vencimiento: sumarDias(antes, 60),
      ingresos: [sumarDias(antes, -40)],
    });
    await contacto(g, s.id, new Date(caso.contactadoEn));

    expect(await porContactar(g, new Date(caso.dia13))).toEqual([]);
    expect((await porContactar(g, new Date(caso.dia14))).map(([a]) => a)).toEqual(['Ausente']);
  });
});

/** Un gimnasio con sesión iniciada; los datos van con la hora de la prueba, porque la ruta usa la del reloj. */
async function conSesion(rol: 'admin' | 'staff' | 'entrenador', encendida = true) {
  const { gimnasio: creado, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol });
  await migrador.prisma.gimnasio.update({
    where: { id: creado.id },
    data: { listaRescate: encendida },
  });
  return {
    id: creado.id,
    adminId: usuario.id,
    plan: await crearPlan(migrador.prisma, creado.id),
    token: accessTokenDe(await login(prueba.app, usuario.email)),
  };
}
describe('GET /v1/rescate', () => {
  const pedir = (token?: string) =>
    prueba.app.inject({
      method: 'GET',
      url: '/v1/rescate',
      headers: token === undefined ? {} : conToken(token),
    });

  it.each(['admin', 'staff', 'entrenador'] as const)('responde 200 a %s', async (rol) => {
    const g = await conSesion(rol);
    const hoy = hoyEnChile();
    await alguienVino(g, hoy);
    const s = await socio(g, 'Ausente', {
      inicio: sumarDias(hoy, -200),
      vencimiento: sumarDias(hoy, 30),
      ingresos: [sumarDias(hoy, -9)],
      aceptaWhatsapp: true,
    });

    const respuesta = await pedir(g.token);

    expect(respuesta.statusCode).toBe(200);
    // Exactamente estos campos: ni RUT, ni correo, ni deuda, ni estado de cobranza.
    expect(respuesta.json()).toEqual({
      confiable: true,
      sinMarcar: 0,
      porContactar: [
        {
          socioId: s.id,
          nombre: 'Socia',
          apellido: 'Ausente',
          plan: g.plan.nombre,
          dias: 9,
          grupo: '7_14',
          telefono: '+56912345678',
          permisoAntiguo: false,
        },
      ],
      contactados: [],
    });
  });

  it('no muestra los socios ni los contactos de otro gimnasio', async () => {
    const otro = await gimnasio();
    const hoy = hoyEnChile();
    const ajeno = await socio(otro, 'Ajeno', { ingresos: [sumarDias(hoy, -9)] });
    await socio(otro, 'Ajeno Sin Marcar');
    await contacto(otro, ajeno.id, new Date());
    const g = await conSesion('admin');

    expect((await pedir(g.token)).json()).toEqual({
      confiable: false,
      sinMarcar: 0,
      porContactar: [],
      contactados: [],
    });
  });

  it('con la función apagada responde 403 y lo explica', async () => {
    const g = await conSesion('admin', false);

    const respuesta = await pedir(g.token);

    expect(respuesta.statusCode).toBe(403);
    expect(respuesta.json()).toMatchObject({
      error: { mensaje: 'La lista de rescate no está activada en tu gimnasio.' },
    });
  });

  it('el superadmin, sin gimnasio, recibe 403', async () => {
    const usuario = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    const token = accessTokenDe(await login(prueba.app, usuario.email));

    expect((await pedir(token)).statusCode).toBe(403);
  });

  it('sin sesión responde 401', async () => {
    expect((await pedir()).statusCode).toBe(401);
  });
});

const marcar = (g: Gimnasio, socioId: string, ahora = AHORA, usuarioId = g.adminId) =>
  enContexto(bdApp.prisma, contextoDe(usuarioId, g.id), (tx) =>
    marcarContactado(tx, { gimnasioId: g.id, socioId, usuarioId, ahora }),
  );

const deshacer = (g: Gimnasio, id: string, ahora = AHORA) =>
  enContexto(bdApp.prisma, contextoDe(g.adminId, g.id), (tx) =>
    deshacerContacto(tx, { gimnasioId: g.id, id, usuarioId: g.adminId, ahora }),
  );

const contactosDe = (g: Gimnasio) =>
  migrador.prisma.contactoRescate.findMany({
    where: { gimnasioId: g.id },
    orderBy: { creadoEn: 'asc' },
  });

const auditoriaDe = (g: Gimnasio) =>
  migrador.prisma.auditoria.findMany({
    where: {
      gimnasioId: g.id,
      accion: {
        in: [ACCIONES_AUDITORIA.RESCATE_CONTACTAR, ACCIONES_AUDITORIA.RESCATE_ANULAR_CONTACTO],
      },
    },
    orderBy: { creadoEn: 'asc' },
    select: { usuarioId: true, accion: true, entidad: true, entidadId: true, datos: true },
  });

/**
 * Retiene una fila mientras parten dos operaciones y la suelta cuando ambas están esperando: así
 * compiten de verdad y no una después de la otra.
 */
async function aLaVez<T>(
  tabla: 'socios' | 'contactos_rescate',
  id: string,
  operacion: () => Promise<T>,
): Promise<PromiseSettledResult<T>[]> {
  const partieron = await migrador.prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`SELECT 1 FROM ${tabla} WHERE id = $1::uuid FOR UPDATE`, id);
    const resultados = Promise.allSettled([operacion(), operacion()]);
    await esperarBloqueos(2);
    // Envuelto: devolver la promesa sola haría que la transacción la esperara sin soltar la fila.
    return { resultados };
  });
  return partieron.resultados;
}

async function esperarBloqueos(cuantos: number): Promise<void> {
  for (let intento = 0; intento < 120; intento += 1) {
    const [fila] = await migrador.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM pg_locks WHERE NOT granted`;
    if ((fila?.total ?? 0) >= cuantos) return;
    await new Promise((resolver) => setTimeout(resolver, 25));
  }
  throw new Error('Las operaciones no llegaron a esperar el bloqueo.');
}

describe('marcar como contactado', () => {
  it('crea el contacto y el socio pasa de por contactar a contactados', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const s = await socio(g, 'Ausente', { ingresos: [dia(-10)] });

    const r = await marcar(g, s.id);

    const [guardado, ...resto] = await contactosDe(g);
    expect(resto).toEqual([]);
    expect(guardado).toMatchObject({
      socioId: s.id,
      usuarioId: g.adminId,
      creadoEn: AHORA,
      anuladoEn: null,
    });
    expect(r).toEqual({
      repetido: false,
      contacto: {
        id: guardado?.id,
        socioId: s.id,
        nombre: 'Socia',
        apellido: 'Ausente',
        contactadoPor: 'Usuario de prueba',
        contactadoEn: AHORA.toISOString(),
        volvioEl: null,
        sePuedeDeshacer: true,
      },
    });
    const despues = await lista(g);
    expect(despues.porContactar).toEqual([]);
    expect(despues.contactados).toEqual([r.contacto]);
  });

  it('con uno de hace 13 días devuelve ese, con quien lo hizo, y no audita', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente', { ingresos: [dia(-40)] });
    const previo = await contacto(g, s.id, mediodia(dia(-13)));
    const otra = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol: 'entrenador' });

    const r = await marcar(g, s.id, AHORA, otra.id);

    expect(r.repetido).toBe(true);
    expect(r.contacto).toMatchObject({
      id: previo.id,
      contactadoPor: 'Usuario de prueba',
      sePuedeDeshacer: false,
    });
    expect(await contactosDe(g)).toHaveLength(1);
    expect(await auditoriaDe(g)).toEqual([]);
  });

  it.each([
    ['de hace 14 días', mediodia(dia(-14)), undefined],
    ['anulado', mediodia(dia(-1)), AHORA],
  ])('con un contacto %s crea uno nuevo', async (_caso, creadoEn, anuladoEn) => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente', { ingresos: [dia(-40)] });
    const previo = await contacto(g, s.id, creadoEn, anuladoEn);

    const r = await marcar(g, s.id);

    expect(r.repetido).toBe(false);
    expect(r.contacto.id).not.toBe(previo.id);
    expect(await contactosDe(g)).toHaveLength(2);
  });

  it('los 14 días se cuentan en fechas de Chile', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente', { ingresos: [dia(-40)] });
    // 27-05 a las 23:30 en Chile (UTC-4), que en UTC ya es 28.
    await contacto(g, s.id, new Date('2026-05-28T03:30:00Z'));

    // 09-06 a las 23:30: van 13 días.
    expect((await marcar(g, s.id, new Date('2026-06-10T03:30:00Z'))).repetido).toBe(true);
    // 10-06 a las 00:30: 14.
    expect((await marcar(g, s.id, new Date('2026-06-10T04:30:00Z'))).repetido).toBe(false);
  });

  it('dos a la vez dejan un solo contacto y una sola auditoría', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente', { ingresos: [dia(-10)] });

    const resultados = await aLaVez('socios', s.id, () => marcar(g, s.id));

    // Si alguna fallara, faltaría su valor.
    const repetidos = resultados.map((r) => (r.status === 'fulfilled' ? r.value.repetido : null));
    expect(repetidos.sort()).toEqual([false, true]);
    expect(await contactosDe(g)).toHaveLength(1);
    expect(await auditoriaDe(g)).toHaveLength(1);
  });

  it('no exige que siga cumpliendo las condiciones de la lista', async () => {
    const g = await gimnasio();
    // Marcó ingreso hoy mientras le escribían, y su plan quedó congelado.
    const s = await socio(g, 'Volvio', { estado: 'congelada', ingresos: [HOY] });

    expect((await marcar(g, s.id)).repetido).toBe(false);
  });

  it('un socio inactivo, inexistente o de otro gimnasio responde 404', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const inactivo = await socio(g, 'Inactivo', { activo: false });
    const ajeno = await socio(otro, 'Ajeno');

    for (const id of [inactivo.id, ajeno.id, g.adminId]) {
      await expect(marcar(g, id)).rejects.toMatchObject({ estadoHttp: 404 });
    }
    expect(await contactosDe(g)).toEqual([]);
    expect(await contactosDe(otro)).toEqual([]);
    expect(await auditoriaDe(g)).toEqual([]);
  });
});

describe('deshacer un contacto', () => {
  it('el mismo día lo anula sin borrarlo y el socio vuelve a la lista', async () => {
    const g = await gimnasio();
    await alguienVino(g);
    const s = await socio(g, 'Ausente', { ingresos: [dia(-10)] });
    const { contacto: creado } = await marcar(g, s.id);

    await deshacer(g, creado.id);

    expect(await contactosDe(g)).toMatchObject([{ id: creado.id, anuladoEn: AHORA }]);
    const r = await lista(g);
    expect(r.porContactar.map((x) => x.apellido)).toEqual(['Ausente']);
    expect(r.contactados).toEqual([]);
  });

  it('el día se mide en Chile: hasta la medianoche sí, después 409', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente');
    // 10-06 a las 00:30 y a las 23:30 en Chile; en UTC son días distintos.
    const temprano = await contacto(g, s.id, new Date('2026-06-10T04:30:00Z'));
    await deshacer(g, temprano.id, new Date('2026-06-11T03:30:00Z'));

    const tarde = await contacto(g, s.id, new Date('2026-06-11T03:30:00Z'));
    await expect(deshacer(g, tarde.id, new Date('2026-06-11T04:30:00Z'))).rejects.toMatchObject({
      estadoHttp: 409,
      message: 'Solo puedes deshacer un contacto el mismo día en que lo marcaste.',
    });
    expect((await contactosDe(g)).map((c) => c.anuladoEn === null)).toEqual([false, true]);
    expect(await auditoriaDe(g)).toHaveLength(1);
  });

  it('inexistente, de otro gimnasio o ya anulado responde 404', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const s = await socio(g, 'Ausente');
    const ajeno = await contacto(otro, (await socio(otro, 'Ajeno')).id, AHORA);
    const anulado = await contacto(g, s.id, AHORA, AHORA);

    for (const id of [g.adminId, ajeno.id, anulado.id]) {
      await expect(deshacer(g, id)).rejects.toMatchObject({ estadoHttp: 404 });
    }
    expect(await contactosDe(otro)).toMatchObject([{ anuladoEn: null }]);
    expect(await auditoriaDe(g)).toEqual([]);
    expect(await auditoriaDe(otro)).toEqual([]);
  });

  it('dos a la vez: una anula y la otra recibe 404, con una sola auditoría', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Ausente');
    const creado = await contacto(g, s.id, AHORA);

    const resultados = await aLaVez('contactos_rescate', creado.id, () => deshacer(g, creado.id));

    expect(resultados.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(resultados.find((r) => r.status === 'rejected')?.reason).toMatchObject({
      estadoHttp: 404,
    });
    expect(await auditoriaDe(g)).toHaveLength(1);
  });
});

it('audita marcar y deshacer con ids y sin datos personales', async () => {
  const g = await gimnasio();
  const s = await socio(g, 'Ausente', { aceptaWhatsapp: true });

  const { contacto: creado } = await marcar(g, s.id);
  await deshacer(g, creado.id);

  const comun = {
    usuarioId: g.adminId,
    entidad: 'contacto_rescate',
    entidadId: creado.id,
    datos: { socioId: s.id, contactoId: creado.id },
  };
  expect(await auditoriaDe(g)).toEqual([
    { ...comun, accion: ACCIONES_AUDITORIA.RESCATE_CONTACTAR },
    { ...comun, accion: ACCIONES_AUDITORIA.RESCATE_ANULAR_CONTACTO },
  ]);
});

describe('POST y DELETE de /v1/rescate', () => {
  // El reloj queda quieto, a segundos de la medianoche de Chile: así la ruta no depende de la
  // hora a la que corren las pruebas.
  const CASI_MEDIANOCHE = new Date('2026-06-11T03:59:50Z');

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: CASI_MEDIANOCHE });
  });
  afterEach(() => {
    vi.setSystemTime(CASI_MEDIANOCHE);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  const headers = (token?: string) => (token === undefined ? {} : conToken(token));
  const postear = (socioId: string, token?: string) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/rescate/${socioId}/contactos`,
      headers: headers(token),
    });
  const borrar = (id: string, token?: string) =>
    prueba.app.inject({
      method: 'DELETE',
      url: `/v1/rescate/contactos/${id}`,
      headers: headers(token),
    });

  it.each(['admin', 'staff', 'entrenador'] as const)(
    '%s marca (201), repite (200) y deshace (204)',
    async (rol) => {
      const g = await conSesion(rol);
      const s = await socio(g, 'Ausente');

      const creado = await postear(s.id, g.token);
      expect(creado.statusCode).toBe(201);
      const [guardado] = await contactosDe(g);
      expect(creado.json()).toEqual({
        id: guardado?.id,
        socioId: s.id,
        nombre: 'Socia',
        apellido: 'Ausente',
        contactadoPor: 'Usuario de prueba',
        contactadoEn: CASI_MEDIANOCHE.toISOString(),
        volvioEl: null,
        sePuedeDeshacer: true,
      });

      const repetido = await postear(s.id, g.token);
      expect(repetido.statusCode).toBe(200);
      expect(repetido.json()).toEqual(creado.json());

      const anulado = await borrar(guardado?.id ?? '', g.token);
      expect(anulado.statusCode).toBe(204);
      expect(await contactosDe(g)).toMatchObject([{ anuladoEn: CASI_MEDIANOCHE }]);
    },
  );

  it('pasada la medianoche responde 409 y lo explica', async () => {
    const g = await conSesion('staff');
    const s = await socio(g, 'Ausente');
    const creado = (await postear(s.id, g.token)).json<{ id: string }>();
    vi.setSystemTime(new Date('2026-06-11T04:00:10Z'));

    const respuesta = await borrar(creado.id, g.token);

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json()).toMatchObject({
      error: { mensaje: 'Solo puedes deshacer un contacto el mismo día en que lo marcaste.' },
    });
  });

  it('otro gimnasio no marca ni deshace', async () => {
    const otro = await gimnasio();
    const ajeno = await socio(otro, 'Ajeno');
    const suyo = await contacto(otro, ajeno.id, CASI_MEDIANOCHE);
    const g = await conSesion('admin');

    expect((await postear(ajeno.id, g.token)).statusCode).toBe(404);
    expect((await borrar(suyo.id, g.token)).statusCode).toBe(404);
    expect(await contactosDe(otro)).toMatchObject([{ id: suyo.id, anuladoEn: null }]);
  });

  it('con la función apagada responden 403 y no cambian nada', async () => {
    const g = await conSesion('admin', false);
    const s = await socio(g, 'Ausente');
    const previo = await contacto(g, s.id, CASI_MEDIANOCHE);

    expect((await postear(s.id, g.token)).statusCode).toBe(403);
    expect((await borrar(previo.id, g.token)).statusCode).toBe(403);
    expect(await contactosDe(g)).toMatchObject([{ id: previo.id, anuladoEn: null }]);
  });

  it('sin sesión responden 401', async () => {
    const g = await gimnasio();

    expect((await postear(g.adminId)).statusCode).toBe(401);
    expect((await borrar(g.adminId)).statusCode).toBe(401);
  });
});
