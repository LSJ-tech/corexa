import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  vencimientoInicial,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  alinearMembresia,
  debeReinscribir,
  revisarSuscripciones,
  sincronizarPendientes,
} from '../../../src/modules/cobro-automatico/alinear.js';
import { cancelarTodasDelGimnasio } from '../../../src/modules/cobro-automatico/cancelacion.js';
import {
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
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
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { canalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * Las suscripciones de cobro automático siguen los cambios de la membresía (congelar, precio, plan,
 * pagos anulados, socio inactivo, plan comercial del gimnasio). Mercado Pago no mueve la fecha del
 * próximo cargo: lo que cambia el vencimiento cancela la suscripción. Todo contra el proveedor
 * simulado, y cada caso mira también cómo quedó allá después de sincronizar.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;
let tokenSuperadmin: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  tokenSuperadmin = accessTokenDe(
    await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

const PRECIO = 25_000;
const hoy = () => hoyEnChile();

const dependencias = (fallas: unknown[] = []): DependenciasSincronizacion => ({
  prisma: app.prisma,
  proveedor: prueba.pagos,
  config: prueba.config,
  ahora: new Date(),
  alFallar: (error) => fallas.push(error),
});

interface Opciones {
  /** Días que faltan para el vencimiento (el próximo cargo). */
  vencimientoEnDias?: number;
  precioEspecial?: number;
  funciones?: string[];
}

/** Un gimnasio con plan Pro, cuenta conectada, un plan mensual y un administrador con sesión. */
async function gimnasio(opciones: Opciones = {}) {
  const { gimnasio: g, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const comercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: opciones.funciones ?? ['cobro_en_linea', 'cobro_automatico'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: g.id, planId: comercial.id, precioMensual: 30_000 },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, g.id, {
    encendido: true,
    vendedorId: prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      automaticoEncendido: true,
    },
  });
  const plan = await crearPlanMensual(g.id, PRECIO);
  const token = accessTokenDe(await login(prueba.app, admin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  return { gimnasio: g, admin, plan, token, opciones };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

function crearPlanMensual(gimnasioId: string, precio: number) {
  return migrador.prisma.plan.create({
    data: {
      gimnasioId,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
}

/** Un socio con su membresía mensual al día y una suscripción de cobro activa también en el fake. */
async function socioConSuscripcion(g: Gimnasio, opciones: Opciones = {}) {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: socio.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  const dia = sumarDias(hoy(), opciones.vencimientoEnDias ?? 30);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento: fechaADate(dia),
      diaPago: diaDe(dia),
      ...(opciones.precioEspecial === undefined
        ? {}
        : { precioEspecial: opciones.precioEspecial, motivoPrecioEspecial: 'Convenio' }),
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
  const monto = opciones.precioEspecial ?? PRECIO;
  const fila = await crearSuscripcionCobro(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    membresiaId: membresia.id,
    enlaceId: enlace.id,
    monto,
    correoPagador: 'socio@ejemplo.cl',
  });
  await migrador.prisma.suscripcionCobro.update({
    where: { id: fila.id },
    data: { proximoCargo: fechaADate(dia), desalineada: true },
  });
  // La crea en el fake, el socio la autoriza y Corexa la ve activa.
  await sincronizarSuscripcion(dependencias(), g.gimnasio.id, fila.id);
  const creada = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
    where: { id: fila.id },
  });
  const proveedorId = creada.proveedorSuscripcionId;
  if (proveedorId === null) throw new Error('No se creó la suscripción en el proveedor.');
  prueba.pagos.autorizar(proveedorId);
  await migrador.prisma.suscripcionCobro.update({
    where: { id: fila.id },
    data: { estado: 'activa', desalineada: false },
  });
  return { socio, membresia, enlace, id: fila.id, proveedorId, dia, monto };
}
type Socio = Awaited<ReturnType<typeof socioConSuscripcion>>;

const pedir = (
  metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  token: string,
  payload?: object,
) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });

const fila = (id: string) => migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });

const enElFake = (s: Socio) => prueba.pagos.suscripciones.get(s.proveedorId);

const auditoria = (gimnasioId: string, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId, accion }, orderBy: { id: 'asc' } });

describe('congelar y reactivar', () => {
  it('congelar cancela la suscripción (no se puede mover la fecha) y reactivar deja la reinscripción pendiente', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    const congelar = await pedir('POST', `/v1/socios/${s.socio.id}/congelar`, g.token, {
      desde: hoy(),
      motivo: 'Viaje',
    });
    expect(congelar.statusCode, congelar.body).toBe(200);

    // Cancelada, y la sincronización de la ruta ya la canceló en Mercado Pago.
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'congelar',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
    const cancelaciones = await auditoria(
      g.gimnasio.id,
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    );
    expect(cancelaciones.map((a) => a.datos)).toEqual([{ motivo: 'congelar' }]);

    // Antes de reactivar no hay nada que pedir; al reactivar sí.
    const preguntar = () =>
      enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
        debeReinscribir(tx, s.membresia.id),
      );
    expect(await preguntar()).toBe(true);
    const reactivar = await pedir('POST', `/v1/socios/${s.socio.id}/reactivar`, g.token);
    expect(reactivar.statusCode, reactivar.body).toBe(200);
    // Nada que reanudar: sigue la misma fila cancelada y no se creó otra.
    expect(
      await migrador.prisma.suscripcionCobro.count({ where: { membresiaId: s.membresia.id } }),
    ).toBe(1);
    expect(await preguntar()).toBe(true);
  });

  it('reactivar sin una suscripción cancelada por congelar no pide reinscribirse', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'cancelada', motivoCancelacion: 'socio' },
    });
    const resultado = await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'reactivar', new Date()),
    );
    expect(resultado.reinscribir).toBe(false);
  });

  it('con Mercado Pago caído el congelamiento se guarda, la fila queda desalineada y la tarea la cancela después', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    prueba.pagos.fallarSiguiente(true);
    const congelar = await pedir('POST', `/v1/socios/${s.socio.id}/congelar`, g.token, {
      desde: hoy(),
      motivo: 'Viaje',
    });
    expect(congelar.statusCode, congelar.body).toBe(200);

    const membresia = await migrador.prisma.membresia.findUniqueOrThrow({
      where: { id: s.membresia.id },
    });
    expect(membresia.estado).toBe('congelada');
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(enElFake(s)?.estado).toBe('activa');

    // La tarea (aquí, la misma función) la lleva a Mercado Pago.
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect((await fila(s.id)).desalineada).toBe(false);
  });
});

describe('pagos', () => {
  it('anular el último pago mueve el vencimiento atrás y cancela con motivo reinscribir', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const anterior = sumarDias(hoy(), 0);
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: s.membresia.id,
        monto: PRECIO,
        medio: 'efectivo',
        fechaPago: fechaADate(hoy()),
        registradoPorId: g.admin.id,
        vencimientoAnterior: fechaADate(anterior),
        vencimientoNuevo: fechaADate(s.dia),
      },
    });

    const respuesta = await pedir('POST', `/v1/pagos/${pago.id}/anular`, g.token, {
      motivo: 'Se cobró por error',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);

    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'reinscribir',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('un pago normal en recepción no toca la suscripción', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const respuesta = await pedir('POST', `/v1/socios/${s.socio.id}/pagos`, g.token, {
      monto: PRECIO,
      medio: 'efectivo',
      fechaPago: hoy(),
      referencia: null,
      periodos: 1,
      vencimientoEsperado: sumarMesesConDia(s.dia, 1, diaDe(s.dia)),
      confirmarPagoRepetido: true,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    expect(await fila(s.id)).toMatchObject({ estado: 'activa', desalineada: false });
    expect(enElFake(s)?.estado).toBe('activa');
  });
});

describe('precio', () => {
  const cambiarEspecial = (g: Gimnasio, s: Socio, monto: number) =>
    pedir('PUT', `/v1/socios/${s.socio.id}/precio-especial`, g.token, {
      monto,
      motivo: 'Convenio',
    });

  it('bajar el precio cambia el monto ya, también en Mercado Pago', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    expect((await cambiarEspecial(g, s, 20_000)).statusCode).toBe(200);

    expect(await fila(s.id)).toMatchObject({
      monto: 20_000,
      montoNuevo: null,
      rigeDesde: null,
      desalineada: false,
    });
    expect(enElFake(s)?.monto).toBe(20_000);
    const cambios = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO);
    expect(cambios.map((a) => a.datos)).toEqual([
      { antes: PRECIO, despues: 20_000, rigeDesde: null },
    ]);
  });

  it('subirlo 2 días antes del cargo deja rige_desde en el periodo siguiente, y rige cuando el cargo llega allá', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 2 });
    expect((await cambiarEspecial(g, s, 30_000)).statusCode).toBe(200);

    // El cargo de dentro de 2 días sale con el monto de siempre.
    const siguiente = sumarMesesConDia(s.dia, 1, diaDe(s.dia));
    expect(await fila(s.id)).toMatchObject({
      monto: PRECIO,
      montoNuevo: 30_000,
      rigeDesde: fechaADate(siguiente),
      desalineada: false,
    });
    expect(enElFake(s)?.monto).toBe(PRECIO);
    const cambios = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO);
    expect(cambios.map((a) => a.datos)).toEqual([
      { antes: PRECIO, despues: 30_000, rigeDesde: siguiente },
    ]);

    // Sincronizar de nuevo antes de la fecha no cambia nada.
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect(enElFake(s)?.monto).toBe(PRECIO);

    // Se aplicó el cargo (la etapa de cargos adelanta el próximo cobro): ahora sí rige.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proximoCargo: fechaADate(siguiente) },
    });
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
      desalineada: false,
    });
    expect(enElFake(s)?.monto).toBe(30_000);
  });

  it('con más de 7 días de aviso el primer cargo ya lleva el monto nuevo, y Mercado Pago lo recibe de inmediato', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 20 });
    expect((await cambiarEspecial(g, s, 30_000)).statusCode).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
      desalineada: false,
    });
    expect(enElFake(s)?.monto).toBe(30_000);
  });

  it('volver al precio de ahora borra la subida anotada', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 2 });
    await cambiarEspecial(g, s, 30_000);
    expect((await fila(s.id)).montoNuevo).toBe(30_000);
    expect((await cambiarEspecial(g, s, PRECIO)).statusCode).toBe(200);
    expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: null, rigeDesde: null });
  });

  it('por debajo del mínimo de Mercado Pago cancela con motivo monto_minimo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    expect((await cambiarEspecial(g, s, 900)).statusCode).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'monto_minimo',
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('editar el precio de un plan alcanza a todas sus suscripciones', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const b = await socioConSuscripcion(g);
    const respuesta = await pedir('PUT', `/v1/planes/${g.plan.id}`, g.token, {
      nombre: g.plan.nombre,
      precio: 20_000,
      duracionDias: 30,
      duracionMeses: 1,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    for (const s of [a, b]) {
      expect(await fila(s.id)).toMatchObject({ monto: 20_000, desalineada: false });
      expect(enElFake(s)?.monto).toBe(20_000);
    }
  });

  it('un plan que deja de ser por meses cancela sus suscripciones, y uno con otra duración las pone a reinscribir', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const sinMeses = await pedir('PUT', `/v1/planes/${g.plan.id}`, g.token, {
      nombre: g.plan.nombre,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: null,
    });
    expect(sinMeses.statusCode, sinMeses.body).toBe(200);
    expect(await fila(a.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'plan_sin_meses',
    });
    expect(enElFake(a)?.estado).toBe('cancelada');

    const h = await gimnasio();
    const b = await socioConSuscripcion(h);
    const trimestral = await pedir('PUT', `/v1/planes/${h.plan.id}`, h.token, {
      nombre: h.plan.nombre,
      precio: PRECIO,
      duracionDias: 90,
      duracionMeses: 3,
    });
    expect(trimestral.statusCode, trimestral.body).toBe(200);
    expect(await fila(b.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'reinscribir',
    });
    expect(enElFake(b)?.estado).toBe('cancelada');
  });
});

describe('cambiar el plan del socio', () => {
  const cambiar = (g: Gimnasio, s: Socio, planId: string, inicio: string, vence: string) =>
    pedir('PUT', `/v1/socios/${s.socio.id}/membresia`, g.token, {
      planId,
      inicio,
      vencimientoEsperado: vence,
    });

  it('otro plan cancela con motivo cambio_plan', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const otro = await crearPlanMensual(g.gimnasio.id, 30_000);
    const m = await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: s.membresia.id } });
    const respuesta = await cambiar(g, s, otro.id, dateAFecha(m.inicio), dateAFecha(m.vencimiento));
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'cambio_plan',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('el mismo plan con otro inicio mueve el vencimiento y cancela para reinscribir', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const inicio = sumarDias(hoy(), -5);
    const vence = vencimientoInicial(inicio, { duracionDias: 30, duracionMeses: 1 });
    const respuesta = await cambiar(g, s, g.plan.id, inicio, vence);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'reinscribir',
    });
  });
});

describe('socio y gimnasio', () => {
  it('desactivar al socio cancela su suscripción', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const datos = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: s.socio.id } });
    const respuesta = await pedir('PUT', `/v1/socios/${s.socio.id}`, g.token, {
      rut: datos.rut,
      nombre: datos.nombre,
      apellido: datos.apellido,
      telefono: datos.telefono,
      email: null,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      activo: false,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'socio_inactivo',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('el superadmin pasa el gimnasio a un plan sin cobro automático y se cancelan todas', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const b = await socioConSuscripcion(g);
    const basico = await migrador.prisma.planComercial.create({
      data: { nombre: `Básico ${randomUUID().slice(0, 8)}`, precioMensual: 15_000, funciones: [] },
    });
    const respuesta = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${g.gimnasio.id}/suscripcion`,
      tokenSuperadmin,
      {
        planId: basico.id,
        precioMensual: null,
        motivoPrecio: null,
        pruebaHasta: null,
        referidoPorId: null,
        notas: null,
      },
    );
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    for (const s of [a, b]) {
      expect(await fila(s.id)).toMatchObject({
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
        desalineada: false,
      });
      expect(enElFake(s)?.estado).toBe('cancelada');
    }
  });

  it('cambiar a otro plan que sí lo trae no cancela nada', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const pro = await migrador.prisma.planComercial.create({
      data: {
        nombre: `Pro ${randomUUID().slice(0, 8)}`,
        precioMensual: 40_000,
        funciones: ['cobro_en_linea', 'cobro_automatico'],
      },
    });
    const respuesta = await pedir(
      'PUT',
      `/v1/plataforma/gimnasios/${g.gimnasio.id}/suscripcion`,
      tokenSuperadmin,
      {
        planId: pro.id,
        precioMensual: null,
        motivoPrecio: null,
        pruebaHasta: null,
        referidoPorId: null,
        notas: null,
      },
    );
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect((await fila(a.id)).estado).toBe('activa');
  });

  it('apagar el interruptor del cobro automático cancela todas', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const b = await socioConSuscripcion(g);
    const respuesta = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
      encendido: false,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(respuesta.json()).toMatchObject({ encendido: false });
    for (const s of [a, b]) {
      expect(await fila(s.id)).toMatchObject({
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
        desalineada: false,
      });
      expect(enElFake(s)?.estado).toBe('cancelada');
    }
  });
});

describe('soltar la cuenta de Mercado Pago', () => {
  it('apagar el cobro en línea o desconectar con suscripciones activas da 409', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    const apagar = await pedir('PUT', '/v1/cobro-en-linea/encendido', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode).toBe(409);
    expect(apagar.json<{ error: { mensaje: string } }>().error.mensaje).toContain(
      'Primero apaga el cobro automático',
    );
    const desconectar = await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token);
    expect(desconectar.statusCode).toBe(409);
    expect(desconectar.json<{ error: { mensaje: string } }>().error.mensaje).toContain(
      'Primero apaga el cobro automático',
    );
    // Nada cambió.
    const cuenta = await migrador.prisma.cuentaCobro.findUniqueOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(cuenta).toMatchObject({ encendido: true, automaticoEncendido: true });
    expect((await fila(s.id)).estado).toBe('activa');
  });

  it('con la suscripción pausada también da 409, y después de apagar el automático se puede desconectar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'pausada' },
    });
    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(409);

    expect(
      (await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, { encendido: false }))
        .statusCode,
    ).toBe(200);
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
  });

  it('si la cancelación todavía no llegó a Mercado Pago, desconectar sigue dando 409', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    prueba.pagos.fallarSiguiente(true);
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(enElFake(s)?.estado).toBe('activa');

    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(409);
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
  });
});

describe('sincronizarPendientes y la tarea programada', () => {
  it('una falla del proveedor deja la fila desalineada y las demás se siguen sincronizando', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const b = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      cancelarTodasDelGimnasio(tx, 'gimnasio'),
    );
    prueba.pagos.fallarSiguiente(true);
    const fallas: unknown[] = [];
    expect(await sincronizarPendientes(dependencias(fallas), g.gimnasio.id)).toBe(1);
    expect(fallas).toHaveLength(1);
    const estados = [enElFake(a)?.estado, enElFake(b)?.estado].sort();
    expect(estados).toEqual(['activa', 'cancelada']);
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(enElFake(a)?.estado).toBe('cancelada');
    expect(enElFake(b)?.estado).toBe('cancelada');
  });

  it('una cancelada que nunca existió en Mercado Pago queda alineada sin llamar a nadie', async () => {
    const g = await gimnasio();
    const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
    const sin = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
    });
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, membresia.id, 'cancelar', new Date(), 'socio_inactivo'),
    );
    prueba.pagos.fallarSiguiente(true);
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect(await fila(sin.id)).toMatchObject({ estado: 'cancelada', desalineada: false });
    // La falla programada no se gastó: no hubo llamada.
    await expect(prueba.pagos.consultarSuscripcion('t', 'no-existe')).rejects.toThrow();
  });

  it('la tarea sincroniza lo desalineado de cada gimnasio y activa las inscripciones que el aviso no trajo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    // Una cancelación que quedó pendiente.
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'congelar', new Date()),
    );
    // Una inscripción pendiente que el socio ya autorizó en Mercado Pago.
    const h = await gimnasio();
    const p = await socioConSuscripcion(h);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: p.id },
      data: { estado: 'pendiente' },
    });

    // La tarea recorre todos los gimnasios de la base: las filas desalineadas de otros tests
    // (con ids de proveedor que este fake también usa) se dejan fuera para no mezclarlas.
    await migrador.prisma.suscripcionCobro.updateMany({
      where: { desalineada: true, gimnasioId: { notIn: [g.gimnasio.id, h.gimnasio.id] } },
      data: { desalineada: false },
    });
    const resultado = await ejecutarRecordatorios({
      prisma: app.prisma,
      canales: canalesFake(),
      ahora: new Date(),
      bloquear: () => app.intentarBloqueo('prueba:alinear'),
      pagos: { proveedor: prueba.pagos, config: prueba.config },
    });
    expect(resultado.resumen.suscripcionesAlineadas).toBeGreaterThanOrEqual(1);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: false });
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect((await fila(p.id)).estado).toBe('activa');
  });

  it('revisarSuscripciones no se rompe con un gimnasio sin cuenta ni suscripciones', async () => {
    const g = await gimnasio();
    expect(await revisarSuscripciones(dependencias(), g.gimnasio.id)).toEqual({
      pendientes: 0,
      alineadas: 0,
    });
  });
});

describe('aislamiento', () => {
  it('cancelar todas las del gimnasio no toca las de otro', async () => {
    const a = await gimnasio();
    const b = await gimnasio();
    const sa = await socioConSuscripcion(a);
    const sb = await socioConSuscripcion(b);
    await enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), (tx) =>
      cancelarTodasDelGimnasio(tx, 'gimnasio'),
    );
    expect((await fila(sa.id)).estado).toBe('cancelada');
    expect((await fila(sb.id)).estado).toBe('activa');
  });
});
