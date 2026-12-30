import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarDias,
  sumarMeses,
  variacionPorcentual,
  type FechaISO,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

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
const mesActual = hoy.slice(0, 7);
const inicioDeMes = primerDiaDelMes(hoy);
const inicioDelPasado = sumarMeses(inicioDeMes, -1);
const finDelPasado = sumarDias(inicioDeMes, -1);
const mesPasado = inicioDelPasado.slice(0, 7);

async function gimnasioDePrueba() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual de ${gimnasio.nombre}`,
      precio: 20_000,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  return { gimnasio, admin, plan };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

async function socio(
  g: Gimnasio,
  apellido: string,
  opciones: { diasParaVencer?: number; precioEspecial?: number } = {},
) {
  const creado = await crearSocio(migrador.prisma, g.gimnasio.id);
  await migrador.prisma.socio.update({ where: { id: creado.id }, data: { apellido } });
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId: creado.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      inicio: fechaADate('2025-01-01' as FechaISO),
      vencimiento: fechaADate(sumarDias(hoy, opciones.diasParaVencer ?? 20)),
      precioEspecial: opciones.precioEspecial ?? null,
      motivoPrecioEspecial: opciones.precioEspecial === undefined ? null : 'convenio de prueba',
    },
  });
  return { socio: creado, membresia };
}

async function pago(
  g: Gimnasio,
  membresiaId: string,
  fecha: FechaISO,
  monto: number,
  anulado = false,
) {
  await migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId,
      registradoPorId: g.admin.id,
      monto,
      medio: 'efectivo',
      fechaPago: fechaADate(fecha),
      vencimientoAnterior: fechaADate(hoy),
      vencimientoNuevo: fechaADate(sumarDias(hoy, 30)),
      ...(anulado
        ? {
            anulado: true,
            anuladoEn: new Date(),
            anuladoPorId: g.admin.id,
            motivoAnulacion: 'cobro repetido',
          }
        : {}),
    },
  });
}

async function tokenDe(email: string) {
  return accessTokenDe(await login(prueba.app, email));
}

async function pedir(email: string, url: string) {
  return prueba.app.inject({ method: 'GET', url, headers: conToken(await tokenDe(email)) });
}

const pedirInforme = (email: string, mes: string) =>
  pedir(email, `/v1/exportaciones/informe?mes=${mes}`);

async function hojasDe(g: Gimnasio, mes: string) {
  const respuesta = await pedirInforme(g.admin.email, mes);
  expect(respuesta.statusCode).toBe(200);
  const hojas = await readXlsxFile(respuesta.rawPayload);
  const hoja = (nombre: string) => hojas.find((h) => h.sheet === nombre)?.data ?? [];
  return { respuesta, hojas, nombres: hojas.map((h) => h.sheet), hoja };
}

function tarjeta(filas: readonly (readonly unknown[])[], titulo: string) {
  const fila = filas.findIndex((f) => f.includes(titulo));
  const columna = filas[fila]?.indexOf(titulo) ?? -1;
  return [filas[fila + 1]?.[columna] ?? null, filas[fila + 2]?.[columna] ?? null];
}

/** Las filas de la tabla, sin el título, el total ni los encabezados. */
const tabla = <Fila>(filas: Fila[]) => filas.slice(4);

async function usuarioDelGimnasio(g: Gimnasio, rol: 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return usuario;
}

describe('GET /v1/exportaciones/informe', () => {
  it('entrega el Excel del mes, sin guardarlo en caché, solo con lo del gimnasio', async () => {
    const propio = await gimnasioDePrueba();
    const ajeno = await gimnasioDePrueba();
    for (const g of [propio, ajeno]) {
      const apellido = g === propio ? 'Apellido Propio' : 'Apellido Ajeno';
      const uno = await socio(g, apellido, { diasParaVencer: -40 });
      await pago(g, uno.membresia.id, inicioDelPasado, g === propio ? 1_000 : 77_000);
      await migrador.prisma.asistencia.create({
        data: {
          gimnasioId: g.gimnasio.id,
          socioId: uno.socio.id,
          registradoEn: new Date(`${inicioDelPasado}T15:00:00Z`),
          fecha: fechaADate(inicioDelPasado),
          origen: 'recepcion',
          registradoPorId: g.admin.id,
          estadoCobranza: 'al_dia',
        },
      });
    }

    const { respuesta, hojas, nombres, hoja } = await hojasDe(propio, mesPasado);

    expect(respuesta.headers['content-type']).toContain('spreadsheetml');
    expect(respuesta.headers['content-disposition']).toBe(
      `attachment; filename="informe-${mesPasado}.xlsx"`,
    );
    expect(respuesta.headers['cache-control']).toBe('no-store');
    expect(nombres).toEqual(['Resumen', 'Pagos', 'Por cobrar', 'Asistencia']);
    expect(hoja('Resumen')[0]?.[0]).toBe(propio.gimnasio.nombre);
    expect(tarjeta(hoja('Resumen'), 'Cobrado en el mes')[0]).toBe(1_000);
    const todo = JSON.stringify(hojas);
    expect(todo).toContain('Apellido Propio');
    expect(todo).not.toContain('Ajeno');
    expect(todo).not.toContain(ajeno.gimnasio.nombre);
  });

  it('deja entrar a staff; al entrenador no, ni a quien no tiene sesión', async () => {
    const g = await gimnasioDePrueba();
    const staff = await usuarioDelGimnasio(g, 'staff');
    const entrenador = await usuarioDelGimnasio(g, 'entrenador');

    expect((await pedirInforme(staff.email, mesActual)).statusCode).toBe(200);
    expect((await pedirInforme(entrenador.email, mesActual)).statusCode).toBe(403);
    const sinSesion = await prueba.app.inject({
      method: 'GET',
      url: `/v1/exportaciones/informe?mes=${mesActual}`,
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
        url: `/v1/exportaciones/informe${consulta}`,
        headers: conToken(token),
      });
      expect(respuesta.statusCode, consulta).toBe(400);
    }
  });

  it('entran los pagos del primer y del último día, no los de al lado, y un anulado no suma', async () => {
    const g = await gimnasioDePrueba();
    const { membresia } = await socio(g, 'Pagador');
    await pago(g, membresia.id, sumarDias(inicioDelPasado, -1), 500);
    await pago(g, membresia.id, inicioDelPasado, 1_000);
    await pago(g, membresia.id, finDelPasado, 2_000);
    await pago(g, membresia.id, finDelPasado, 99_000, true);
    await pago(g, membresia.id, inicioDeMes, 4_000);

    const { hoja } = await hojasDe(g, mesPasado);

    expect(tarjeta(hoja('Resumen'), 'Cobrado en el mes')[0]).toBe(3_000);
    expect(tarjeta(hoja('Resumen'), 'Pagos recibidos')).toEqual([2, '1 anulado, no suma']);
    expect(tabla(hoja('Pagos')).map((f) => f[7])).toEqual([1_000, 2_000, null]);
    expect(hoja('Pagos')[1]?.[1]).toBe(3_000);
  });

  it('el mes en curso se compara con los mismos días del anterior', async () => {
    const g = await gimnasioDePrueba();
    const { membresia } = await socio(g, 'Pagador');
    const corte = mismoDiaDelMesAnterior(hoy);
    await pago(g, membresia.id, inicioDelPasado, 1_000);
    // Solo queda fuera si el mes anterior sigue después del día de corte.
    await pago(g, membresia.id, finDelPasado, 3_000);
    await pago(g, membresia.id, hoy, 8_000);
    const anterior = corte === finDelPasado ? 4_000 : 1_000;

    const { hoja } = await hojasDe(g, mesActual);

    const variacion = variacionPorcentual(8_000, anterior) ?? 0;
    expect(tarjeta(hoja('Resumen'), 'Cobrado en el mes')[1]).toContain(
      `+${variacion.toLocaleString('es-CL')} % que los mismos días de`,
    );
  });

  it('la deuda es la del Dashboard y quien está por vencer no aparece', async () => {
    const g = await gimnasioDePrueba();
    await socio(g, 'Moroso', { diasParaVencer: -70, precioEspecial: 15_000 });
    await socio(g, 'Por Vencer', { diasParaVencer: 2 });

    const { hoja } = await hojasDe(g, mesActual);
    const dashboard = await pedir(g.admin.email, '/v1/dashboard');

    const { renovacionesPendientes } = dashboard.json<{
      renovacionesPendientes: { monto: number; socios: number };
    }>();
    expect(renovacionesPendientes.monto).toBeGreaterThan(20_000);
    expect(hoja('Por cobrar')[1]?.[1]).toBe(renovacionesPendientes.monto);
    expect(tabla(hoja('Por cobrar')).map((f) => f[1])).toEqual(['Moroso']);
  });

  it('sin ingresos no trae la hoja Asistencia, y la auditoría guarda solo cantidades', async () => {
    const g = await gimnasioDePrueba();
    const uno = await socio(g, 'Deudor', { diasParaVencer: -40 });
    await pago(g, uno.membresia.id, inicioDeMes, 1_000);

    const { nombres } = await hojasDe(g, mesActual);

    expect(nombres).toEqual(['Resumen', 'Pagos', 'Por cobrar']);
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id, accion: ACCIONES_AUDITORIA.EXPORTACION_INFORME },
    });
    expect(auditoria.map((a) => a.datos)).toEqual([
      { mes: mesActual, pagos: 1, porCobrar: 1, ingresos: 0 },
    ]);
  });
});
