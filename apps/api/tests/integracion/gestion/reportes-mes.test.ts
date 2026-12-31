import {
  esquemaReporteMes,
  hoyEnChile,
  primerDiaDelMes,
  sumarDias,
  sumarMeses,
  type ReporteMes,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conToken, crearAppDePrueba, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { escenarioConPagos, tarjeta } from '../../apoyo/gimnasio-con-pagos.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const { gimnasioDePrueba, socio, pago, ingreso, usuarioDelGimnasio, tokenDe, pedir } =
  escenarioConPagos(migrador.prisma, () => prueba.app);

const inicioDeMes = primerDiaDelMes(hoyEnChile());
const mesActual = inicioDeMes.slice(0, 7);
const inicioDelPasado = sumarMeses(inicioDeMes, -1);
const mesPasado = inicioDelPasado.slice(0, 7);

const pedirReporte = (email: string, mes: string) => pedir(email, `/v1/reportes/mes?mes=${mes}`);

async function reporteDe(email: string, mes: string) {
  const respuesta = await pedirReporte(email, mes);
  expect(respuesta.statusCode).toBe(200);
  return { respuesta, reporte: esquemaReporteMes.parse(respuesta.json<ReporteMes>()) };
}

describe('GET /v1/reportes/mes', () => {
  it('entrega solo los totales del gimnasio, sin datos de personas', async () => {
    const propio = await gimnasioDePrueba();
    const ajeno = await gimnasioDePrueba();
    for (const g of [propio, ajeno]) {
      const apellido = g === propio ? 'Apellido Propio' : 'Apellido Ajeno';
      const uno = await socio(g, apellido, { diasParaVencer: -40 });
      await pago(g, uno.membresia.id, inicioDelPasado, g === propio ? 1_000 : 77_000);
      await ingreso(g, uno.socio.id, inicioDelPasado);
    }

    const { respuesta, reporte } = await reporteDe(propio.admin.email, mesPasado);

    expect(reporte.mes).toBe(inicioDelPasado);
    expect(reporte.enCurso).toBe(false);
    expect(reporte.cobrado).toMatchObject({ monto: 1_000, pagos: 1 });
    expect(reporte.porPlan).toEqual([{ plan: propio.plan.nombre, pagos: 1, monto: 1_000 }]);
    expect(reporte.socios.activos).toBe(1);
    expect(reporte.porCobrar.socios).toBe(1);
    expect(reporte.asistencia).toMatchObject({ ingresos: 1, promedioPorDia: 1 });
    expect(reporte.asistencia?.porPlan).toEqual([{ plan: 'Sin plan', ingresos: 1 }]);
    expect(respuesta.body).not.toContain('Apellido');
    expect(respuesta.body).not.toContain('+569');
    expect(respuesta.body).not.toContain(ajeno.gimnasio.nombre);
  });

  it('deja entrar a staff; al entrenador no, ni a quien no tiene sesión', async () => {
    const g = await gimnasioDePrueba();
    const staff = await usuarioDelGimnasio(g, 'staff');
    const entrenador = await usuarioDelGimnasio(g, 'entrenador');

    expect((await pedirReporte(staff.email, mesActual)).statusCode).toBe(200);
    expect((await pedirReporte(entrenador.email, mesActual)).statusCode).toBe(403);
    const sinSesion = await prueba.app.inject({
      method: 'GET',
      url: `/v1/reportes/mes?mes=${mesActual}`,
    });
    expect(sinSesion.statusCode).toBe(401);
  });

  it('rechaza un mes futuro, mal escrito o ausente', async () => {
    const g = await gimnasioDePrueba();
    const token = await tokenDe(g.admin.email);
    const mesSiguiente = sumarMeses(inicioDeMes, 1).slice(0, 7);

    for (const consulta of [`?mes=${mesSiguiente}`, '?mes=2026-1', '?mes=diciembre', '']) {
      const respuesta = await prueba.app.inject({
        method: 'GET',
        url: `/v1/reportes/mes${consulta}`,
        headers: conToken(token),
      });
      expect(respuesta.statusCode, consulta).toBe(400);
    }
  });

  it('cobra lo mismo que el Excel y debe lo mismo que el Dashboard', async () => {
    const g = await gimnasioDePrueba();
    const moroso = await socio(g, 'Moroso', { diasParaVencer: -70, precioEspecial: 15_000 });
    await pago(g, moroso.membresia.id, inicioDeMes, 3_000);
    await pago(g, moroso.membresia.id, inicioDeMes, 99_000, true);

    const { reporte } = await reporteDe(g.admin.email, mesActual);
    const excel = await pedir(g.admin.email, `/v1/exportaciones/informe?mes=${mesActual}`);
    const dashboard = await pedir(g.admin.email, '/v1/dashboard');

    const resumen = (await readXlsxFile(excel.rawPayload))[0]?.data ?? [];
    expect(reporte.cobrado.monto).toBe(3_000);
    expect(tarjeta(resumen, 'Cobrado en el mes')[0]).toBe(reporte.cobrado.monto);
    const { renovacionesPendientes } = dashboard.json<{
      renovacionesPendientes: { monto: number; socios: number };
    }>();
    expect(renovacionesPendientes.monto).toBeGreaterThan(20_000);
    expect(reporte.porCobrar).toEqual({
      socios: renovacionesPendientes.socios,
      total: renovacionesPendientes.monto,
    });
  });

  it('reparte los ingresos por plan y la suma es el total del mes', async () => {
    const g = await gimnasioDePrueba();
    const conPlan = await socio(g, 'Con Plan');
    const suelto = await socio(g, 'Suelto');
    await ingreso(g, conPlan.socio.id, inicioDelPasado);
    await ingreso(g, conPlan.socio.id, sumarDias(inicioDelPasado, 1));
    await migrador.prisma.asistencia.updateMany({
      where: { socioId: conPlan.socio.id },
      data: { membresiaId: conPlan.membresia.id, planId: g.plan.id },
    });
    await ingreso(g, suelto.socio.id, inicioDelPasado);

    const { reporte } = await reporteDe(g.admin.email, mesPasado);

    expect(reporte.asistencia?.porPlan).toEqual([
      { plan: g.plan.nombre, ingresos: 2 },
      { plan: 'Sin plan', ingresos: 1 },
    ]);
    const suma = reporte.asistencia?.porPlan.reduce((total, p) => total + p.ingresos, 0);
    expect(suma).toBe(reporte.asistencia?.ingresos);
  });

  it('sin ingresos la asistencia va en null, y no deja registro en la auditoría', async () => {
    const g = await gimnasioDePrueba();
    const token = await tokenDe(g.admin.email);
    const registros = () =>
      migrador.prisma.auditoria.count({ where: { gimnasioId: g.gimnasio.id } });
    const antes = await registros();

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/reportes/mes?mes=${mesActual}`,
      headers: conToken(token),
    });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<ReporteMes>().asistencia).toBeNull();
    expect(await registros()).toBe(antes);
  });
});
