import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type HistorialAsistencia,
  type IngresosDeHoy,
  type IngresoRegistrado,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { registrarIngreso } from '../../../src/modules/asistencia/servicio.js';
import { hashearPassword } from '../../../src/lib/password.js';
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
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  return {
    id: gimnasio.id,
    admin,
    staff,
    plan,
    token: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

/** Socio con un plan que vence en `dias` (null: sin plan). */
async function socio(g: Gimnasio, dias: number | null = 20, activo = true) {
  const creado = await crearSocio(migrador.prisma, g.id);
  if (!activo) {
    await migrador.prisma.socio.update({ where: { id: creado.id }, data: { activo: false } });
  }
  if (dias !== null) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: creado.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    const vence = sumarDias(hoyEnChile(), dias);
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { inicio: fechaADate(sumarDias(vence, -30)), vencimiento: fechaADate(vence) },
    });
  }
  return creado;
}

const registrar = (g: Gimnasio, socioId: string, payload: object = {}) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/asistencias`,
    headers: conToken(g.token),
    payload,
  });

const ver = (url: string, token: string) =>
  prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

const enElInstante = (g: Gimnasio, socioId: string, ahora: Date) =>
  enContexto(bdApp.prisma, { gimnasioId: g.id, usuarioId: g.staff.id }, (tx) =>
    registrarIngreso(tx, {
      gimnasioId: g.id,
      socioId,
      origen: 'recepcion',
      usuarioId: g.staff.id,
      ahora,
    }),
  );

const cuantas = (socioId: string) => migrador.prisma.asistencia.count({ where: { socioId } });

describe('registro manual de un ingreso', () => {
  it.each([
    { caso: 'al día', dias: 20, estado: 'al_dia', alerta: null },
    { caso: 'moroso', dias: -30, estado: 'moroso', alerta: 'con_deuda' },
    { caso: 'sin plan', dias: null, estado: 'sin_plan', alerta: 'sin_plan' },
  ])('socio $caso: guarda estado y alerta, y audita', async ({ dias, estado, alerta }) => {
    const g = await gimnasio();
    const s = await socio(g, dias);

    const respuesta = await registrar(g, s.id);

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<IngresoRegistrado>()).toMatchObject({
      repetido: false,
      asistencia: { origen: 'recepcion', estadoCobranza: estado, alerta },
    });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_MANUAL },
    });
    expect(auditoria?.usuarioId).toBe(g.staff.id);
  });

  it('dos veces seguidas son un solo ingreso', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const primera = await registrar(g, s.id);
    const segunda = await registrar(g, s.id);
    expect([primera.statusCode, segunda.statusCode]).toEqual([201, 200]);
    expect(segunda.json<IngresoRegistrado>().repetido).toBe(true);
    expect(await cuantas(s.id)).toBe(1);
  });

  it('el antirrebote dura 10 minutos', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const inicio = new Date('2026-12-01T15:00:00Z');
    const mas = (minutos: number) => new Date(inicio.getTime() + minutos * 60_000);
    await enElInstante(g, s.id, inicio);
    expect((await enElInstante(g, s.id, mas(9))).repetido).toBe(true);
    expect((await enElInstante(g, s.id, mas(11))).repetido).toBe(false);
    expect(await cuantas(s.id)).toBe(2);
  });

  it('dos registros simultáneos dejan una sola fila', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const respuestas = await Promise.all([registrar(g, s.id), registrar(g, s.id)]);
    expect(respuestas.map((r) => r.statusCode).sort((a, b) => a - b)).toEqual([200, 201]);
    expect(await cuantas(s.id)).toBe(1);
  });

  it('la fecha es el día de Chile, también cerca de la medianoche', async () => {
    const g = await gimnasio();
    const antes = await socio(g);
    const despues = await socio(g);
    // En diciembre Chile está en UTC-3.
    const a = await enElInstante(g, antes.id, new Date('2026-12-11T02:59:00Z'));
    const b = await enElInstante(g, despues.id, new Date('2026-12-11T03:01:00Z'));
    expect(a.asistencia.fecha).toBe('2026-12-10');
    expect(b.asistencia.fecha).toBe('2026-12-11');
  });

  it('un socio inactivo exige confirmación y queda con su propia alerta', async () => {
    const g = await gimnasio();
    const s = await socio(g, 20, false);
    const sin = await registrar(g, s.id);
    expect(sin.statusCode).toBe(409);
    expect(sin.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.SOCIO_INACTIVO } });
    expect(await cuantas(s.id)).toBe(0);

    const con = await registrar(g, s.id, { confirmarInactivo: true });
    expect(con.statusCode).toBe(201);
    expect(con.json<IngresoRegistrado>().asistencia.alerta).toBe('inactivo');
  });

  it('el socio de otro gimnasio no existe', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const ajeno = await socio(otro);
    expect((await registrar(g, ajeno.id)).statusCode).toBe(404);
    expect((await ver(`/v1/socios/${ajeno.id}/asistencias`, g.token)).statusCode).toBe(404);
    expect(await cuantas(ajeno.id)).toBe(0);
  });
});

describe('consultas de asistencia', () => {
  it('ingresos de hoy, del más reciente al más antiguo, y solo con alerta si se pide', async () => {
    const g = await gimnasio();
    const alDia = await socio(g, 20);
    const moroso = await socio(g, -30);
    await registrar(g, alDia.id);
    await registrar(g, moroso.id);

    const todos = (await ver('/v1/asistencia/hoy', g.token)).json<IngresosDeHoy>();
    expect(todos.fecha).toBe(hoyEnChile());
    expect(todos.ingresos.map((i) => i.socioId)).toEqual([moroso.id, alDia.id]);

    const conAlerta = (await ver('/v1/asistencia/hoy?alerta=si', g.token)).json<IngresosDeHoy>();
    expect(conAlerta.ingresos.map((i) => i.socioId)).toEqual([moroso.id]);
  });

  it('historial del socio: este mes, el anterior y los últimos ingresos', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const ahora = new Date();
    const mesAnterior = new Date(`${hoyEnChile(ahora).slice(0, 8)}01T15:00:00Z`);
    mesAnterior.setUTCDate(0);
    await enElInstante(g, s.id, mesAnterior);
    await enElInstante(g, s.id, ahora);

    const historial = (
      await ver(`/v1/socios/${s.id}/asistencias`, g.token)
    ).json<HistorialAsistencia>();
    expect(historial).toMatchObject({ esteMes: 1, mesAnterior: 1 });
    expect(historial.ultimos).toHaveLength(2);
  });
});
