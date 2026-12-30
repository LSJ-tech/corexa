import {
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ReporteAsistencia,
  type ResumenDashboard,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();
const dia = (dias: number): FechaISO => sumarDias(hoy, dias);

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    id: gimnasio.id,
    admin,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

/** Socio activo con plan, inscrito (y con membresía) hace `antiguedad` días. */
async function socio(g: Gimnasio, apellido: string, antiguedad = 100) {
  const creado = await crearSocio(migrador.prisma, g.id);
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: { apellido, creadoEn: new Date(`${dia(-antiguedad)}T15:00:00Z`) },
  });
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.id,
    socioId: creado.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: { inicio: fechaADate(dia(-antiguedad)), vencimiento: fechaADate(dia(30)) },
  });
  return creado;
}

/** Un ingreso en la fecha de Chile indicada; `utc` es la hora UTC (Chile está en UTC-3 o -4). */
function ingreso(
  g: Gimnasio,
  socioId: string,
  fecha: string,
  opciones: { instante?: Date; alerta?: 'con_deuda' } = {},
) {
  return migrador.prisma.asistencia.create({
    data: {
      gimnasioId: g.id,
      socioId,
      registradoEn: opciones.instante ?? new Date(`${fecha}T15:00:00Z`),
      fecha: fechaADate(fecha as FechaISO),
      origen: 'recepcion',
      registradoPorId: g.admin.id,
      estadoCobranza: opciones.alerta ? 'vencido' : 'al_dia',
      alerta: opciones.alerta ?? null,
    },
  });
}

const ver = (url: string, token: string) =>
  prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

const reporte = async (g: Gimnasio, consulta = '') => {
  const respuesta = await ver(`/v1/asistencia/reportes${consulta}`, g.token);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<ReporteAsistencia>();
};

describe('reportes de asistencia', () => {
  it('por día, por hora de Chile, frecuencia y alertas', async () => {
    const g = await gimnasio();
    const frecuente = await socio(g, 'Frecuente');
    const ocasional = await socio(g, 'Ocasional');
    // 2026-12-10 23:30 en Chile (UTC-3) es el día 11 en UTC.
    await ingreso(g, frecuente.id, '2026-12-10', {
      instante: new Date('2026-12-11T02:30:00Z'),
    });
    await ingreso(g, frecuente.id, '2026-12-12', {
      instante: new Date('2026-12-12T13:00:00Z'),
    });
    await ingreso(g, ocasional.id, '2026-12-12', {
      instante: new Date('2026-12-12T13:20:00Z'),
      alerta: 'con_deuda',
    });

    const r = await reporte(g, '?desde=2026-12-10&hasta=2026-12-12');

    expect(r.porDia).toEqual([
      { fecha: '2026-12-10', ingresos: 1 },
      { fecha: '2026-12-11', ingresos: 0 },
      { fecha: '2026-12-12', ingresos: 2 },
    ]);
    expect(r.porHora).toHaveLength(24);
    // Dos días con ingresos: promedio = ingresos de la hora / 2.
    expect(r.porHora[23]).toEqual({ hora: 23, promedio: 0.5 });
    expect(r.porHora[10]).toEqual({ hora: 10, promedio: 1 });
    expect(r.frecuencia.promedio).toBe(1.5);
    expect(r.frecuencia.socios.map((s) => [s.apellido, s.visitas])).toEqual([
      ['Frecuente', 2],
      ['Ocasional', 1],
    ]);
    expect(r.conAlerta.map((a) => [a.socioId, a.alerta])).toEqual([[ocasional.id, 'con_deuda']]);
  });

  it('socios que dejaron de venir: no cuenta a los nuevos ni el primer día de uso', async () => {
    const g = await gimnasio();
    const viene = await socio(g, 'Viene');
    const dejo = await socio(g, 'Dejo');
    const nunca = await socio(g, 'Nunca');
    const nuevo = await socio(g, 'Nuevo', 3);

    await ingreso(g, viene.id, hoy);
    // Primer día de uso: nadie lleva 15 días sin venir.
    expect((await reporte(g)).sinVenir).toEqual([]);

    await ingreso(g, dejo.id, dia(-20));
    const r = await reporte(g);
    expect(r.sinVenir.map((s) => [s.socioId, s.ultima])).toEqual([
      [dejo.id, dia(-20)],
      [nunca.id, null],
    ]);
    expect(r.sinVenir.map((s) => s.socioId)).not.toContain(nuevo.id);
  });

  it('solo para quien ve reportes, solo lo propio y con un rango válido', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const ajeno = await socio(otro, 'Ajeno');
    await ingreso(otro, ajeno.id, hoy);

    expect((await ver('/v1/asistencia/reportes', g.tokenStaff)).statusCode).toBe(403);
    expect((await reporte(g)).frecuencia.socios).toEqual([]);
    for (const consulta of [
      '?desde=2026-12-12&hasta=2026-12-10',
      '?desde=2025-01-01&hasta=2026-12-31',
      '?desde=ayer',
    ]) {
      expect((await ver(`/v1/asistencia/reportes${consulta}`, g.token)).statusCode).toBe(400);
    }
  });

  it('exporta los ingresos del rango a Excel y lo audita', async () => {
    const g = await gimnasio();
    const s = await socio(g, 'Exportada');
    await ingreso(g, s.id, '2026-12-10', { instante: new Date('2026-12-11T02:30:00Z') });
    const url = '/v1/exportaciones/asistencia?desde=2026-12-10&hasta=2026-12-10';

    expect((await ver(url, g.tokenStaff)).statusCode).toBe(403);
    const respuesta = await ver(url, g.token);
    expect(respuesta.statusCode).toBe(200);
    const [hoja] = await readXlsxFile(respuesta.rawPayload);
    expect(hoja?.data).toHaveLength(2);
    expect(hoja?.data[1]).toEqual(
      expect.arrayContaining([
        new Date('2026-12-10T00:00:00Z'),
        '23:30',
        'Exportada',
        'Recepción',
        'Al día',
      ]),
    );
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: 'exportacion.asistencia' },
    });
    expect(auditoria?.datos).toEqual({ ingresos: 1 });
  });
});

describe('asistencia en el Dashboard', () => {
  it('sin registros dice que no hay dato; después cuenta hoy y los ingresos con deuda', async () => {
    const g = await gimnasio();
    const resumen = async () => (await ver('/v1/dashboard', g.tokenStaff)).json<ResumenDashboard>();
    expect((await resumen()).asistencia).toEqual({ hoy: null, conDeudaHoy: 0 });

    const uno = await socio(g, 'Uno');
    const dos = await socio(g, 'Dos');
    await ingreso(g, uno.id, dia(-1));
    expect((await resumen()).asistencia).toEqual({ hoy: 0, conDeudaHoy: 0 });

    await ingreso(g, uno.id, hoy);
    await ingreso(g, dos.id, hoy, { alerta: 'con_deuda' });
    expect((await resumen()).asistencia).toEqual({ hoy: 2, conDeudaHoy: 1 });
  });
});

describe('excedieron su plan', () => {
  /** El lunes de la semana pasada: sus siete días ya ocurrieron. */
  const lunes = dia(-(((new Date(`${hoy}T12:00:00Z`).getUTCDay() + 6) % 7) + 7));
  const deLaSemana = (n: number) => sumarDias(lunes, n);

  async function con(g: Gimnasio, apellido: string, visitasSemana: number | null, dias: number[]) {
    const plan = await migrador.prisma.plan.create({
      data: {
        gimnasioId: g.id,
        nombre: `Plan ${apellido}`,
        precio: 1000,
        duracionDias: 30,
        visitasSemana,
      },
    });
    const creado = await socio({ ...g, plan }, apellido);
    const membresia = await migrador.prisma.membresia.findFirstOrThrow({
      where: { socioId: creado.id },
    });
    const ingresos = [];
    for (const n of dias) {
      const hecho = await ingreso(g, creado.id, deLaSemana(n));
      ingresos.push(
        await migrador.prisma.asistencia.update({
          where: { id: hecho.id },
          data: { membresiaId: membresia.id },
        }),
      );
    }
    return { socio: creado, ingresos };
  }

  it('lista solo a quien vino más días de los que cubre su plan en una semana', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const pasado = await con(g, 'Pasado', 2, [0, 0, 1, 2]);
    await con(g, 'Justo', 2, [0, 1]);
    await con(g, 'Libre', null, [0, 1, 2, 3, 4]);
    const anulado = await con(g, 'Anulado', 2, [0, 1, 2]);
    await migrador.prisma.asistencia.update({
      where: { id: anulado.ingresos[2]?.id ?? '' },
      data: { anuladaEn: new Date(), anuladaPorId: g.admin.id, motivoAnulacion: 'Prueba' },
    });
    await con(otro, 'Ajeno', 1, [0, 1]);

    const { excedieron } = await reporte(g);

    expect(excedieron).toEqual([
      {
        socioId: pasado.socio.id,
        nombre: pasado.socio.nombre,
        apellido: 'Pasado',
        semana: lunes,
        dias: 3,
        maximo: 2,
      },
    ]);
  });
});
