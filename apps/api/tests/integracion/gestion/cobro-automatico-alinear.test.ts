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
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  alinearMembresia,
  debeReinscribir,
  promoverMontoNuevo,
  revisarSuscripciones,
  sincronizarPendientes,
} from '../../../src/modules/cobro-automatico/alinear.js';
import { cancelarTodasDelGimnasio } from '../../../src/modules/cobro-automatico/cancelacion.js';
import {
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
import { ErrorProveedorPagos } from '../../../src/modules/cobro-en-linea/proveedor.js';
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
  /** La deja creada en Mercado Pago pero sin que el socio la autorice (sigue `pendiente`). */
  sinAutorizar?: boolean;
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
  if (opciones.sinAutorizar !== true) {
    prueba.pagos.autorizar(proveedorId);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: fila.id },
      data: { estado: 'activa', desalineada: false },
    });
  }
  return { socio, membresia, enlace, id: fila.id, proveedorId, dia, monto };
}
type Socio = Awaited<ReturnType<typeof socioConSuscripcion>>;

/** La solicitud y, ya respondida, la sincronización en segundo plano que dejó lanzada. */
const pedir = async (
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  token: string,
  payload?: object,
) => {
  const respuesta = await prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
};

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

  it('cambiar el vencimiento cancela la suscripción para volver a inscribirse', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 10 });

    const cambio = await pedir('PUT', `/v1/socios/${s.socio.id}/vencimiento`, g.token, {
      ajuste: { tipo: 'fecha', vencimiento: sumarDias(s.dia, 5) },
      vencimientoEsperado: s.dia,
      motivo: 'Cierre del gimnasio',
    });
    expect(cambio.statusCode, cambio.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'reinscribir',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('congelar sincroniza solo lo que tocó y deja lo ajeno a la tarea', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const ajena = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, ajena.membresia.id, 'cancelar', new Date(), 'socio_inactivo'),
    );
    const congelar = await pedir('POST', `/v1/socios/${s.socio.id}/congelar`, g.token, {
      desde: hoy(),
      motivo: 'Viaje',
    });
    expect(congelar.statusCode, congelar.body).toBe(200);
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect(await fila(ajena.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(enElFake(ajena)?.estado).toBe('activa');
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

  it('anular un pago cuyo vencimiento anterior es el próximo cargo no cancela la suscripción', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    // Un pago de recepción chocó con un cargo: el vencimiento que vuelve es el que Mercado Pago cobra.
    const despues = sumarMesesConDia(s.dia, 1, diaDe(s.dia));
    await migrador.prisma.membresia.update({
      where: { id: s.membresia.id },
      data: { vencimiento: fechaADate(despues) },
    });
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: s.membresia.id,
        monto: PRECIO,
        medio: 'efectivo',
        fechaPago: fechaADate(hoy()),
        registradoPorId: g.admin.id,
        vencimientoAnterior: fechaADate(s.dia),
        vencimientoNuevo: fechaADate(despues),
      },
    });

    const respuesta = await pedir('POST', `/v1/pagos/${pago.id}/anular`, g.token, {
      motivo: 'Se cobró dos veces',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);

    expect(await fila(s.id)).toMatchObject({ estado: 'activa', desalineada: false });
    expect(enElFake(s)?.estado).toBe('activa');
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

  it('un pago normal no sincroniza el gimnasio: lo desalineado de otro socio lo deja a la tarea', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const otro = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, otro.membresia.id, 'congelar', new Date()),
    );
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
    // Nadie llamó a Mercado Pago por la cancelación ajena: sigue pendiente para la tarea.
    expect(await fila(otro.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(enElFake(otro)?.estado).toBe('activa');
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(enElFake(otro)?.estado).toBe('cancelada');
  });

  it('el moroso que paga pierde su precio especial y esa suscripción sí se sincroniza', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 5, precioEspecial: 15_000 });
    // Vencido hace 40 días: moroso (la suscripción sigue con su próximo cargo en el futuro).
    const vencio = sumarDias(hoy(), -40);
    await migrador.prisma.membresia.update({
      where: { id: s.membresia.id },
      data: {
        inicio: fechaADate(sumarDias(vencio, -30)),
        vencimiento: fechaADate(vencio),
        diaPago: diaDe(vencio),
      },
    });
    const respuesta = await pedir('POST', `/v1/socios/${s.socio.id}/pagos`, g.token, {
      monto: PRECIO,
      medio: 'efectivo',
      fechaPago: hoy(),
      referencia: null,
      periodos: 1,
      vencimientoEsperado: sumarMesesConDia(vencio, 1, diaDe(vencio)),
      confirmarPagoRepetido: true,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    const despues = await fila(s.id);
    expect(despues).toMatchObject({ montoNuevo: PRECIO, desalineada: false });
    expect(despues.sincronizadaEn).not.toBeNull();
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

  it('si el precio cambia entre la lectura y la promoción del aumento, gana el cambio más nuevo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 2 });
    // Un aumento de 25.000 a 30.000 que ya llegó a su fecha: la tarea lo va a promover.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(hoy()),
        // El correo de la subida ya salió: sin él el monto nuevo no rige.
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
        desalineada: true,
      },
    });
    const vista = await fila(s.id);
    // El administrador baja el precio especial y eso se confirma antes de que la promoción escriba.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        monto: 9_000,
        montoNuevo: null,
        rigeDesde: null,
        avisoSubidaReservadoEn: null,
        avisoSubidaEn: null,
        desalineada: true,
      },
    });

    const promovida = await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      promoverMontoNuevo(tx, vista),
    );
    expect(promovida).toBe(false);
    expect(await fila(s.id)).toMatchObject({ monto: 9_000, montoNuevo: null, rigeDesde: null });
    expect(await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO)).toHaveLength(
      0,
    );
    // Y lo que llega a Mercado Pago es el precio nuevo, nunca el 30.000 viejo.
    await sincronizarPendientes(dependencias(), g.gimnasio.id);
    expect(enElFake(s)?.monto).toBe(9_000);
  });

  it('promover un aumento que sigue igual lo aplica y lo audita', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { vencimientoEnDias: 2 });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(hoy()),
        // El correo de la subida ya salió: sin él el monto nuevo no rige.
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
        desalineada: true,
      },
    });
    const vista = await fila(s.id);
    const promovida = await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      promoverMontoNuevo(tx, vista),
    );
    expect(promovida).toBe(true);
    expect(await fila(s.id)).toMatchObject({ monto: 30_000, montoNuevo: null, rigeDesde: null });
    expect(
      (await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO)).map(
        (a) => a.datos,
      ),
    ).toEqual([{ antes: 25_000, despues: 30_000, rigeDesde: null, promovido: true }]);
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

  it('con el token sano y la cancelación fallando, desconectar da 409 y conserva los tokens; al llegar, desconecta', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    prueba.pagos.fallarSiguiente(true);
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
    expect(enElFake(s)?.estado).toBe('activa');

    // Desconectar vuelve a intentar la cancelación; si Mercado Pago sigue fallando no suelta la cuenta.
    prueba.pagos.fallarSiguiente(true);
    const desconectar = await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token);
    expect(desconectar.statusCode).toBe(409);
    expect(desconectar.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Todavía estamos cancelando 1 cobros automáticos en Mercado Pago. Intenta de nuevo en unos minutos.',
    );
    const cuenta = await migrador.prisma.cuentaCobro.findUniqueOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(cuenta.accessTokenCifrado).not.toBeNull();
    expect(cuenta.refreshTokenCifrado).not.toBeNull();
    expect(enElFake(s)?.estado).toBe('activa');

    // Ahora la cancelación llega, y recién entonces se suelta la cuenta.
    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: false });
  });

  it('con más de 20 suscripciones, apagar y desconectar enseguida las cancela todas antes del 204', async () => {
    const g = await gimnasio();
    const socios = await Promise.all(Array.from({ length: 22 }, () => socioConSuscripcion(g)));
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    // La ruta solo alcanza a llevar 20 a Mercado Pago: las 2 últimas siguen vivas allá.
    expect(socios.filter((s) => enElFake(s)?.estado === 'activa')).toHaveLength(2);

    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
    for (const s of socios) expect(enElFake(s)?.estado).toBe('cancelada');
  }, 90_000);

  it('una inscripción sin terminar que ya existe en Mercado Pago también da 409 al desconectar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { sinAutorizar: true });
    expect((await fila(s.id)).estado).toBe('pendiente');
    const desconectar = await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token);
    expect(desconectar.statusCode).toBe(409);
    expect(desconectar.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Primero apaga el cobro automático en Configuración, en la tarjeta Cobro en línea.',
    );

    expect(
      (await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, { encendido: false }))
        .statusCode,
    ).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', motivoCancelacion: 'gimnasio' });
    expect(enElFake(s)?.estado).toBe('cancelada');
    expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
  });

  it('apagar el cobro en línea cancela también las inscripciones sin terminar', async () => {
    const g = await gimnasio();
    const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
    const pendiente = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
    });
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/encendido', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    expect(await fila(pendiente.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'gimnasio',
    });
  });

  it('apagar el cobro en línea cancela en Mercado Pago las inscripciones sin terminar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { sinAutorizar: true });
    expect(enElFake(s)?.estado).toBe('pendiente');
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/encendido', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: false });
    expect(enElFake(s)?.estado).toBe('cancelada');
  });

  it('con el token muerto el gimnasio igual puede apagar el automático y soltar su cuenta', async () => {
    const g = await gimnasio();
    const a = await socioConSuscripcion(g);
    const b = await socioConSuscripcion(g);
    // Hay que renovar el token y Mercado Pago ya no acepta el refresh token.
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000) },
    });
    const renovar = vi
      .spyOn(prueba.pagos, 'renovar')
      .mockRejectedValue(new ErrorProveedorPagos(false));
    try {
      // Una sincronización cualquiera intenta renovar: apaga el cobro, pero las suscripciones siguen.
      await migrador.prisma.suscripcionCobro.update({
        where: { id: a.id },
        data: { desalineada: true },
      });
      await sincronizarPendientes(dependencias(), g.gimnasio.id);
      expect(renovar).toHaveBeenCalled();
      expect(
        await migrador.prisma.cuentaCobro.findUniqueOrThrow({
          where: { gimnasioId: g.gimnasio.id },
        }),
      ).toMatchObject({ encendido: false, automaticoEncendido: false });
      expect(await fila(a.id)).toMatchObject({ estado: 'activa', desalineada: true });
      expect((await fila(b.id)).estado).toBe('activa');

      // No puede soltar la cuenta mientras haya suscripciones activas, y el mensaje dice dónde apagar.
      const desconectar = await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token);
      expect(desconectar.statusCode).toBe(409);
      expect(desconectar.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'Primero apaga el cobro automático en Configuración, en la tarjeta Cobro en línea.',
      );

      // El interruptor ya está apagado, pero apagarlo igual las cancela todas.
      const apagar = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
        encendido: false,
      });
      expect(apagar.statusCode, apagar.body).toBe(200);
      expect(apagar.json()).toMatchObject({ encendido: false });
      for (const id of [a.id, b.id]) {
        expect(await fila(id)).toMatchObject({
          estado: 'cancelada',
          motivoCancelacion: 'gimnasio',
          desalineada: true,
        });
      }

      // Con el token muerto no llegan a Mercado Pago, y aun así puede desconectar.
      expect((await pedir('DELETE', '/v1/cobro-en-linea/conexion', g.token)).statusCode).toBe(204);
      expect(
        await migrador.prisma.cuentaCobro.findUniqueOrThrow({
          where: { gimnasioId: g.gimnasio.id },
        }),
      ).toMatchObject({ accessTokenCifrado: null, refreshTokenCifrado: null });
    } finally {
      renovar.mockRestore();
    }
  });
});

describe('reconectar otra cuenta de Mercado Pago', () => {
  /** El flujo OAuth completo contra el proveedor simulado, que devuelve `prueba.pagos.vendedorId`. */
  async function conectarCuenta(g: Gimnasio) {
    const inicio = await pedir('POST', '/v1/cobro-en-linea/conexion', g.token);
    expect(inicio.statusCode, inicio.body).toBe(200);
    const state = new URL(inicio.json<{ url: string }>().url).searchParams.get('state');
    if (state === null) throw new Error('La URL no trae state.');
    return pedir('POST', '/v1/cobro-en-linea/conexion/vuelta', g.token, {
      code: 'codigo-de-prueba',
      state,
    });
  }

  /** Conecta mientras Mercado Pago responde con otra cuenta de vendedor. */
  async function conectarConOtraCuenta(g: Gimnasio, vendedorId: string) {
    const original = prueba.pagos.vendedorId;
    prueba.pagos.vendedorId = vendedorId;
    try {
      return await conectarCuenta(g);
    } finally {
      prueba.pagos.vendedorId = original;
    }
  }

  it('con un cobro automático vivo, otra cuenta da 409 y deja la conexión como estaba; la misma cuenta se puede reconectar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);

    const otra = await conectarConOtraCuenta(g, '999');
    expect(otra.statusCode, otra.body).toBe(409);
    expect(otra.json<{ error: { mensaje: string } }>().error.mensaje).toContain('otra cuenta');
    expect(
      await migrador.prisma.cuentaCobro.findUniqueOrThrow({ where: { gimnasioId: g.gimnasio.id } }),
    ).toMatchObject({
      vendedorId: prueba.pagos.vendedorId,
      encendido: true,
      automaticoEncendido: true,
    });
    expect((await fila(s.id)).estado).toBe('activa');

    const misma = await conectarCuenta(g);
    expect(misma.statusCode, misma.body).toBe(200);
    expect(
      await migrador.prisma.cuentaCobro.findUniqueOrThrow({ where: { gimnasioId: g.gimnasio.id } }),
    ).toMatchObject({ encendido: true, automaticoEncendido: true });
  });

  it('con una cancelación que todavía no llegó a Mercado Pago, otra cuenta también da 409', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'cancelada', motivoCancelacion: 'gimnasio', desalineada: true },
    });
    const otra = await conectarConOtraCuenta(g, '999');
    expect(otra.statusCode, otra.body).toBe(409);
  });

  it('con una inscripción sin terminar en Mercado Pago, otra cuenta da 409; al apagar el automático se puede conectar', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { sinAutorizar: true });
    const otra = await conectarConOtraCuenta(g, '999');
    expect(otra.statusCode, otra.body).toBe(409);
    expect((await fila(s.id)).estado).toBe('pendiente');

    expect(
      (await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, { encendido: false }))
        .statusCode,
    ).toBe(200);
    expect(enElFake(s)?.estado).toBe('cancelada');
    const despues = await conectarConOtraCuenta(g, '999');
    expect(despues.statusCode, despues.body).toBe(200);
  });

  it('sin cobros automáticos pendientes, otra cuenta se conecta (y apaga el cobro)', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'cancelada', motivoCancelacion: 'gimnasio', desalineada: false },
    });
    const otra = await conectarConOtraCuenta(g, '999');
    expect(otra.statusCode, otra.body).toBe(200);
    expect(
      await migrador.prisma.cuentaCobro.findUniqueOrThrow({ where: { gimnasioId: g.gimnasio.id } }),
    ).toMatchObject({ vendedorId: '999', encendido: false, automaticoEncendido: false });
  });
});

describe('suspender o cancelar un gimnasio con cobros automáticos', () => {
  const basePlataforma = (g: Gimnasio) => `/v1/plataforma/gimnasios/${g.gimnasio.id}/suscripcion`;
  const activoDe = async (g: Gimnasio) =>
    (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: g.gimnasio.id } })).activo;
  const mensajeDe = (r: { json: () => unknown }) =>
    (r.json() as { error: { mensaje: string } }).error.mensaje;

  it('con un cobro automático activo, suspender y cancelar dan 409 y el gimnasio sigue activo', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    for (const accion of ['suspender', 'cancelar']) {
      const respuesta = await pedir('POST', `${basePlataforma(g)}/${accion}`, tokenSuperadmin, {
        motivo: 'Falta de pago',
      });
      expect(respuesta.statusCode, respuesta.body).toBe(409);
      expect(mensajeDe(respuesta)).toContain('plan sin cobro automático');
    }
    // Tampoco se puede desactivar por la ruta de estado: lo mismo deja los cobros sin quien los revise.
    const estado = await pedir('PATCH', `/v1/gimnasios/${g.gimnasio.id}/estado`, tokenSuperadmin, {
      activo: false,
    });
    expect(estado.statusCode, estado.body).toBe(409);
    expect(await activoDe(g)).toBe(true);
    expect((await fila(s.id)).estado).toBe('activa');
    const suscripcion = await migrador.prisma.suscripcion.findUniqueOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(suscripcion).toMatchObject({ suspendidaEn: null, canceladaEn: null });
  });

  it('con una cancelación que todavía no llegó a Mercado Pago también da 409', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { estado: 'cancelada', motivoCancelacion: 'gimnasio', desalineada: true },
    });
    const respuesta = await pedir('POST', `${basePlataforma(g)}/suspender`, tokenSuperadmin, {
      motivo: 'Falta de pago',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(409);
    expect(mensajeDe(respuesta)).toContain('Mercado Pago');
    expect(await activoDe(g)).toBe(true);
  });

  it('con una inscripción sin terminar en Mercado Pago, suspender, cancelar y desactivar dan 409', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { sinAutorizar: true });
    for (const accion of ['suspender', 'cancelar']) {
      const respuesta = await pedir('POST', `${basePlataforma(g)}/${accion}`, tokenSuperadmin, {
        motivo: 'Falta de pago',
      });
      expect(respuesta.statusCode, respuesta.body).toBe(409);
      expect(mensajeDe(respuesta)).toContain('1 inscripción sin terminar');
      expect(mensajeDe(respuesta)).toContain('plan sin cobro automático');
    }
    const estado = await pedir('PATCH', `/v1/gimnasios/${g.gimnasio.id}/estado`, tokenSuperadmin, {
      activo: false,
    });
    expect(estado.statusCode, estado.body).toBe(409);
    expect(await activoDe(g)).toBe(true);
    expect((await fila(s.id)).estado).toBe('pendiente');
  });

  it('si la cuenta de Mercado Pago ya no sirve, ni la inscripción sin terminar ni la cancelación pendiente impiden suspender', async () => {
    const g = await gimnasio();
    await socioConSuscripcion(g, { sinAutorizar: true });
    const cancelada = await socioConSuscripcion(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: cancelada.id },
      data: { estado: 'cancelada', motivoCancelacion: 'gimnasio', desalineada: true },
    });
    // Como queda cuando Mercado Pago rechaza la renovación: apagada y con el token por vencer.
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { encendido: false, automaticoEncendido: false, tokenExpiraEn: new Date() },
    });
    const suspender = await pedir('POST', `${basePlataforma(g)}/suspender`, tokenSuperadmin, {
      motivo: 'Falta de pago',
    });
    expect(suspender.statusCode, suspender.body).toBe(200);
    expect(await activoDe(g)).toBe(false);
  });

  it('sin cobros automáticos se suspende y se cancela como siempre', async () => {
    const sin = await gimnasio();
    const suspender = await pedir('POST', `${basePlataforma(sin)}/suspender`, tokenSuperadmin, {
      motivo: 'Falta de pago',
    });
    expect(suspender.statusCode, suspender.body).toBe(200);
    expect(await activoDe(sin)).toBe(false);

    const otro = await gimnasio();
    const cancelar = await pedir('POST', `${basePlataforma(otro)}/cancelar`, tokenSuperadmin, {
      motivo: 'Se fue',
    });
    expect(cancelar.statusCode, cancelar.body).toBe(200);
    expect(await activoDe(otro)).toBe(false);
  });

  it('después de pasarlo a un plan sin la función y de que las cancelaciones lleguen a Mercado Pago, se puede suspender', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const basico = await migrador.prisma.planComercial.create({
      data: { nombre: `Básico ${randomUUID().slice(0, 8)}`, precioMensual: 15_000, funciones: [] },
    });
    const cambio = await pedir('PUT', basePlataforma(g), tokenSuperadmin, {
      planId: basico.id,
      precioMensual: null,
      motivoPrecio: null,
      pruebaHasta: null,
      referidoPorId: null,
      notas: null,
    });
    expect(cambio.statusCode, cambio.body).toBe(200);
    expect(enElFake(s)?.estado).toBe('cancelada');
    const suspender = await pedir('POST', `${basePlataforma(g)}/suspender`, tokenSuperadmin, {
      motivo: 'Falta de pago',
    });
    expect(suspender.statusCode, suspender.body).toBe(200);
    expect(await activoDe(g)).toBe(false);
  });
});

describe('eliminar los datos del socio', () => {
  it('su suscripción queda cancelada y llega a Mercado Pago apenas se confirma', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    const respuesta = await pedir('POST', `/v1/socios/${s.socio.id}/eliminar-datos`, g.token, {
      rut: s.socio.rut,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'socio_eliminado',
      desalineada: false,
    });
    expect(enElFake(s)?.estado).toBe('cancelada');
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
      enlaces: prueba.config,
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

  it('una ruta sincroniza solo lo que tocó, y de a lo más 20: el resto lo termina la tarea', async () => {
    const g = await gimnasio();
    // 22 inscripciones sin terminar que nunca llegaron a Mercado Pago: al apagar quedan canceladas
    // y alineadas sin llamar a nadie, así que se ve cuántas alcanzó a sincronizar la ruta.
    const creadas = await Promise.all(
      Array.from({ length: 22 }, async () => {
        const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
        const membresia = await crearMembresia(migrador.prisma, {
          gimnasioId: g.gimnasio.id,
          socioId: socio.id,
          planId: g.plan.id,
          creadoPorId: g.admin.id,
        });
        const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
        return crearSuscripcionCobro(migrador.prisma, {
          gimnasioId: g.gimnasio.id,
          membresiaId: membresia.id,
          enlaceId: enlace.id,
        });
      }),
    );
    const ids = creadas.map((c) => c.id);
    const apagar = await pedir('PUT', '/v1/cobro-en-linea/automatico', g.token, {
      encendido: false,
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    const pendientes = () =>
      migrador.prisma.suscripcionCobro.count({
        where: { id: { in: ids }, estado: 'cancelada', desalineada: true },
      });
    expect(await pendientes()).toBe(2);
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(2);
    expect(await pendientes()).toBe(0);
  });

  it('una inscripción de menos de 2 minutos la deja a su propia ruta; con más, la tarea la toma', async () => {
    const g = await gimnasio();
    const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, socio.id);
    const nueva = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: nueva.id },
      data: { desalineada: true },
    });
    // Sin proximoCargo y sin proveedor, la tarea la daría por expirada: si la deja es por su edad.
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(0);
    expect(await fila(nueva.id)).toMatchObject({ estado: 'pendiente', desalineada: true });

    await migrador.prisma.suscripcionCobro.update({
      where: { id: nueva.id },
      data: { creadoEn: new Date(Date.now() - 5 * 60_000) },
    });
    expect(await sincronizarPendientes(dependencias(), g.gimnasio.id)).toBe(1);
    expect(await fila(nueva.id)).toMatchObject({ estado: 'cancelada', desalineada: false });
  });

  it('una inscripción abandonada hace más de 7 días se cancela como expirada y llega a Mercado Pago', async () => {
    const g = await gimnasio();
    const fresca = await socioConSuscripcion(g, { sinAutorizar: true });
    const vieja = await socioConSuscripcion(g, { sinAutorizar: true });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: vieja.id },
      data: { creadoEn: new Date(Date.now() - 8 * 24 * 3_600_000) },
    });
    await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect(await fila(vieja.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'expirada',
      desalineada: false,
    });
    expect(enElFake(vieja)?.estado).toBe('cancelada');
    expect(await fila(fresca.id)).toMatchObject({ estado: 'pendiente' });
    expect(enElFake(fresca)?.estado).toBe('pendiente');
  });

  it('una inscripción abandonada que Mercado Pago no pudo confirmar en esta vuelta no se expira', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g, { sinAutorizar: true });
    // El socio la autorizó allá, pero la consulta falla: no se puede dar por abandonada.
    prueba.pagos.autorizar(s.proveedorId);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { creadoEn: new Date(Date.now() - 8 * 24 * 3_600_000) },
    });
    prueba.pagos.fallarSiguiente(true);
    const fallas: unknown[] = [];
    await revisarSuscripciones(dependencias(fallas), g.gimnasio.id);
    expect(fallas).toHaveLength(1);
    expect(await fila(s.id)).toMatchObject({ estado: 'pendiente' });
    expect(enElFake(s)?.estado).not.toBe('cancelada');
    // En la vuelta siguiente la consulta funciona y la activa.
    await revisarSuscripciones(dependencias(), g.gimnasio.id);
    expect((await fila(s.id)).estado).toBe('activa');
  });

  it('la tarea cuenta como error una falla interna de una fila, no la del proveedor', async () => {
    const g = await gimnasio();
    const s = await socioConSuscripcion(g);
    await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearMembresia(tx, s.membresia.id, 'congelar', new Date()),
    );
    // Un token que no se puede descifrar con la clave de la plataforma: falla interna de la fila.
    await migrador.prisma.cuentaCobro.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { accessTokenCifrado: cifrar('token', 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=') },
    });
    await migrador.prisma.suscripcionCobro.updateMany({
      where: { desalineada: true, gimnasioId: { not: g.gimnasio.id } },
      data: { desalineada: false },
    });
    const resultado = await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: prueba.config,
      canales: canalesFake(),
      ahora: new Date(),
      bloquear: () => app.intentarBloqueo('prueba:alinear-errores'),
      pagos: { proveedor: prueba.pagos, config: prueba.config },
    });
    expect(resultado.resumen.errores).toBeGreaterThanOrEqual(1);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', desalineada: true });
  });

  it('revisarSuscripciones no se rompe con un gimnasio sin cuenta ni suscripciones', async () => {
    const g = await gimnasio();
    expect(await revisarSuscripciones(dependencias(), g.gimnasio.id)).toEqual({
      pendientes: 0,
      alineadas: 0,
      cargos: 0,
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
