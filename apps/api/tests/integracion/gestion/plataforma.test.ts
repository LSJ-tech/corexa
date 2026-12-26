import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type PagoSuscripcion,
  type PlanComercial,
  type ResumenPlataforma,
  type Suscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, crearGimnasioCompleto, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { conectarWhatsapp } from '../../apoyo/whatsapp.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;
let superadminId: string;
let tokenAdmin: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadminId = superadmin.id;
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  tokenAdmin = accessTokenDe(await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();
const dias = (n: number): FechaISO => sumarDias(hoy, n);

const pedir = (
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
  t = token,
) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(t), ...(payload ? { payload } : {}) });

async function crearPlan(
  cambios: Partial<{ nombre: string; precioMensual: number; topeSocios: number | null }> = {},
) {
  const respuesta = await pedir('POST', '/v1/plataforma/planes', {
    nombre: `Plan ${randomUUID().slice(0, 8)}`,
    precioMensual: 30_000,
    topeSocios: 200,
    ...cambios,
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ plan: PlanComercial }>().plan;
}

const datosSuscripcion = (planId: string, cambios: object = {}) => ({
  planId,
  precioMensual: null,
  motivoPrecio: null,
  pruebaHasta: null,
  referidoPorId: null,
  notas: null,
  ...cambios,
});

async function suscribir(gimnasioId: string, planId: string, cambios: object = {}) {
  const respuesta = await pedir(
    'PUT',
    `/v1/plataforma/gimnasios/${gimnasioId}/suscripcion`,
    datosSuscripcion(planId, cambios),
  );
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<{ suscripcion: Suscripcion }>().suscripcion;
}

const datosPago = (cambios: object = {}) => ({
  meses: 1,
  monto: null,
  fechaPago: hoy,
  referencia: 'Transferencia 123',
  documento: null,
  ...cambios,
});

const pagar = (gimnasioId: string, cambios: object = {}) =>
  pedir('POST', `/v1/plataforma/gimnasios/${gimnasioId}/suscripcion/pagos`, datosPago(cambios));

async function pagarBien(gimnasioId: string, cambios: object = {}) {
  const respuesta = await pagar(gimnasioId, cambios);
  expect(respuesta.statusCode, respuesta.body).toBe(201);
  return respuesta.json<{ pago: PagoSuscripcion; suscripcion: Suscripcion }>();
}

/** Mueve el vencimiento a mano (con el rol de migraciones) para probar el tiempo. */
const fijarVigencia = (gimnasioId: string, vigenteHasta: FechaISO | null) =>
  migrador.prisma.suscripcion.update({
    where: { gimnasioId },
    data: { vigenteHasta: vigenteHasta === null ? null : fechaADate(vigenteHasta) },
  });

async function auditoria(gimnasioId: string | null, accion: string) {
  return migrador.prisma.auditoria.findMany({ where: { gimnasioId, accion } });
}

describe('permisos', () => {
  it('solo el superadmin entra a la plataforma', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const base = `/v1/plataforma/gimnasios/${gimnasio.id}`;
    const rutas: ['GET' | 'POST' | 'PUT', string, object | undefined][] = [
      ['GET', '/v1/plataforma/planes', undefined],
      [
        'POST',
        '/v1/plataforma/planes',
        { nombre: 'Plan X', precioMensual: 1000, topeSocios: null },
      ],
      ['GET', '/v1/plataforma/resumen', undefined],
      ['GET', base, undefined],
      ['PUT', `${base}/suscripcion`, datosSuscripcion(randomUUID())],
      ['POST', `${base}/suscripcion/pagos`, datosPago()],
      ['POST', `${base}/suscripcion/suspender`, { motivo: 'Prueba' }],
      ['POST', `${base}/suscripcion/reactivar`, {}],
    ];
    for (const [metodo, url, cuerpo] of rutas) {
      const respuesta = await pedir(metodo, url, cuerpo, tokenAdmin);
      expect(respuesta.statusCode, `${metodo} ${url}`).toBe(403);
      const sinToken = await prueba.app.inject({
        method: metodo,
        url,
        ...(cuerpo ? { payload: cuerpo } : {}),
      });
      expect(sinToken.statusCode, `${metodo} ${url} sin token`).toBe(401);
    }
  });
});

describe('planes comerciales', () => {
  it('crea, lista y edita un plan, y lo deja auditado', async () => {
    const plan = await crearPlan({ nombre: `Estándar ${randomUUID().slice(0, 6)}` });
    expect(plan).toMatchObject({
      precioMensual: 30_000,
      topeSocios: 200,
      activo: true,
      gimnasios: 0,
    });

    const editado = await pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: 35_000,
      topeSocios: null,
      activo: true,
    });
    expect(editado.statusCode).toBe(200);
    expect(editado.json<{ plan: PlanComercial }>().plan).toMatchObject({
      precioMensual: 35_000,
      topeSocios: null,
    });

    const lista = await pedir('GET', '/v1/plataforma/planes');
    expect(lista.json<{ planes: PlanComercial[] }>().planes.map((p) => p.id)).toContain(plan.id);
    const creados = await migrador.prisma.auditoria.findMany({
      where: { entidadId: plan.id },
      orderBy: { creadoEn: 'asc' },
    });
    expect(creados.map((a) => a.accion)).toEqual([
      ACCIONES_AUDITORIA.PLAN_COMERCIAL_CREAR,
      ACCIONES_AUDITORIA.PLAN_COMERCIAL_EDITAR,
    ]);
    expect(creados.every((a) => a.gimnasioId === null)).toBe(true);
  });

  it('rechaza un nombre repetido y precios que no sirven', async () => {
    const plan = await crearPlan();
    const repetido = await pedir('POST', '/v1/plataforma/planes', {
      nombre: plan.nombre,
      precioMensual: 1000,
      topeSocios: null,
    });
    expect(repetido.statusCode).toBe(409);
    for (const precioMensual of [0, -5, 1.5]) {
      const malo = await pedir('POST', '/v1/plataforma/planes', {
        nombre: `Malo ${randomUUID().slice(0, 6)}`,
        precioMensual,
        topeSocios: null,
      });
      expect(malo.statusCode, String(precioMensual)).toBe(400);
    }
  });

  it('cuenta los gimnasios que tienen cada plan', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id);
    const lista = await pedir('GET', '/v1/plataforma/planes');
    const visto = lista.json<{ planes: PlanComercial[] }>().planes.find((p) => p.id === plan.id);
    expect(visto?.gimnasios).toBe(1);
  });
});

describe('suscripción de un gimnasio', () => {
  it('asigna un plan con el precio del plan y sin prueba: queda "sin pago"', async () => {
    const plan = await crearPlan({ precioMensual: 40_000 });
    const gimnasio = await crearGimnasio(migrador.prisma);
    const suscripcion = await suscribir(gimnasio.id, plan.id);
    expect(suscripcion).toMatchObject({
      precioMensual: 40_000,
      motivoPrecio: null,
      estado: 'sin_pago',
      vigenteHasta: null,
      plan: { id: plan.id, nombre: plan.nombre },
    });
    expect(await auditoria(gimnasio.id, ACCIONES_AUDITORIA.SUSCRIPCION_EDITAR)).toHaveLength(1);
  });

  it('una prueba deja al gimnasio "en prueba" hasta el final de su último día', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    const suscripcion = await suscribir(gimnasio.id, plan.id, { pruebaHasta: hoy });
    expect(suscripcion.estado).toBe('en_prueba');
    const vencida = await suscribir(gimnasio.id, plan.id, { pruebaHasta: dias(-1) });
    expect(vencida.estado).toBe('sin_pago');
  });

  it('un precio distinto al del plan exige un motivo', async () => {
    const plan = await crearPlan({ precioMensual: 40_000 });
    const gimnasio = await crearGimnasio(migrador.prisma);
    const sinMotivo = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`,
      datosSuscripcion(plan.id, { precioMensual: 25_000 }),
    );
    expect(sinMotivo.statusCode).toBe(400);
    expect(
      sinMotivo.json<{ error: { detalles: { campo: string }[] } }>().error.detalles[0]?.campo,
    ).toBe('motivoPrecio');
    const conMotivo = await suscribir(gimnasio.id, plan.id, {
      precioMensual: 25_000,
      motivoPrecio: 'Socio fundador',
    });
    expect(conMotivo).toMatchObject({ precioMensual: 25_000, motivoPrecio: 'Socio fundador' });
    // Volver al precio del plan borra el motivo.
    const igual = await suscribir(gimnasio.id, plan.id, {
      precioMensual: 40_000,
      motivoPrecio: 'x',
    });
    expect(igual.motivoPrecio).toBeNull();
  });

  it('no asigna un plan desactivado a un gimnasio nuevo, pero deja el que ya tenía', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id);
    await pedir('PATCH', `/v1/plataforma/planes/${plan.id}`, {
      nombre: plan.nombre,
      precioMensual: plan.precioMensual,
      topeSocios: plan.topeSocios,
      activo: false,
    });
    const otro = await crearGimnasio(migrador.prisma);
    const rechazado = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${otro.id}/suscripcion`,
      datosSuscripcion(plan.id),
    );
    expect(rechazado.statusCode).toBe(400);
    await suscribir(gimnasio.id, plan.id, { notas: 'Sigue con su plan' });
  });

  it('valida el gimnasio que lo recomendó', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    const recomendador = await crearGimnasio(migrador.prisma);
    const aSiMismo = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`,
      datosSuscripcion(plan.id, { referidoPorId: gimnasio.id }),
    );
    expect(aSiMismo.statusCode).toBe(400);
    const inexistente = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`,
      datosSuscripcion(plan.id, { referidoPorId: randomUUID() }),
    );
    expect(inexistente.statusCode).toBe(400);
    const bueno = await suscribir(gimnasio.id, plan.id, { referidoPorId: recomendador.id });
    expect(bueno.referidoPor?.id).toBe(recomendador.id);
  });

  it('un gimnasio o un plan inexistente responde 404', async () => {
    const plan = await crearPlan();
    const sinGimnasio = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${randomUUID()}/suscripcion`,
      datosSuscripcion(plan.id),
    );
    expect(sinGimnasio.statusCode).toBe(404);
    const gimnasio = await crearGimnasio(migrador.prisma);
    const sinPlan = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`,
      datosSuscripcion(randomUUID()),
    );
    expect(sinPlan.statusCode).toBe(404);
  });
});

describe('pagos de la suscripción', () => {
  async function conSuscripcion(cambios: object = {}, precio = 30_000) {
    const plan = await crearPlan({ precioMensual: precio });
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id, cambios);
    return { plan, gimnasio };
  }

  it('el primer pago deja el período pagado y el gimnasio "activa"', async () => {
    // Cobra el día de hoy: el primer pago es de meses completos, no del tramo hasta el día de cobro.
    const { gimnasio } = await conSuscripcion({ diaCobro: diaDe(hoy) }, 30_000);
    const { pago, suscripcion } = await pagarBien(gimnasio.id, { meses: 3 });
    expect(pago).toMatchObject({
      monto: 90_000,
      meses: 3,
      anulado: false,
      vencimientoAnterior: null,
    });
    expect(suscripcion.estado).toBe('activa');
    expect(suscripcion.vigenteHasta).toBe(pago.vigenteHasta);
    expect(suscripcion.diaCobro).not.toBeNull();
    expect(
      await auditoria(gimnasio.id, ACCIONES_AUDITORIA.SUSCRIPCION_PAGO_REGISTRAR),
    ).toHaveLength(1);
  });

  it('pagando a tiempo suma al vencimiento; atrasado, cuenta desde el pago', async () => {
    const { gimnasio } = await conSuscripcion();
    const primero = await pagarBien(gimnasio.id);
    const aTiempo = await pagarBien(gimnasio.id);
    expect(aTiempo.pago.vencimientoAnterior).toBe(primero.pago.vigenteHasta);
    expect(aTiempo.pago.vigenteHasta > primero.pago.vigenteHasta).toBe(true);

    await fijarVigencia(gimnasio.id, dias(-40));
    const atrasado = await pagarBien(gimnasio.id);
    expect(atrasado.pago.vigenteHasta > hoy).toBe(true);
    expect(atrasado.suscripcion.estado).toBe('activa');
  });

  it('con un monto propio guarda ese monto', async () => {
    const { gimnasio } = await conSuscripcion();
    const { pago } = await pagarBien(gimnasio.id, { monto: 27_500, documento: 'Boleta 8812' });
    expect(pago).toMatchObject({ monto: 27_500, documento: 'Boleta 8812' });
  });

  it('repetir el mismo envío responde lo mismo y no registra otro pago', async () => {
    const { gimnasio } = await conSuscripcion();
    const claveEnvio = randomUUID();
    const primero = await pagar(gimnasio.id, { claveEnvio });
    const repetido = await pagar(gimnasio.id, { claveEnvio });
    expect(primero.statusCode).toBe(201);
    expect(repetido.statusCode).toBe(200);
    expect(repetido.json<{ pago: PagoSuscripcion }>().pago.id).toBe(
      primero.json<{ pago: PagoSuscripcion }>().pago.id,
    );
    expect(
      await migrador.prisma.pagoSuscripcion.count({ where: { gimnasioId: gimnasio.id } }),
    ).toBe(1);
  });

  it('rechaza fechas futuras, meses inválidos y un monto desbordado', async () => {
    const { gimnasio } = await conSuscripcion();
    expect((await pagar(gimnasio.id, { fechaPago: dias(1) })).statusCode).toBe(400);
    for (const meses of [0, 25, 1.5]) {
      expect((await pagar(gimnasio.id, { meses })).statusCode, String(meses)).toBe(400);
    }
    const caro = await conSuscripcion({}, 2_000_000_000);
    expect((await pagar(caro.gimnasio.id, { meses: 2 })).statusCode).toBe(400);
  });

  it('sin suscripción no hay a quién registrarle un pago', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    expect((await pagar(gimnasio.id)).statusCode).toBe(404);
  });

  it('anular el último pago devuelve el vencimiento y el día de cobro', async () => {
    const { gimnasio } = await conSuscripcion();
    const primero = await pagarBien(gimnasio.id);
    const segundo = await pagarBien(gimnasio.id);
    const anulado = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${segundo.pago.id}/anular`,
      { motivo: 'Se registró dos veces' },
    );
    expect(anulado.statusCode, anulado.body).toBe(200);
    expect(anulado.json<{ suscripcion: Suscripcion }>().suscripcion.vigenteHasta).toBe(
      primero.pago.vigenteHasta,
    );
    const detalle = await pedir('GET', `/v1/plataforma/gimnasios/${gimnasio.id}`);
    const pagos = detalle.json<{ pagos: PagoSuscripcion[] }>().pagos;
    expect(pagos.find((p) => p.id === segundo.pago.id)).toMatchObject({
      anulado: true,
      motivoAnulacion: 'Se registró dos veces',
    });
  });

  it('solo se anula el último pago, una vez, y con motivo', async () => {
    const { gimnasio } = await conSuscripcion();
    const primero = await pagarBien(gimnasio.id);
    const segundo = await pagarBien(gimnasio.id);
    const anular = (pagoId: string, cuerpo: object = { motivo: 'Error de digitación' }) =>
      pedir(
        'POST',
        `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${pagoId}/anular`,
        cuerpo,
      );
    expect((await anular(primero.pago.id)).statusCode).toBe(409);
    expect((await anular(segundo.pago.id, { motivo: '' })).statusCode).toBe(400);
    expect((await anular(segundo.pago.id)).statusCode).toBe(200);
    expect((await anular(segundo.pago.id)).statusCode).toBe(409);
    expect((await anular(primero.pago.id)).statusCode).toBe(200);
    expect((await anular(randomUUID())).statusCode).toBe(404);
  });

  it('no se anula un pago si la suscripción cambió después', async () => {
    const { gimnasio } = await conSuscripcion();
    const { pago } = await pagarBien(gimnasio.id);
    await fijarVigencia(gimnasio.id, dias(500));
    const respuesta = await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos/${pago.id}/anular`,
      { motivo: 'Prueba' },
    );
    expect(respuesta.statusCode).toBe(409);
  });

  it('dos pagos simultáneos no se pisan: el segundo suma al primero', async () => {
    const { gimnasio } = await conSuscripcion();
    const [a, b] = await Promise.all([pagar(gimnasio.id), pagar(gimnasio.id)]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const pagos = await migrador.prisma.pagoSuscripcion.findMany({
      where: { gimnasioId: gimnasio.id },
      orderBy: { vigenteHasta: 'asc' },
    });
    expect(pagos).toHaveLength(2);
    expect(pagos[1]?.vencimientoAnterior?.getTime()).toBe(pagos[0]?.vigenteHasta.getTime());
  });
});

describe('suspender, cancelar y reactivar', () => {
  async function gimnasioConAdmin() {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    const plan = await crearPlan();
    await suscribir(gimnasio.id, plan.id);
    await pagarBien(gimnasio.id);
    return { gimnasio, usuario };
  }
  const accion = (id: string, nombre: string, cuerpo: object = { motivo: 'No pagó' }) =>
    pedir('POST', `/v1/plataforma/gimnasios/${id}/suscripcion/${nombre}`, cuerpo);

  it('suspender cierra el acceso del gimnasio y sus sesiones; reactivar lo devuelve', async () => {
    const { gimnasio, usuario } = await gimnasioConAdmin();
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(200);

    const suspendida = await accion(gimnasio.id, 'suspender');
    expect(suspendida.statusCode, suspendida.body).toBe(200);
    expect(suspendida.json<{ suscripcion: Suscripcion }>().suscripcion).toMatchObject({
      estado: 'suspendida',
      motivoSuspension: 'No pagó',
    });
    expect(
      (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: gimnasio.id } })).activo,
    ).toBe(false);
    expect((await login(prueba.app, usuario.email)).statusCode).not.toBe(200);
    expect((await accion(gimnasio.id, 'suspender')).statusCode).toBe(409);

    const reactivada = await accion(gimnasio.id, 'reactivar', {});
    expect(reactivada.json<{ suscripcion: Suscripcion }>().suscripcion.estado).toBe('activa');
    expect(
      (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: gimnasio.id } })).activo,
    ).toBe(true);
    expect((await login(prueba.app, usuario.email)).statusCode).toBe(200);
    expect((await accion(gimnasio.id, 'reactivar', {})).statusCode).toBe(409);
    for (const a of [
      ACCIONES_AUDITORIA.SUSCRIPCION_SUSPENDER,
      ACCIONES_AUDITORIA.SUSCRIPCION_REACTIVAR,
    ]) {
      expect(await auditoria(gimnasio.id, a)).toHaveLength(1);
    }
  });

  it('un gimnasio suspendido puede pagar, pero sigue suspendido hasta que lo reactives', async () => {
    const { gimnasio } = await gimnasioConAdmin();
    await accion(gimnasio.id, 'suspender');
    const { suscripcion } = await pagarBien(gimnasio.id);
    expect(suscripcion.estado).toBe('suspendida');
  });

  it('cancelar cierra el acceso, impide pagos y cambios, y se puede revertir', async () => {
    const { gimnasio } = await gimnasioConAdmin();
    const plan = await crearPlan();
    const cancelada = await accion(gimnasio.id, 'cancelar', { motivo: 'Cerró el gimnasio' });
    expect(cancelada.json<{ suscripcion: Suscripcion }>().suscripcion.estado).toBe('cancelada');
    expect((await pagar(gimnasio.id)).statusCode).toBe(409);
    expect(
      (
        await pedir(
          'PUT',
          `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`,
          datosSuscripcion(plan.id),
        )
      ).statusCode,
    ).toBe(409);
    expect((await accion(gimnasio.id, 'cancelar')).statusCode).toBe(409);
    expect((await accion(gimnasio.id, 'reactivar', {})).statusCode).toBe(200);
  });

  it('exige un motivo y una suscripción existente', async () => {
    const { gimnasio } = await gimnasioConAdmin();
    expect((await accion(gimnasio.id, 'suspender', { motivo: '' })).statusCode).toBe(400);
    const sin = await crearGimnasio(migrador.prisma);
    expect((await accion(sin.id, 'suspender')).statusCode).toBe(404);
  });
});

describe('panel de la plataforma', () => {
  const resumen = async () =>
    (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>();

  it('suma lo recurrente, lo que falta por cobrar y lo atrasado', async () => {
    const antes = (await resumen()).totales;
    const plan = await crearPlan({ precioMensual: 50_000 });
    const gimnasioA = await crearGimnasio(migrador.prisma);
    const gimnasioB = await crearGimnasio(migrador.prisma);
    const gimnasioC = await crearGimnasio(migrador.prisma);
    for (const g of [gimnasioA, gimnasioB, gimnasioC]) await suscribir(g.id, plan.id);
    await pagarBien(gimnasioA.id); // activa, vence en un mes
    await pagarBien(gimnasioB.id);
    await fijarVigencia(gimnasioB.id, hoy); // vence hoy: por cobrar este mes
    await pagarBien(gimnasioC.id);
    await fijarVigencia(gimnasioC.id, dias(-3)); // vencida

    const despues = (await resumen()).totales;
    expect(despues.recurrenteMensual - antes.recurrenteMensual).toBe(150_000);
    expect(
      despues.porCobrarEsteMes.cantidad - antes.porCobrarEsteMes.cantidad,
    ).toBeGreaterThanOrEqual(1);
    expect(despues.porCobrarEsteMes.monto - antes.porCobrarEsteMes.monto).toBeGreaterThanOrEqual(
      50_000,
    );
    expect(despues.atrasadas.cantidad - antes.atrasadas.cantidad).toBe(1);
    expect(despues.atrasadas.monto - antes.atrasadas.monto).toBe(50_000);
  });

  it('un gimnasio desactivado no cuenta en lo recurrente', async () => {
    const plan = await crearPlan({ precioMensual: 20_000 });
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id);
    await pagarBien(gimnasio.id);
    const antes = (await resumen()).totales.recurrenteMensual;
    await migrador.prisma.gimnasio.update({ where: { id: gimnasio.id }, data: { activo: false } });
    expect(antes - (await resumen()).totales.recurrenteMensual).toBe(20_000);
  });

  it('cada fila trae suscripción, uso en cantidades, pasos y alertas', async () => {
    const plan = await crearPlan({ topeSocios: 10 });
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id);
    const sinPlan = await crearGimnasio(migrador.prisma);
    const datos = await resumen();
    const fila = datos.filas.find((f) => f.gimnasio.id === gimnasio.id);
    expect(fila).toBeDefined();
    expect(fila?.suscripcion?.estado).toBe('sin_pago');
    expect(fila?.pasos).toHaveLength(6);
    expect(fila?.uso).toMatchObject({ sociosTotal: 0, pagos: 0, ultimoPago: null });
    expect(fila?.alertas.map((a) => a.clave)).toContain('sin_pago');
    const filaSinPlan = datos.filas.find((f) => f.gimnasio.id === sinPlan.id);
    expect(filaSinPlan?.suscripcion).toBeNull();
    expect(filaSinPlan?.alertas.map((a) => a.clave)).toContain('sin_suscripcion');
  });

  it('el uso cuenta socios y pagos sin entregar datos de las personas ni montos', async () => {
    const completo = await crearGimnasioCompleto(migrador.prisma);
    const datos = await resumen();
    const fila = datos.filas.find((f) => f.gimnasio.id === completo.gimnasio.id);
    expect(fila?.uso.sociosTotal).toBeGreaterThanOrEqual(1);
    const texto = JSON.stringify(fila);
    expect(texto).not.toContain(completo.socio.rut);
    expect(texto).not.toContain(completo.socio.apellido);
  });

  it('los gimnasios que piden más atención van primero', async () => {
    const plan = await crearPlan();
    const sano = await crearGimnasio(migrador.prisma, 'AAA sano');
    const moroso = await crearGimnasio(migrador.prisma, 'ZZZ atrasado');
    await suscribir(sano.id, plan.id);
    await pagarBien(sano.id);
    await suscribir(moroso.id, plan.id);
    await pagarBien(moroso.id);
    await fijarVigencia(moroso.id, dias(-20));
    const filas = (await resumen()).filas;
    const posicion = (id: string) => filas.findIndex((f) => f.gimnasio.id === id);
    expect(posicion(moroso.id)).toBeLessThan(posicion(sano.id));
    expect(filas[posicion(moroso.id)]?.alertas[0]?.clave).toBe('suspender');
  });
});

describe('detalle de un gimnasio', () => {
  it('trae el administrador, los pagos y a quién recomendó', async () => {
    const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    const recomendado = await crearGimnasio(migrador.prisma, 'Gimnasio recomendado');
    const plan = await crearPlan();
    await suscribir(gimnasio.id, plan.id);
    await suscribir(recomendado.id, plan.id, { referidoPorId: gimnasio.id });
    const { pago } = await pagarBien(gimnasio.id);
    const respuesta = await pedir('GET', `/v1/plataforma/gimnasios/${gimnasio.id}`);
    expect(respuesta.statusCode).toBe(200);
    const detalle = respuesta.json<{
      fila: { suscripcion: Suscripcion };
      administrador: { email: string };
      pagos: PagoSuscripcion[];
      referidos: { id: string; nombre: string }[];
    }>();
    expect(detalle.administrador.email).toBe(usuario.email);
    expect(detalle.pagos.map((p) => p.id)).toEqual([pago.id]);
    expect(detalle.referidos).toEqual([{ id: recomendado.id, nombre: 'Gimnasio recomendado' }]);
    expect((await pedir('GET', `/v1/plataforma/gimnasios/${randomUUID()}`)).statusCode).toBe(404);
  });
});

describe('el WhatsApp en el detalle de un gimnasio', () => {
  interface Detalle {
    whatsapp: { conectado: boolean; encendido: boolean; problema: string | null };
  }
  const detalleDe = async (gimnasioId: string) => {
    const respuesta = await pedir('GET', `/v1/plataforma/gimnasios/${gimnasioId}`);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    return { cuerpo: respuesta.body, ...respuesta.json<Detalle>() };
  };

  it('dice si está conectado y encendido y el problema, sin número ni claves', async () => {
    const { gimnasio } = await crearGimnasioCompleto(migrador.prisma);
    const { cuenta } = await conectarWhatsapp(migrador.prisma, gimnasio.id);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { id: cuenta.id },
      data: { problema: 'pago' },
    });

    const detalle = await detalleDe(gimnasio.id);

    expect(detalle.whatsapp).toEqual({ conectado: true, encendido: true, problema: 'pago' });
    const privados = [
      cuenta.numeroVisible,
      cuenta.wabaId,
      cuenta.phoneNumberId,
      cuenta.tokenCifrado,
    ];
    for (const privado of privados) {
      expect(privado).toBeTruthy();
      expect(detalle.cuerpo).not.toContain(privado);
    }
  });

  it('cada gimnasio muestra lo suyo: sin cuenta o desconectado no está conectado', async () => {
    const conectado = await crearGimnasioCompleto(migrador.prisma);
    await conectarWhatsapp(migrador.prisma, conectado.gimnasio.id);
    const sinCuenta = await crearGimnasioCompleto(migrador.prisma);
    const desconectado = await crearGimnasioCompleto(migrador.prisma);
    await conectarWhatsapp(migrador.prisma, desconectado.gimnasio.id);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: desconectado.gimnasio.id },
      data: { encendida: false, desconectadaEn: new Date() },
    });
    const apagado = { conectado: false, encendido: false, problema: null };

    expect((await detalleDe(sinCuenta.gimnasio.id)).whatsapp).toEqual(apagado);
    expect((await detalleDe(desconectado.gimnasio.id)).whatsapp).toEqual(apagado);
    expect((await detalleDe(conectado.gimnasio.id)).whatsapp).toEqual({
      conectado: true,
      encendido: true,
      problema: null,
    });
  });

  it('el administrador de un gimnasio no puede pedirlo', async () => {
    const { gimnasio } = await crearGimnasioCompleto(migrador.prisma);
    const url = `/v1/plataforma/gimnasios/${gimnasio.id}`;

    expect((await pedir('GET', url, undefined, tokenAdmin)).statusCode).toBe(403);
  });
});

describe('eliminar un gimnasio', () => {
  it('con pagos a la plataforma no se elimina: sus pagos quedan registrados', async () => {
    const plan = await crearPlan();
    const { gimnasio } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    await suscribir(gimnasio.id, plan.id);
    await pagarBien(gimnasio.id);
    const respuesta = await pedir('DELETE', `/v1/gimnasios/${gimnasio.id}`);
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toContain(
      'pagos quedan',
    );
    expect(await migrador.prisma.gimnasio.count({ where: { id: gimnasio.id } })).toBe(1);
  });

  it('sin pagos se elimina con su suscripción y se quita de los referidos', async () => {
    const plan = await crearPlan();
    const recomendador = await crearGimnasio(migrador.prisma);
    const { gimnasio } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
    const otro = await crearGimnasio(migrador.prisma);
    await suscribir(recomendador.id, plan.id);
    await suscribir(gimnasio.id, plan.id);
    await suscribir(otro.id, plan.id, { referidoPorId: gimnasio.id });
    const respuesta = await pedir('DELETE', `/v1/gimnasios/${gimnasio.id}`);
    expect(respuesta.statusCode, respuesta.body).toBe(204);
    expect(await migrador.prisma.suscripcion.count({ where: { gimnasioId: gimnasio.id } })).toBe(0);
    expect(
      (await migrador.prisma.suscripcion.findUniqueOrThrow({ where: { gimnasioId: otro.id } }))
        .referidoPorId,
    ).toBeNull();
  });
});

describe('el superadmin queda en la auditoría', () => {
  it('registra quién hizo cada cambio comercial', async () => {
    const plan = await crearPlan();
    const gimnasio = await crearGimnasio(migrador.prisma);
    await suscribir(gimnasio.id, plan.id);
    await pagarBien(gimnasio.id);
    const eventos = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: gimnasio.id },
    });
    expect(eventos.length).toBeGreaterThanOrEqual(2);
    expect(eventos.every((e) => e.usuarioId === superadminId)).toBe(true);
  });
});
