import {
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
  type Plan,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio, rutFicticio } from '../../apoyo/fabricas.js';
import { armarExcel, ENCABEZADOS } from '../../apoyo/excel.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = () => hoyEnChile();
const anioQueViene = () => Number(hoy().slice(0, 4)) + 1;

async function gimnasio() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const token = accessTokenDe(await login(prueba.app, usuario.email));
  const pedir = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    prueba.app.inject({
      method,
      url: `/v1${url}`,
      headers: conToken(token),
      ...(payload === undefined ? {} : { payload }),
    });
  return { id: gimnasio.id, token, pedir };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

let numero = 0;
async function crearPlan(g: Gimnasio, cambios: object = {}): Promise<Plan> {
  numero += 1;
  const respuesta = await g.pedir('POST', '/planes', {
    nombre: `Plan por mes ${numero}`,
    precio: 25_000,
    duracionDias: 999,
    duracionMeses: 1,
    ...cambios,
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ plan: Plan }>().plan;
}

async function inscribir(g: Gimnasio, planId: string, inicio: string): Promise<SocioDetalle> {
  const respuesta = await g.pedir('POST', '/socios', {
    rut: rutFicticio(),
    nombre: 'Camila',
    apellido: 'Rojas',
    telefono: '+56912345678',
    email: null,
    fechaNacimiento: null,
    aceptaWhatsapp: false,
    aceptaCorreo: false,
    membresia: { planId, inicio },
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ socio: SocioDetalle }>().socio;
}

const membresiaDe = (socioId: string) =>
  migrador.prisma.membresia.findFirstOrThrow({
    where: { socioId, estado: { not: 'terminada' } },
  });

/** El vencimiento y el día de pago guardados. */
async function estado(socioId: string) {
  const { vencimiento, diaPago } = await membresiaDe(socioId);
  return { vencimiento: vencimiento.toISOString().slice(0, 10), diaPago };
}

async function fijar(socioId: string, vencimiento: string, diaPago: number | null) {
  const { id } = await membresiaDe(socioId);
  await migrador.prisma.membresia.update({
    where: { id },
    data: { vencimiento: fechaADate(vencimiento as FechaISO), diaPago },
  });
}

async function pagar(g: Gimnasio, socioId: string) {
  const respuesta = await g.pedir('POST', `/socios/${socioId}/pagos`, {
    monto: 25_000,
    medio: 'efectivo',
    fechaPago: hoy(),
    referencia: null,
    confirmarPagoRepetido: true,
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ pago: { id: string; vencimientoNuevo: string } }>().pago;
}

const anular = (g: Gimnasio, pagoId: string) =>
  g.pedir('POST', `/pagos/${pagoId}/anular`, { motivo: 'Prueba' });

describe('planes por meses', () => {
  it('guarda los meses y las visitas por semana', async () => {
    const g = await gimnasio();

    const plan = await crearPlan(g, { visitasSemana: 2 });

    expect(plan).toMatchObject({ duracionMeses: 1, duracionDias: 30, visitasSemana: 2 });
    // Un panel antiguo que no conoce los meses no los borra al editar.
    const editado = await g.pedir('PUT', `/planes/${plan.id}`, {
      nombre: plan.nombre,
      precio: 26_000,
      duracionDias: 45,
    });
    expect(editado.json<{ plan: Plan }>().plan).toMatchObject({
      duracionMeses: 1,
      duracionDias: 30,
      visitasSemana: 2,
    });
  });

  it('al inscribir vence el mismo día y vuelve a él después de un mes corto', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);

    const socio = await inscribir(g, plan.id, '2026-01-31');

    expect(socio.membresia).toMatchObject({ vencimiento: '2026-02-28', diaPago: 31 });
    const febrero = sumarMesesConDia(`${String(anioQueViene())}-02-01` as FechaISO, 0, 31);
    await fijar(socio.id, febrero, 31);
    await pagar(g, socio.id);
    expect(await estado(socio.id)).toEqual({
      vencimiento: `${String(anioQueViene())}-03-31`,
      diaPago: 31,
    });
  });

  it('pagando atrasado conserva su día', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);
    const socio = await inscribir(g, plan.id, sumarDias(hoy(), -60));
    const proxima = sumarDias(hoy(), 3);
    await fijar(socio.id, sumarDias(hoy(), -40), diaDe(proxima));

    await pagar(g, socio.id);

    expect(await estado(socio.id)).toEqual({ vencimiento: proxima, diaPago: diaDe(proxima) });
  });

  it('anular devuelve el vencimiento y no cambia el día de pago', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);
    const socio = await inscribir(g, plan.id, hoy());
    const febrero = sumarMesesConDia(`${String(anioQueViene())}-02-01` as FechaISO, 0, 31);
    await fijar(socio.id, febrero, 31);
    const pago = await pagar(g, socio.id);

    expect((await anular(g, pago.id)).statusCode).toBe(200);

    expect(await estado(socio.id)).toEqual({ vencimiento: febrero, diaPago: 31 });
  });

  it('en un plan por días el día guardado sigue al vencimiento', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g, { duracionMeses: null, duracionDias: 30 });
    const socio = await inscribir(g, plan.id, hoy());
    const anterior = sumarDias(hoy(), 30);
    expect(await estado(socio.id)).toEqual({ vencimiento: anterior, diaPago: diaDe(anterior) });

    const pago = await pagar(g, socio.id);
    const nuevo = sumarDias(anterior, 30);
    expect(await estado(socio.id)).toEqual({ vencimiento: nuevo, diaPago: diaDe(nuevo) });

    await anular(g, pago.id);
    expect(await estado(socio.id)).toEqual({ vencimiento: anterior, diaPago: diaDe(anterior) });
  });

  it('sin día guardado usa el del vencimiento y lo deja anotado', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);
    const socio = await inscribir(g, plan.id, hoy());
    const vence = `${String(anioQueViene())}-05-17`;
    await fijar(socio.id, vence, null);

    await pagar(g, socio.id);

    expect(await estado(socio.id)).toEqual({
      vencimiento: `${String(anioQueViene())}-06-17`,
      diaPago: 17,
    });
  });

  it('un plan que pasa de días a meses usa el día del vencimiento de cada socio', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g, { duracionMeses: null, duracionDias: 30 });
    const socio = await inscribir(g, plan.id, hoy());
    const vence = sumarDias(hoy(), 30);

    await g.pedir('PUT', `/planes/${plan.id}`, {
      nombre: plan.nombre,
      precio: plan.precio,
      duracionDias: 30,
      duracionMeses: 1,
    });
    await pagar(g, socio.id);

    expect(await estado(socio.id)).toEqual({
      vencimiento: sumarMesesConDia(vence, 1, diaDe(vence)),
      diaPago: diaDe(vence),
    });
  });

  it('asignar un plan por meses vence el mismo día', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g, { duracionMeses: 3 });
    const socio = await crearSocio(migrador.prisma, g.id);

    const respuesta = await g.pedir('POST', `/socios/${socio.id}/membresia`, {
      planId: plan.id,
      inicio: '2025-11-30',
    });

    expect(respuesta.statusCode).toBe(201);
    expect(await estado(socio.id)).toEqual({ vencimiento: '2026-02-28', diaPago: 30 });
  });

  it('al importar, el inicio es un mes antes del vencimiento de la planilla', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);
    const valores: Record<string, string | Date | null> = {
      RUT: rutFicticio(),
      Nombre: 'Importada',
      Apellido: 'Mensual',
      Teléfono: '9 1234 5678',
      Plan: plan.nombre,
      'Fecha de vencimiento': new Date(Date.UTC(2027, 2, 31)),
    };
    const archivo = await armarExcel([
      ENCABEZADOS,
      ENCABEZADOS.map((columna) => valores[columna] ?? null),
    ]);
    const formulario = new FormData();
    formulario.set('archivo', new Blob([new Uint8Array(archivo)]), 'socios.xlsx');
    const peticion = new Response(formulario);

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/importaciones?validas=1&errores=0&existentes=0',
      headers: {
        ...conToken(g.token),
        'content-type': peticion.headers.get('content-type') ?? '',
      },
      payload: Buffer.from(await peticion.arrayBuffer()),
    });

    expect(respuesta.statusCode).toBe(201);
    const membresia = await migrador.prisma.membresia.findFirstOrThrow({
      where: { gimnasioId: g.id },
    });
    expect(membresia.inicio.toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(membresia.diaPago).toBe(31);
  });

  it('al reactivar, el día de pago pasa a ser el del nuevo vencimiento', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(g);
    const socio = await inscribir(g, plan.id, hoy());
    const vence = sumarDias(hoy(), 10);
    await fijar(socio.id, vence, diaDe(vence));
    await g.pedir('POST', `/socios/${socio.id}/congelar`, {
      desde: hoy(),
      motivo: 'Viaje',
    });
    const { id } = await membresiaDe(socio.id);
    await migrador.prisma.membresia.update({
      where: { id },
      data: {
        inicio: fechaADate(sumarDias(hoy(), -20)),
        congeladaDesde: fechaADate(sumarDias(hoy(), -4)),
      },
    });

    await g.pedir('POST', `/socios/${socio.id}/reactivar`);

    const nuevo = sumarDias(vence, 4);
    expect(await estado(socio.id)).toEqual({ vencimiento: nuevo, diaPago: diaDe(nuevo) });
  });

  it('la base rechaza valores imposibles', async () => {
    const g = await gimnasio();
    const crear = (data: object) =>
      migrador.prisma.plan.create({
        data: { gimnasioId: g.id, nombre: 'Malo', precio: 1, duracionDias: 30, ...data },
      });

    await expect(crear({ duracionMeses: 2 })).rejects.toThrow();
    await expect(crear({ visitasSemana: 8 })).rejects.toThrow();
    const plan = await crearPlan(g);
    const socio = await inscribir(g, plan.id, hoy());
    await expect(fijar(socio.id, hoy(), 32)).rejects.toThrow();
  });
});
