import {
  fechaADate,
  hoyEnChile,
  lunesDe,
  sumarDias,
  sumarMeses,
  type FechaISO,
  type HistorialAsistencia,
  type ListaMorosos,
  type ListaSocios,
  type PorCobrar,
  type ResumenDashboard,
} from '@corexa/shared';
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
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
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
const finDeMes = sumarDias(sumarMeses(hoy, 1), -1);

/** Gimnasio nuevo (3 días de aviso, 5 de gracia) con sesiones de admin y staff. */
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
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function pedir<T>(token: string, url: string): Promise<T> {
  const respuesta = await prueba.app.inject({
    method: 'GET',
    url: `/v1${url}`,
    headers: conToken(token),
  });
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<T>();
}

let numero = 0;
function plan(g: Gimnasio, cambios: object = {}) {
  numero += 1;
  return migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Plan etapa ${numero}`,
      precio: 25_000,
      duracionDias: 30,
      ...cambios,
    },
  });
}

/** Un socio con membresía que vence en `vence`. */
async function inscrito(
  g: Gimnasio,
  p: { id: string },
  vence: FechaISO,
  extra: {
    precioEspecial?: number;
    estado?: 'activa' | 'congelada';
    activo?: boolean;
    whatsapp?: boolean;
    apellido?: string;
  } = {},
) {
  const socio = await crearSocio(migrador.prisma, g.id);
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: {
      activo: extra.activo ?? true,
      ...(extra.apellido === undefined ? {} : { apellido: extra.apellido }),
      ...(extra.whatsapp ? { aceptaWhatsapp: true, aceptaWhatsappEn: new Date() } : {}),
    },
  });
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.id,
      socioId: socio.id,
      planId: p.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate(sumarDias(vence, -30)),
      vencimiento: fechaADate(vence),
      estado: extra.estado ?? 'activa',
      ...(extra.precioEspecial === undefined
        ? {}
        : { precioEspecial: extra.precioEspecial, motivoPrecioEspecial: 'Convenio' }),
      ...(extra.estado === 'congelada'
        ? { congeladaDesde: fechaADate(hoy), motivoCongelamiento: 'Viaje' }
        : {}),
    },
  });
  return { socio, membresia };
}

const ingreso = (g: Gimnasio, socioId: string, fecha: FechaISO, anulado = false) =>
  migrador.prisma.asistencia.create({
    data: {
      gimnasioId: g.id,
      socioId,
      fecha: fechaADate(fecha),
      registradoEn: new Date(`${fecha}T15:00:00Z`),
      origen: 'recepcion',
      registradoPorId: g.admin.id,
      estadoCobranza: 'al_dia',
      ...(anulado
        ? { anuladaEn: new Date(), anuladaPorId: g.admin.id, motivoAnulacion: 'Prueba' }
        : {}),
    },
  });

describe('proyección del mes y montos por cobrar', () => {
  it('suma lo que vence de hoy a fin de mes, aparte de lo atrasado', async () => {
    const g = await gimnasio();
    const mensual = await plan(g, { nombre: 'Mensual' });
    const diario = await plan(g, { nombre: 'Pase diario', precio: 5_000, duracionDias: 1 });
    const { membresia } = await inscrito(g, mensual, hoy);
    await inscrito(g, mensual, finDeMes, { precioEspecial: 20_000 });
    // Fuera de la proyección: el mes que viene, congelado, inactivo y el pase diario.
    await inscrito(g, mensual, sumarDias(finDeMes, 1));
    await inscrito(g, mensual, hoy, { estado: 'congelada' });
    await inscrito(g, mensual, hoy, { activo: false });
    await inscrito(g, diario, hoy);
    // Atrasados: cuentan aparte.
    await inscrito(g, mensual, dia(-1));
    await inscrito(g, mensual, dia(-30));
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.id,
        membresiaId: membresia.id,
        monto: 12_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoy),
        registradoPorId: g.admin.id,
        vencimientoAnterior: fechaADate(hoy),
        vencimientoNuevo: fechaADate(dia(30)),
      },
    });

    const resumen = await pedir<ResumenDashboard>(g.token, '/dashboard');

    expect(resumen.finanzas?.proyeccion).toEqual({
      porVencer: { socios: 2, monto: 45_000 },
      esperado: 57_000,
      porPlan: [{ plan: 'Mensual', socios: 2, monto: 45_000 }],
    });
    expect(resumen.renovacionesPendientes).toEqual({ socios: 2, monto: 50_000 });
    expect(resumen.porCobrar?.vencido).toEqual({ socios: 1, monto: 25_000 });
    expect(resumen.porCobrar?.moroso).toEqual({ socios: 1, monto: 25_000 });

    // Recepción no recibe cifras de dinero del mes.
    const deStaff = await pedir<ResumenDashboard>(g.tokenStaff, '/dashboard');
    expect(deStaff.finanzas).toBeNull();
    expect(deStaff.porCobrar).toEqual(resumen.porCobrar);
  });

  it('la lista por cobrar parte con lo de hoy y no muestra a otros gimnasios', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const p = await plan(g, { nombre: 'Mensual' });
    await inscrito(g, p, dia(-20), { apellido: 'Antiguo' });
    await inscrito(g, p, dia(-1), { apellido: 'Ayer', whatsapp: true });
    await inscrito(g, p, dia(2), { apellido: 'Pasado' });
    await inscrito(g, p, hoy, { apellido: 'Hoy', precioEspecial: 18_000 });
    await inscrito(g, p, dia(-8), { apellido: 'Reciente' });
    await inscrito(g, p, dia(40), { apellido: 'Aldia' });
    await inscrito(otro, await plan(otro), hoy, { apellido: 'Ajeno' });

    const todos = await pedir<PorCobrar>(g.tokenStaff, '/dashboard/por-cobrar');

    expect(todos.total).toBe(5);
    expect(todos.socios.map((s) => s.apellido)).toEqual([
      'Hoy',
      'Pasado',
      'Ayer',
      'Reciente',
      'Antiguo',
    ]);
    expect(todos.socios[0]).toMatchObject({
      monto: 18_000,
      plan: 'Mensual',
      estadoCobranza: 'por_vencer',
      diasParaVencer: 0,
      aceptaWhatsapp: false,
    });
    expect(todos.socios[2]).toMatchObject({ aceptaWhatsapp: true, estadoCobranza: 'vencido' });

    const morosos = await pedir<PorCobrar>(g.token, '/dashboard/por-cobrar?estado=moroso');
    expect(morosos.total).toBe(2);
    expect(morosos.socios.map((s) => s.apellido)).toEqual(['Reciente', 'Antiguo']);

    const sinSesion = await prueba.app.inject({ method: 'GET', url: '/v1/dashboard/por-cobrar' });
    expect(sinSesion.statusCode).toBe(401);
  });
});

describe('socios: plan y visitas de la semana', () => {
  it('filtra por plan y cuenta días distintos de esta semana', async () => {
    const g = await gimnasio();
    const dos = await plan(g, { visitasSemana: 2 });
    const libre = await plan(g);
    const { socio } = await inscrito(g, dos, dia(20));
    await inscrito(g, libre, dia(20));
    const lunes = lunesDe(hoy);
    await ingreso(g, socio.id, lunes);
    await ingreso(g, socio.id, lunes);
    await ingreso(g, socio.id, hoy, true);
    await ingreso(g, socio.id, sumarDias(lunes, -1));

    const lista = await pedir<ListaSocios>(g.token, `/socios?planId=${dos.id}`);

    expect(lista.total).toBe(1);
    expect(lista.socios[0]).toMatchObject({
      id: socio.id,
      visitasSemana: 1,
      maximoVisitas: 2,
    });

    const otro = await gimnasio();
    const ajena = await pedir<ListaSocios>(otro.token, `/socios?planId=${dos.id}`);
    expect(ajena.total).toBe(0);
  });
});

describe('ficha: últimas ocho semanas', () => {
  it('entrega los días de cada semana, la actual al final', async () => {
    const g = await gimnasio();
    const { socio } = await inscrito(g, await plan(g), dia(20));
    const lunes = lunesDe(hoy);
    await ingreso(g, socio.id, lunes);
    await ingreso(g, socio.id, sumarDias(lunes, -7));
    await ingreso(g, socio.id, sumarDias(lunes, -6));
    await ingreso(g, socio.id, sumarDias(lunes, -6));
    await ingreso(g, socio.id, sumarDias(lunes, -57));

    const historial = await pedir<HistorialAsistencia>(g.token, `/socios/${socio.id}/asistencias`);

    expect(historial.semanas).toHaveLength(8);
    expect(historial.semanas?.at(-1)).toEqual({ lunes, dias: 1 });
    expect(historial.semanas?.at(-2)).toEqual({ lunes: sumarDias(lunes, -7), dias: 2 });
    expect(historial.semanas?.[0]).toEqual({ lunes: sumarDias(lunes, -49), dias: 0 });
  });
});

describe('morosos: atraso, montos y total', () => {
  it('filtra por tramo de atraso y suma lo que deben', async () => {
    const g = await gimnasio();
    const p = await plan(g);
    await inscrito(g, p, dia(-10), { apellido: 'Corto' });
    await inscrito(g, p, dia(-15), { apellido: 'Borde', precioEspecial: 20_000 });
    await inscrito(g, p, dia(-16), { apellido: 'Medio' });
    await inscrito(g, p, dia(-30), { apellido: 'Treinta' });
    await inscrito(g, p, dia(-31), { apellido: 'Largo' });

    const todos = await pedir<ListaMorosos>(g.token, '/morosos');
    expect(todos.resumen).toEqual({
      // Un moroso pierde su precio especial: "Borde" debe el precio del plan.
      todos: { socios: 5, monto: 125_000 },
      hasta15: { socios: 2, monto: 50_000 },
      de16a30: { socios: 2, monto: 50_000 },
      mas30: { socios: 1, monto: 25_000 },
    });

    const medio = await pedir<ListaMorosos>(g.token, '/morosos?atraso=de16a30');
    expect(medio.total).toBe(2);
    expect(medio.morosos.map((m) => m.apellido)).toEqual(['Treinta', 'Medio']);
    expect(medio.resumen).toEqual(todos.resumen);

    await expect(pedir(g.tokenStaff, '/morosos/total')).resolves.toEqual({ total: 5 });
    const otro = await gimnasio();
    await expect(pedir(otro.token, '/morosos/total')).resolves.toEqual({ total: 0 });
  });
});
