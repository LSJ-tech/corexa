import { readFileSync } from 'node:fs';
import {
  contenidoQr,
  dateAFecha,
  fechaADate,
  type FechaISO,
  type ReporteAsistencia,
} from '@corexa/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { registrarIngreso } from '../../../src/modules/asistencia/servicio.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/** Cada ingreso guarda el plan del momento (diseño 2026-12-30, asistencia por plan). */
const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

/** Fechas fijas: el reporte se pide siempre con su rango. */
const DICIEMBRE = '?desde=2026-12-01&hasta=2026-12-31';

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.update({
    where: { id: entrenador.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    id: gimnasio.id,
    admin,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenEntrenador: accessTokenDe(await login(prueba.app, entrenador.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

const plan = (g: Gimnasio, nombre: string, visitasSemana: number | null = null) =>
  migrador.prisma.plan.create({
    data: { gimnasioId: g.id, nombre, precio: 25_000, duracionDias: 30, visitasSemana },
  });
type Plan = Awaited<ReturnType<typeof plan>>;

/** Socio con membresía en `delPlan` (null: sin plan). */
async function socio(g: Gimnasio, delPlan: Plan | null, apellido = 'De Prueba') {
  const creado = await crearSocio(migrador.prisma, g.id);
  const actualizado = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: { apellido },
  });
  const membresia =
    delPlan === null
      ? null
      : await crearMembresia(migrador.prisma, {
          gimnasioId: g.id,
          socioId: creado.id,
          planId: delPlan.id,
          creadoPorId: g.admin.id,
        });
  return { ...actualizado, membresia };
}
type Socio = Awaited<ReturnType<typeof socio>>;

/** Un ingreso guardado directo en la base, con el plan y la membresía que se indiquen. */
function ingreso(
  g: Gimnasio,
  s: Socio,
  fecha: string,
  datos: { planId?: string | null; membresiaId?: string | null; anulado?: boolean } = {},
) {
  return migrador.prisma.asistencia.create({
    data: {
      gimnasioId: g.id,
      socioId: s.id,
      membresiaId: datos.membresiaId === undefined ? (s.membresia?.id ?? null) : datos.membresiaId,
      planId: datos.planId === undefined ? (s.membresia?.planId ?? null) : datos.planId,
      registradoEn: new Date(`${fecha}T15:00:00Z`),
      fecha: fechaADate(fecha as FechaISO),
      origen: 'recepcion',
      registradoPorId: g.admin.id,
      estadoCobranza: 'al_dia',
      ...(datos.anulado
        ? { anuladaEn: new Date(), anuladaPorId: g.admin.id, motivoAnulacion: 'Prueba' }
        : {}),
    },
  });
}

/** Un ingreso registrado por el servicio en un instante fijo. */
const registrarEn = (g: Gimnasio, socioId: string, instante: string) =>
  enContexto(bdApp.prisma, { gimnasioId: g.id, usuarioId: g.admin.id }, (tx) =>
    registrarIngreso(tx, {
      gimnasioId: g.id,
      socioId,
      origen: 'recepcion',
      usuarioId: g.admin.id,
      ahora: new Date(instante),
    }),
  );

const llamar = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  token: string,
  payload?: object,
) => prueba.app.inject({ method, url, headers: conToken(token), ...(payload ? { payload } : {}) });

async function cambiarDePlan(g: Gimnasio, s: Socio, nuevo: Plan) {
  const membresia = await migrador.prisma.membresia.findUniqueOrThrow({
    where: { id: s.membresia?.id ?? '' },
  });
  const respuesta = await llamar('PUT', `/v1/socios/${s.id}/membresia`, g.token, {
    planId: nuevo.id,
    inicio: dateAFecha(membresia.inicio),
    vencimientoEsperado: dateAFecha(membresia.vencimiento),
  });
  expect(respuesta.statusCode).toBe(200);
}

const reporte = async (g: Gimnasio, consulta = DICIEMBRE) => {
  const respuesta = await llamar('GET', `/v1/asistencia/reportes${consulta}`, g.token);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<ReporteAsistencia>();
};

const planGuardado = async (socioId: string) =>
  (await migrador.prisma.asistencia.findFirstOrThrow({ where: { socioId } })).planId;

const fila = (
  p: Plan | null,
  ingresos: number,
  personas: number,
  visitasPorPersona: number,
  noVinieron: number | null,
) => ({
  planId: p?.id ?? null,
  plan: p?.nombre ?? 'Sin plan',
  ingresos,
  personas,
  visitasPorPersona,
  noVinieron,
});

describe('el plan que guarda cada ingreso', () => {
  it('por recepción guarda el plan vigente', async () => {
    const g = await gimnasio();
    const full = await plan(g, 'Full');
    const s = await socio(g, full);

    const r = await llamar('POST', `/v1/socios/${s.id}/asistencias`, g.token, {});

    expect(r.statusCode).toBe(201);
    expect(await planGuardado(s.id)).toBe(full.id);
  });

  it('por tablet guarda el plan vigente', async () => {
    const g = await gimnasio();
    const full = await plan(g, 'Full');
    const s = await socio(g, full);
    const activada = await llamar('POST', '/v1/asistencia/dispositivos', g.token, {
      nombre: 'Entrada',
    });
    const cookie = activada.cookies.find((c) => c.name === 'corexa_tablet');

    const r = await prueba.app.inject({
      method: 'POST',
      url: '/v1/asistencia/tablet/ingresos',
      headers: { origin: origen },
      cookies: { corexa_tablet: cookie?.value ?? '' },
      payload: { codigo: contenidoQr(s.codigoAcceso) },
    });

    expect(r.statusCode).toBe(200);
    expect(await planGuardado(s.id)).toBe(full.id);
  });

  it('por cartel guarda el plan vigente', async () => {
    const g = await gimnasio();
    const full = await plan(g, 'Full');
    const s = await socio(g, full);
    const cartel = await llamar('POST', '/v1/asistencia/carteles', g.token);
    const { codigo } = cartel.json<{ cartel: { codigo: string } }>().cartel;

    const r = await prueba.app.inject({
      method: 'POST',
      url: `/v1/asistencia/cartel/${codigo}/ingresos`,
      remoteAddress: '10.30.0.1',
      headers: { origin: origen },
      payload: { rut: s.rut },
    });

    expect(r.statusCode).toBe(200);
    expect(await planGuardado(s.id)).toBe(full.id);
  });

  it('sin membresía queda nulo', async () => {
    const g = await gimnasio();
    const s = await socio(g, null);

    await registrarEn(g, s.id, '2026-12-10T15:00:00Z');

    expect(await planGuardado(s.id)).toBeNull();
  });
});

describe('asistencia por plan', () => {
  it('con un cambio de plan entre medio, cada ingreso queda en el suyo', async () => {
    const g = await gimnasio();
    const antes = await plan(g, 'Antes');
    const despues = await plan(g, 'Después');
    const s = await socio(g, antes);

    await registrarEn(g, s.id, '2026-12-10T15:00:00Z');
    await cambiarDePlan(g, s, despues);
    await registrarEn(g, s.id, '2026-12-12T15:00:00Z');

    const r = await reporte(g);
    expect(r.porPlan).toEqual([fila(antes, 1, 1, 1, 0), fila(despues, 1, 1, 1, 0)]);
    expect(r.porPlan.reduce((suma, p) => suma + p.ingresos, 0)).toBe(2);
  });

  it('cambiar de plan a todos no cambia un mes pasado', async () => {
    const g = await gimnasio();
    const uno = await plan(g, 'Uno');
    const dos = await plan(g, 'Dos');
    const nuevo = await plan(g, 'Nuevo');
    const a = await socio(g, uno);
    const b = await socio(g, dos);
    await registrarEn(g, a.id, '2026-11-03T15:00:00Z');
    await registrarEn(g, a.id, '2026-11-04T15:00:00Z');
    await registrarEn(g, b.id, '2026-11-05T15:00:00Z');
    const noviembre = async () =>
      (await reporte(g, '?desde=2026-11-01&hasta=2026-11-30')).porPlan
        .filter((p) => p.ingresos > 0)
        .map(({ planId, plan, ingresos, personas }) => ({ planId, plan, ingresos, personas }));
    const antes = await noviembre();
    expect(antes).toHaveLength(2);

    await cambiarDePlan(g, a, nuevo);
    await cambiarDePlan(g, b, nuevo);

    expect(await noviembre()).toEqual(antes);
  });

  it('ordena, promedia, deja fuera los anulados y pone "Sin plan" al final', async () => {
    const g = await gimnasio();
    const beta = await plan(g, 'Beta');
    const alfa = await plan(g, 'Alfa');
    const full = await plan(g, 'Full');
    const uno = await socio(g, full);
    const dos = await socio(g, full);
    const tres = await socio(g, full);
    const b = await socio(g, beta);
    const a = await socio(g, alfa);
    const sinPlan = await socio(g, null);
    await ingreso(g, uno, '2026-12-01');
    await ingreso(g, uno, '2026-12-02');
    await ingreso(g, dos, '2026-12-01');
    await ingreso(g, tres, '2026-12-01', { anulado: true });
    await ingreso(g, tres, '2026-11-30');
    await ingreso(g, b, '2026-12-03');
    await ingreso(g, a, '2026-12-03');
    for (const fecha of ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'] as const) {
      await ingreso(g, sinPlan, fecha);
    }

    const r = await reporte(g);

    expect(r.porPlan).toEqual([
      fila(full, 3, 2, 1.5, 1),
      fila(alfa, 1, 1, 1, 0),
      fila(beta, 1, 1, 1, 0),
      fila(null, 4, 1, 4, null),
    ]);
    expect(r.porPlan.reduce((suma, p) => suma + p.ingresos, 0)).toBe(
      r.porDia.reduce((suma, d) => suma + d.ingresos, 0),
    );
  });

  it('un plan sin ingresos muestra a sus socios activos en "No vinieron"', async () => {
    const g = await gimnasio();
    const sinUso = await plan(g, 'Sin uso');
    await plan(g, 'Sin nadie');
    await socio(g, sinUso);
    const congelado = await socio(g, sinUso);
    await migrador.prisma.membresia.update({
      where: { id: congelado.membresia?.id ?? '' },
      data: { estado: 'congelada' },
    });
    const inactivo = await socio(g, sinUso);
    await migrador.prisma.socio.update({ where: { id: inactivo.id }, data: { activo: false } });
    const eliminado = await socio(g, sinUso);
    await migrador.prisma.socio.update({
      where: { id: eliminado.id },
      data: { activo: false, eliminadoEn: new Date() },
    });

    expect((await reporte(g)).porPlan).toEqual([fila(sinUso, 0, 0, 0, 2)]);
  });

  it('quien vino con su plan anterior no cuenta como ausente en el de hoy', async () => {
    const g = await gimnasio();
    const antes = await plan(g, 'Antes');
    const despues = await plan(g, 'Después');
    const s = await socio(g, despues);
    await ingreso(g, s, '2026-12-10', { planId: antes.id });

    expect((await reporte(g)).porPlan).toEqual([
      fila(antes, 1, 1, 1, 0),
      fila(despues, 0, 0, 0, 0),
    ]);
  });

  it('un ingreso sin plan guardado cuenta en el plan de su membresía', async () => {
    const g = await gimnasio();
    const full = await plan(g, 'Full');
    const s = await socio(g, full);
    await ingreso(g, s, '2026-12-10', { planId: null });

    expect((await reporte(g)).porPlan).toEqual([fila(full, 1, 1, 1, 0)]);
  });

  it('sin ingresos ni socios no hay filas', async () => {
    const g = await gimnasio();
    await plan(g, 'Sin nadie');

    expect((await reporte(g)).porPlan).toEqual([]);
  });

  it('no cuenta los ingresos de otro gimnasio, y el entrenador no lo ve', async () => {
    const a = await gimnasio();
    const b = await gimnasio();
    const ajeno = await socio(b, await plan(b, 'Ajeno'));
    await ingreso(b, ajeno, '2026-12-10');

    expect((await reporte(a)).porPlan).toEqual([]);
    const r = await llamar('GET', `/v1/asistencia/reportes${DICIEMBRE}`, a.tokenEntrenador);
    expect(r.statusCode).toBe(403);
  });

  it('"Excedieron su plan" usa el máximo del plan con que entró', async () => {
    const g = await gimnasio();
    const tresVisitas = await plan(g, 'Tres veces', 3);
    const libre = await plan(g, 'Libre');
    const s = await socio(g, tresVisitas, 'Excedida');
    // Del lunes 2 al jueves 5 de noviembre de 2026.
    for (const dia of ['02', '03', '04', '05']) {
      await registrarEn(g, s.id, `2026-11-${dia}T15:00:00Z`);
    }

    await cambiarDePlan(g, s, libre);

    const { excedieron } = await reporte(g, '?desde=2026-11-01&hasta=2026-11-30');
    expect(excedieron).toEqual([
      {
        socioId: s.id,
        nombre: s.nombre,
        apellido: 'Excedida',
        semana: '2026-11-02',
        dias: 4,
        maximo: 3,
      },
    ]);
  });

  it('un plan con ingresos no se elimina, aunque ya nadie lo tenga', async () => {
    const g = await gimnasio();
    const usado = await plan(g, 'Usado');
    const otro = await plan(g, 'Otro');
    const s = await socio(g, usado);
    await registrarEn(g, s.id, '2026-12-10T15:00:00Z');
    await cambiarDePlan(g, s, otro);

    const r = await llamar('DELETE', `/v1/planes/${usado.id}`, g.token);

    expect(r.statusCode).toBe(409);
    expect(await migrador.prisma.plan.count({ where: { id: usado.id } })).toBe(1);
  });
});

/**
 * Se ejecuta el archivo de la migración sobre ingresos ya guardados: se quita la columna y se
 * vuelve a aplicar dentro de una transacción que se deshace.
 */
describe('migración: el relleno de los ingresos existentes', () => {
  it('pone el plan de la membresía y deja nulo el resto', async () => {
    const SQL = readFileSync(
      new URL(
        '../../../prisma/migrations/20270105000000_asistencia_por_plan/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const g = await gimnasio();
    const full = await plan(g, 'Full');
    const con = await socio(g, full);
    const sin = await socio(g, null);
    const conMembresia = await ingreso(g, con, '2026-12-10', { planId: null });
    const sinMembresia = await ingreso(g, sin, '2026-12-10');

    const cliente = new pg.Client({ connectionString: process.env.TEST_DATABASE_MIGRATION_URL });
    await cliente.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query('ALTER TABLE asistencias DROP COLUMN plan_id');
      await cliente.query(SQL);
      const { rows } = await cliente.query<{ id: string; plan_id: string | null }>(
        'SELECT id, plan_id FROM asistencias WHERE gimnasio_id = $1',
        [g.id],
      );
      expect(new Map(rows.map((f) => [f.id, f.plan_id]))).toEqual(
        new Map([
          [conMembresia.id, full.id],
          [sinMembresia.id, null],
        ]),
      );
    } finally {
      await cliente.query('ROLLBACK');
      await cliente.end();
    }
  });
});
