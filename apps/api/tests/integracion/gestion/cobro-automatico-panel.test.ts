import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type EstadoInscripcion,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { sincronizarPendientes } from '../../../src/modules/cobro-automatico/alinear.js';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * El cobro automático en el panel del gimnasio: la ficha del socio, el filtro de Socios, el botón
 * "Cancelar cobro automático" (con permiso `pagos.anular`), el interruptor en Configuración, la
 * etiqueta de los cobros por revisar, el conteo que ve el superadmin y la revisión de la
 * inscripción cuando el socio vuelve de Mercado Pago.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;
let origen: string;
let tokenSuperadmin: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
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

let direccion = 0;
const otraIp = () => {
  direccion += 1;
  return `10.41.${String(Math.floor(direccion / 250))}.${String((direccion % 250) + 1)}`;
};

async function conSesion(gimnasioId: string, rol: 'admin' | 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const token = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  return { usuario, token };
}

interface Opciones {
  funciones?: string[];
  interruptor?: boolean;
  duracionMeses?: number | null;
}

/** Un gimnasio con sus tres roles, un socio con membresía mensual, su enlace y la cuenta conectada. */
async function escenario(opciones: Opciones = {}) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: opciones.funciones ?? ['cobro_en_linea', 'cobro_automatico'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await conSesion(gimnasio.id, 'admin');
  const staff = await conSesion(gimnasio.id, 'staff');
  const entrenador = await conSesion(gimnasio.id, 'entrenador');
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: 25_000,
      duracionDias: 30,
      duracionMeses: opciones.duracionMeses === undefined ? 1 : opciones.duracionMeses,
    },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  await migrador.prisma.socio.update({ where: { id: socio.id }, data: { nombre: 'Camila' } });
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.usuario.id,
  });
  const dia = sumarDias(hoyEnChile(), 12);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: { inicio: fechaADate(sumarDias(dia, -30)), vencimiento: fechaADate(dia) },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, {
    encendido: true,
    vendedorId: prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      automaticoEncendido: opciones.interruptor !== false,
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  return { gimnasio, admin, staff, entrenador, plan, socio, membresia, cuenta, enlace, dia };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

/** Otro socio del mismo gimnasio, con su propia membresía. */
async function otroSocio(e: Escenario) {
  const socio = await crearSocio(migrador.prisma, e.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: e.gimnasio.id,
    socioId: socio.id,
    planId: e.plan.id,
    creadoPorId: e.admin.usuario.id,
  });
  const enlace = await crearEnlacePago(migrador.prisma, e.gimnasio.id, socio.id);
  return { socio, membresia, enlace };
}

const viva = (
  e: Escenario,
  datos: Parameters<typeof crearSuscripcionCobro>[1]['estado'] = 'activa',
) =>
  crearSuscripcionCobro(migrador.prisma, {
    gimnasioId: e.gimnasio.id,
    membresiaId: e.membresia.id,
    enlaceId: e.enlace.id,
    estado: datos,
  });

/** Deja anotado que la suscripción llegó a activarse (lo que hace la activación de verdad). */
const activada = (e: Escenario, suscripcionId: string) =>
  migrador.prisma.auditoria.create({
    data: {
      gimnasioId: e.gimnasio.id,
      accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
      entidad: 'suscripcion_cobro',
      entidadId: suscripcionId,
    },
  });

const detalle = async (token: string, socioId: string) => {
  const respuesta = await prueba.app.inject({
    method: 'GET',
    url: `/v1/socios/${socioId}`,
    headers: conToken(token),
  });
  return { respuesta, socio: respuesta.json<{ socio: SocioDetalle }>().socio };
};

const cancelarFicha = (token: string, socioId: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/cobro-automatico/cancelar`,
    headers: conToken(token),
    payload: {},
  });

const filas = (id: string) =>
  migrador.prisma.suscripcionCobro.findMany({ where: { membresiaId: id } });

describe('el detalle del socio trae su cobro automático', () => {
  it('sin suscripción, o con una inscripción sin terminar, es nulo', async () => {
    const e = await escenario();
    expect((await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico).toBeNull();

    await viva(e, 'pendiente');
    expect((await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico).toBeNull();
  });

  it('con una activa trae estado, monto, próximo cargo, periodo y la subida pendiente', async () => {
    const e = await escenario();
    const s = await viva(e);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        monto: 25_000,
        proximoCargo: fechaADate(e.dia),
        montoNuevo: 28_000,
        rigeDesde: fechaADate(sumarDias(e.dia, 30)),
        desalineada: true,
      },
    });
    const { socio } = await detalle(e.staff.token, e.socio.id);
    expect(socio.cobroAutomatico).toEqual({
      estado: 'activa',
      monto: 25_000,
      montoNuevo: 28_000,
      rigeDesde: sumarDias(e.dia, 30),
      proximoCargo: e.dia,
      desalineada: true,
      // La cuenta del gimnasio está conectada y con el token al día: una cancelación llega.
      llegaAMercadoPago: true,
      periodoMeses: 1,
    });
  });

  it('con una pausada la muestra pausada, y si hay una vigente no muestra las canceladas', async () => {
    const e = await escenario();
    await viva(e, 'cancelada');
    await viva(e, 'pausada');
    expect((await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico?.estado).toBe(
      'pausada',
    );
  });

  it('sin vigente muestra la última cancelada que llegó a activarse; una que nunca se activó no cuenta', async () => {
    const e = await escenario();
    // Descartada por vieja, o cancelada por el gimnasio antes de que el socio la autorizara: nunca
    // hubo cobro automático, aunque exista en Mercado Pago y su motivo no sea "expirada".
    const descartada = await viva(e, 'cancelada');
    await migrador.prisma.suscripcionCobro.update({
      where: { id: descartada.id },
      data: { motivoCancelacion: 'expirada', proveedorSuscripcionId: 'susc-descartada' },
    });
    const sinTerminar = await viva(e, 'cancelada');
    await migrador.prisma.suscripcionCobro.update({
      where: { id: sinTerminar.id },
      data: { motivoCancelacion: 'gimnasio', proveedorSuscripcionId: 'susc-sin-terminar' },
    });
    expect((await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico).toBeNull();

    const cancelada = await viva(e, 'cancelada');
    await activada(e, cancelada.id);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: cancelada.id },
      data: { motivoCancelacion: 'socio' },
    });
    expect((await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico).toMatchObject({
      estado: 'cancelada',
    });
  });

  it('los tres roles la ven; otro gimnasio no ve al socio', async () => {
    const e = await escenario();
    await viva(e);
    for (const { token } of [e.admin, e.staff, e.entrenador]) {
      expect((await detalle(token, e.socio.id)).socio.cobroAutomatico?.estado).toBe('activa');
    }
    const otro = await escenario();
    expect((await detalle(otro.admin.token, e.socio.id)).respuesta.statusCode).toBe(404);
  });
});

describe('GET /v1/socios?cobroAutomatico=si', () => {
  const lista = (token: string, consulta = 'cobroAutomatico=si') =>
    prueba.app.inject({ method: 'GET', url: `/v1/socios?${consulta}`, headers: conToken(token) });

  it('lista solo a los socios con cobro activo o pausado, de su propio gimnasio', async () => {
    const e = await escenario();
    const pausado = await otroSocio(e);
    const cancelado = await otroSocio(e);
    const sin = await otroSocio(e);
    await viva(e);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: pausado.membresia.id,
      enlaceId: pausado.enlace.id,
      estado: 'pausada',
    });
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: cancelado.membresia.id,
      enlaceId: cancelado.enlace.id,
      estado: 'cancelada',
    });
    // Un cobro automático de otro gimnasio no entra.
    const ajeno = await escenario();
    await viva(ajeno);

    for (const { token } of [e.admin, e.staff, e.entrenador]) {
      const cuerpo = (await lista(token)).json<{
        socios: { id: string }[];
        total: number;
        hayConCobroAutomatico: boolean;
      }>();
      expect(cuerpo.socios.map((s) => s.id).sort()).toEqual([e.socio.id, pausado.socio.id].sort());
      expect(cuerpo.total).toBe(2);
      expect(cuerpo.hayConCobroAutomatico).toBe(true);
    }
    // Sin el filtro vuelven todos, y se sabe que hay cobros automáticos para ofrecer el filtro.
    const todos = (await lista(e.admin.token, 'activo=todos')).json<{
      socios: { id: string }[];
      hayConCobroAutomatico: boolean;
    }>();
    expect(todos.socios.map((s) => s.id)).toContain(sin.socio.id);
    expect(todos.hayConCobroAutomatico).toBe(true);
  });

  it('un gimnasio sin cobros automáticos no ofrece el filtro y el filtro no devuelve a nadie', async () => {
    const e = await escenario();
    await viva(e, 'cancelada');
    const cuerpo = (await lista(e.admin.token)).json<{
      socios: unknown[];
      total: number;
      hayConCobroAutomatico: boolean;
    }>();
    expect(cuerpo).toMatchObject({ socios: [], total: 0, hayConCobroAutomatico: false });
  });

  it('rechaza un valor que no es "si"', async () => {
    const e = await escenario();
    expect((await lista(e.admin.token, 'cobroAutomatico=no')).statusCode).toBe(400);
  });
});

describe('POST /v1/socios/:id/cobro-automatico/cancelar', () => {
  it('el administrador y el staff lo cancelan: motivo gimnasio, quién lo hizo y auditoría', async () => {
    for (const rol of ['admin', 'staff'] as const) {
      const e = await escenario();
      const s = await viva(e);
      await activada(e, s.id);
      const quien = e[rol];

      const respuesta = await cancelarFicha(quien.token, e.socio.id);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json<{ socio: SocioDetalle }>().socio.cobroAutomatico?.estado).toBe(
        'cancelada',
      );

      const [fila] = await filas(e.membresia.id);
      expect(fila).toMatchObject({
        id: s.id,
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
        canceladaPorId: quien.usuario.id,
      });
      expect(fila?.canceladaEn).not.toBeNull();

      const auditoria = await migrador.prisma.auditoria.findMany({
        where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR },
      });
      expect(auditoria).toHaveLength(1);
      expect(auditoria[0]).toMatchObject({
        usuarioId: quien.usuario.id,
        entidad: 'suscripcion_cobro',
        entidadId: s.id,
        datos: { motivo: 'gimnasio' },
      });
      expect(JSON.stringify(auditoria)).not.toContain('@');
    }
  });

  it('también se puede cancelar sin cuerpo (Fastify entrega null)', async () => {
    const e = await escenario();
    const s = await viva(e);
    await activada(e, s.id);
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/cobro-automatico/cancelar`,
      headers: conToken(e.admin.token),
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.cobroAutomatico?.estado).toBe(
      'cancelada',
    );
    // Y un cuerpo con campos de más se sigue rechazando.
    const raro = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/cobro-automatico/cancelar`,
      headers: conToken(e.admin.token),
      payload: { motivo: 'x' },
    });
    expect(raro.statusCode).toBe(400);
  });

  it('el entrenador no puede: 403 y no cambia nada', async () => {
    const e = await escenario();
    await viva(e);
    const respuesta = await cancelarFicha(e.entrenador.token, e.socio.id);
    expect(respuesta.statusCode).toBe(403);
    expect((await filas(e.membresia.id))[0]?.estado).toBe('activa');
  });

  it('sin sesión es 401', async () => {
    const e = await escenario();
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${e.socio.id}/cobro-automatico/cancelar`,
      headers: { origin: origen },
      remoteAddress: otraIp(),
      payload: {},
    });
    expect(respuesta.statusCode).toBe(401);
  });

  it('un socio de otro gimnasio es 404 y su cobro queda intacto', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    await viva(ajeno);
    expect((await cancelarFicha(e.admin.token, ajeno.socio.id)).statusCode).toBe(404);
    expect((await filas(ajeno.membresia.id))[0]?.estado).toBe('activa');
  });

  it('solo toca al socio pedido y cancela también una inscripción sin terminar', async () => {
    const e = await escenario();
    const otro = await otroSocio(e);
    await viva(e, 'pendiente');
    const aparte = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: otro.membresia.id,
      enlaceId: otro.enlace.id,
      estado: 'activa',
    });
    expect((await cancelarFicha(e.admin.token, e.socio.id)).statusCode).toBe(200);
    expect((await filas(e.membresia.id))[0]?.estado).toBe('cancelada');
    expect(
      (await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id: aparte.id } }))
        .estado,
    ).toBe('activa');
  });

  it('cancelar sin nada vigente no es un error ni deja auditoría', async () => {
    const e = await escenario();
    expect((await cancelarFicha(e.admin.token, e.socio.id)).statusCode).toBe(200);
    expect(
      await migrador.prisma.auditoria.count({
        where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR },
      }),
    ).toBe(0);
  });

  it('Mercado Pago se entera después de confirmar, y si falla la tarea lo termina', async () => {
    const e = await escenario();
    const s = await viva(e);
    // Existe de verdad en el proveedor simulado.
    const creada = await prueba.pagos.crearSuscripcion('token-de-prueba', {
      referencia: `corexa-sus-${s.id}`,
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: e.dia,
      correoPagador: 'socio@ejemplo.cl',
      urlAviso: 'https://example.test/aviso',
      urlVuelta: 'https://example.test/vuelta',
    });
    prueba.pagos.autorizar(creada.suscripcionId);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proveedorSuscripcionId: creada.suscripcionId },
    });

    expect((await cancelarFicha(e.admin.token, e.socio.id)).statusCode).toBe(200);
    await prueba.esperarSegundoPlano();
    expect(prueba.pagos.suscripciones.get(creada.suscripcionId)?.estado).toBe('cancelada');
    expect((await filas(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      desalineada: false,
    });
  });
});

describe('POST cancelar: Mercado Pago no responde', () => {
  it('se guarda igual, queda desalineada y la tarea la termina después', async () => {
    const e = await escenario();
    const s = await viva(e);
    const creada = await prueba.pagos.crearSuscripcion('token-de-prueba', {
      referencia: `corexa-sus-${s.id}`,
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: e.dia,
      correoPagador: 'socio@ejemplo.cl',
      urlAviso: 'https://example.test/aviso',
      urlVuelta: 'https://example.test/vuelta',
    });
    prueba.pagos.autorizar(creada.suscripcionId);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proveedorSuscripcionId: creada.suscripcionId },
    });
    await activada(e, s.id);

    prueba.pagos.fallarSiguiente(true);
    expect((await cancelarFicha(e.admin.token, e.socio.id)).statusCode).toBe(200);
    await prueba.esperarSegundoPlano();
    // Corexa ya la tiene cancelada; Mercado Pago todavía no se enteró.
    expect((await filas(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      desalineada: true,
    });
    expect(prueba.pagos.suscripciones.get(creada.suscripcionId)?.estado).toBe('activa');

    // La tarea (aquí, la misma función) la lleva a Mercado Pago.
    const falladas: unknown[] = [];
    expect(
      await sincronizarPendientes(
        {
          prisma: app.prisma,
          proveedor: prueba.pagos,
          config: prueba.config,
          ahora: new Date(),
          alFallar: (error) => falladas.push(error),
        },
        e.gimnasio.id,
      ),
    ).toBe(1);
    expect(falladas).toEqual([]);
    expect(prueba.pagos.suscripciones.get(creada.suscripcionId)?.estado).toBe('cancelada');
    expect((await filas(e.membresia.id))[0]).toMatchObject({ desalineada: false });
  });
});

describe('GET /v1/cobro-en-linea/estado trae el estado del cobro automático', () => {
  const estado = (token: string) =>
    prueba.app.inject({
      method: 'GET',
      url: '/v1/cobro-en-linea/estado',
      headers: conToken(token),
    });

  it('con la función y el interruptor encendido', async () => {
    const e = await escenario();
    const respuesta = await estado(e.admin.token);
    expect(respuesta.json()).toMatchObject({
      incluida: true,
      conectada: true,
      encendido: true,
      automatico: { incluida: true, encendido: true },
    });
  });

  it('con la función pero el interruptor apagado', async () => {
    const e = await escenario({ interruptor: false });
    expect((await estado(e.admin.token)).json()).toMatchObject({
      automatico: { incluida: true, encendido: false },
    });
  });

  it('sin la función del plan no se ofrece, aunque el interruptor quedara encendido', async () => {
    const e = await escenario({ funciones: ['cobro_en_linea'] });
    expect((await estado(e.admin.token)).json()).toMatchObject({
      automatico: { incluida: false, encendido: false },
    });
  });

  it('solo el administrador lo lee', async () => {
    const e = await escenario();
    expect((await estado(e.staff.token)).statusCode).toBe(403);
    expect((await estado(e.entrenador.token)).statusCode).toBe(403);
  });

  it('cuenta los cobros vivos (activos y pausados), no las inscripciones sin terminar ni las canceladas', async () => {
    const e = await escenario();
    expect((await estado(e.admin.token)).json()).toMatchObject({ automatico: { vivos: 0 } });
    await viva(e);
    const pausado = await otroSocio(e);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: pausado.membresia.id,
      enlaceId: pausado.enlace.id,
      estado: 'pausada',
    });
    const pendiente = await otroSocio(e);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: pendiente.membresia.id,
      enlaceId: pendiente.enlace.id,
      estado: 'pendiente',
    });
    const cancelado = await otroSocio(e);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: cancelado.membresia.id,
      enlaceId: cancelado.enlace.id,
      estado: 'cancelada',
    });
    // Los de otro gimnasio no cuentan.
    await viva(await escenario());
    expect((await estado(e.admin.token)).json()).toMatchObject({ automatico: { vivos: 2 } });
  });

  describe('cancelar todos cuando el interruptor ya no se ve', () => {
    const apagar = (token: string) =>
      prueba.app.inject({
        method: 'PUT',
        url: '/v1/cobro-en-linea/automatico',
        headers: conToken(token),
        payload: { encendido: false },
      });

    it('el plan perdió la función: sigue habiendo cobros vivos y el administrador puede cancelarlos', async () => {
      const e = await escenario({ funciones: ['cobro_en_linea'] });
      const s = await viva(e);
      expect((await estado(e.admin.token)).json()).toMatchObject({
        automatico: { incluida: false, encendido: false, vivos: 1 },
      });

      const respuesta = await apagar(e.admin.token);
      expect(respuesta.statusCode, respuesta.body).toBe(200);
      expect(respuesta.json()).toMatchObject({ incluida: false, encendido: false, vivos: 0 });
      expect((await filas(e.membresia.id))[0]).toMatchObject({
        id: s.id,
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
      });
    });

    it('la renovación del token falló (cobro apagado y sin interruptor): también puede cancelarlos', async () => {
      const e = await escenario();
      await viva(e);
      await migrador.prisma.cuentaCobro.update({
        where: { id: e.cuenta.id },
        data: { encendido: false, automaticoEncendido: false },
      });
      expect((await estado(e.admin.token)).json()).toMatchObject({
        encendido: false,
        automatico: { incluida: true, encendido: false, vivos: 1 },
      });
      expect((await apagar(e.admin.token)).statusCode).toBe(200);
      expect((await filas(e.membresia.id))[0]?.estado).toBe('cancelada');
      expect((await estado(e.admin.token)).json()).toMatchObject({ automatico: { vivos: 0 } });
    });

    it('solo el administrador puede', async () => {
      const e = await escenario({ funciones: ['cobro_en_linea'] });
      await viva(e);
      expect((await apagar(e.staff.token)).statusCode).toBe(403);
      expect((await filas(e.membresia.id))[0]?.estado).toBe('activa');
    });
  });
});

/** Estados de la cuenta de Mercado Pago del gimnasio, desde el punto de vista de poder cancelar allá. */
const CUENTA_SIN_TOKEN = {
  vendedorId: null,
  accessTokenCifrado: null,
  refreshTokenCifrado: null,
  tokenExpiraEn: null,
} as const;
const EN_UN_DIA = () => new Date(Date.now() + 24 * 3_600_000);

describe('si una cancelación llega a Mercado Pago (llegaAMercadoPago)', () => {
  const estado = (token: string) =>
    prueba.app.inject({
      method: 'GET',
      url: '/v1/cobro-en-linea/estado',
      headers: conToken(token),
    });

  const llegaEnEstado = async (e: Escenario) =>
    (await estado(e.admin.token)).json<{ automatico: { llegaAMercadoPago: boolean } }>().automatico
      .llegaAMercadoPago;
  const llegaEnFicha = async (e: Escenario) =>
    (await detalle(e.admin.token, e.socio.id)).socio.cobroAutomatico?.llegaAMercadoPago;

  async function cuenta(
    e: Escenario,
    datos: Parameters<typeof migrador.prisma.cuentaCobro.update>[0]['data'],
  ) {
    await migrador.prisma.cuentaCobro.update({ where: { id: e.cuenta.id }, data: datos });
  }

  it('con la cuenta conectada y encendida, o apagada pero con el token al día, llega', async () => {
    const e = await escenario();
    await viva(e);
    expect(await llegaEnEstado(e)).toBe(true);
    expect(await llegaEnFicha(e)).toBe(true);
    // Apagar el cobro no impide cancelar: el token se sigue usando.
    await cuenta(e, { encendido: false, automaticoEncendido: false });
    expect(await llegaEnEstado(e)).toBe(true);
    expect(await llegaEnFicha(e)).toBe(true);
  });

  it('con la renovación rechazada (apagada y con el token por vencer) no llega', async () => {
    const e = await escenario();
    await viva(e);
    await cuenta(e, {
      encendido: false,
      automaticoEncendido: false,
      tokenExpiraEn: EN_UN_DIA(),
    });
    expect(await llegaEnEstado(e)).toBe(false);
    expect(await llegaEnFicha(e)).toBe(false);
  });

  it('con la cuenta desconectada no llega', async () => {
    const e = await escenario();
    await viva(e);
    await cuenta(e, { encendido: false, automaticoEncendido: false, ...CUENTA_SIN_TOKEN });
    expect(await llegaEnEstado(e)).toBe(false);
    expect(await llegaEnFicha(e)).toBe(false);
  });

  it('una cancelada que Mercado Pago ya recibió no lleva la advertencia, y una pendiente de llevar sí', async () => {
    const e = await escenario();
    const s = await viva(e, 'cancelada');
    await activada(e, s.id);
    await cuenta(e, { encendido: false, automaticoEncendido: false, ...CUENTA_SIN_TOKEN });
    expect(await llegaEnFicha(e)).toBe(true);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { desalineada: true },
    });
    expect(await llegaEnFicha(e)).toBe(false);
  });
});

describe('lo que impide desconectar la cuenta se ve en el estado (sinTerminar)', () => {
  const estado = (token: string) =>
    prueba.app.inject({
      method: 'GET',
      url: '/v1/cobro-en-linea/estado',
      headers: conToken(token),
    });
  const automatico = async (e: Escenario) =>
    (await estado(e.admin.token)).json<{
      automatico: { vivos: number; sinTerminar: number };
    }>().automatico;
  const desconectar = (token: string) =>
    prueba.app.inject({
      method: 'DELETE',
      url: '/v1/cobro-en-linea/conexion',
      headers: conToken(token),
    });

  it('cuenta las inscripciones sin terminar que ya existen en Mercado Pago, y no las que no han salido de Corexa', async () => {
    const e = await escenario();
    expect(await automatico(e)).toMatchObject({ vivos: 0, sinTerminar: 0 });
    const conMp = await viva(e, 'pendiente');
    await migrador.prisma.suscripcionCobro.update({
      where: { id: conMp.id },
      data: { proveedorSuscripcionId: 'susc-sin-terminar' },
    });
    const otro = await otroSocio(e);
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: otro.membresia.id,
      enlaceId: otro.enlace.id,
      estado: 'pendiente',
    });
    expect(await automatico(e)).toMatchObject({ vivos: 0, sinTerminar: 1 });
  });

  it('con la renovación rechazada y solo una inscripción sin terminar: desconectar da 409 y el estado dice por qué, y apagar lo despeja', async () => {
    const e = await escenario();
    const pendiente = await viva(e, 'pendiente');
    await migrador.prisma.suscripcionCobro.update({
      where: { id: pendiente.id },
      data: { proveedorSuscripcionId: 'susc-sin-terminar' },
    });
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { encendido: false, automaticoEncendido: false, tokenExpiraEn: EN_UN_DIA() },
    });
    // Sin `vivos` el administrador no veía nada que hacer; `sinTerminar` le muestra el botón.
    expect(await automatico(e)).toMatchObject({ vivos: 0, sinTerminar: 1 });
    const bloqueado = await desconectar(e.admin.token);
    expect(bloqueado.statusCode).toBe(409);

    const apagar = await prueba.app.inject({
      method: 'PUT',
      url: '/v1/cobro-en-linea/automatico',
      headers: conToken(e.admin.token),
      payload: { encendido: false },
    });
    expect(apagar.statusCode, apagar.body).toBe(200);
    expect(apagar.json()).toMatchObject({ vivos: 0, sinTerminar: 0 });
    expect((await filas(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'gimnasio',
    });
    expect((await desconectar(e.admin.token)).statusCode).toBe(204);
  });
});

describe('la lista de cobros en línea marca los automáticos', () => {
  it('un cargo de una suscripción lleva automatico=true; un pago por el enlace, false', async () => {
    const e = await escenario();
    const s = await viva(e);
    const base = {
      gimnasioId: e.gimnasio.id,
      membresiaId: e.membresia.id,
      enlaceId: e.enlace.id,
      planId: e.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: fechaADate(e.dia),
      expiraEn: new Date(Date.now() + 3_600_000),
      estado: 'por_revisar',
    };
    const automatico = await migrador.prisma.cobroEnLinea.create({
      data: { ...base, suscripcionId: s.id, motivo: 'cobro automático cancelado' },
    });
    const manual = await migrador.prisma.cobroEnLinea.create({
      data: { ...base, motivo: 'ya cambió el vencimiento' },
    });
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: '/v1/cobro-en-linea/cobros',
      headers: conToken(e.staff.token),
    });
    const { cobros } = respuesta.json<{ cobros: { id: string; automatico: boolean }[] }>();
    expect(cobros.find((c) => c.id === automatico.id)?.automatico).toBe(true);
    expect(cobros.find((c) => c.id === manual.id)?.automatico).toBe(false);
  });
});

describe('GET /v1/plataforma/gimnasios/:id/cobros-automaticos', () => {
  const contar = (token: string, gimnasioId: string) =>
    prueba.app.inject({
      method: 'GET',
      url: `/v1/plataforma/gimnasios/${gimnasioId}/cobros-automaticos`,
      headers: conToken(token),
    });

  it('cuenta los activos y pausados de ese gimnasio, no las canceladas, pendientes ni las de otro', async () => {
    const e = await escenario();
    const b = await otroSocio(e);
    const c = await otroSocio(e);
    const d = await otroSocio(e);
    await viva(e, 'activa');
    for (const [otro, estado] of [
      [b, 'pausada'],
      [c, 'cancelada'],
      [d, 'pendiente'],
    ] as const) {
      await crearSuscripcionCobro(migrador.prisma, {
        gimnasioId: e.gimnasio.id,
        membresiaId: otro.membresia.id,
        enlaceId: otro.enlace.id,
        estado,
      });
    }
    const ajeno = await escenario();
    await viva(ajeno);

    const respuesta = await contar(tokenSuperadmin, e.gimnasio.id);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ vivos: 2 });
    expect((await contar(tokenSuperadmin, ajeno.gimnasio.id)).json()).toEqual({ vivos: 1 });
  });

  it('un gimnasio sin cobros automáticos da 0', async () => {
    const e = await escenario();
    expect((await contar(tokenSuperadmin, e.gimnasio.id)).json()).toEqual({ vivos: 0 });
  });

  it('solo el superadmin: el administrador del gimnasio recibe 403', async () => {
    const e = await escenario();
    expect((await contar(e.admin.token, e.gimnasio.id)).statusCode).toBe(403);
  });
});

describe('POST /v1/pagar/:codigo/automatico/revisar', () => {
  const revisar = (codigo: string) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/pagar/${codigo}/automatico/revisar`,
      headers: { origin: origen },
      remoteAddress: otraIp(),
      payload: {},
    });
  const estadoDe = async (codigo: string) =>
    (await revisar(codigo)).json<EstadoInscripcion>().estado;

  /** Una inscripción pendiente que ya existe en el proveedor simulado. */
  async function pendienteEnProveedor(e: Escenario) {
    const s = await viva(e, 'pendiente');
    const creada = await prueba.pagos.crearSuscripcion('token-de-prueba', {
      referencia: `corexa-sus-${s.id}`,
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: e.dia,
      correoPagador: 'socio@ejemplo.cl',
      urlAviso: 'https://example.test/aviso',
      urlVuelta: 'https://example.test/vuelta',
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proveedorSuscripcionId: creada.suscripcionId, proximoCargo: fechaADate(e.dia) },
    });
    return { id: s.id, proveedorId: creada.suscripcionId };
  }

  it('si el socio ya autorizó en Mercado Pago, la activa y dice "activado"', async () => {
    const e = await escenario();
    const { id, proveedorId } = await pendienteEnProveedor(e);
    prueba.pagos.autorizar(proveedorId);
    expect(await estadoDe(e.enlace.codigo)).toBe('activado');
    expect((await filas(e.membresia.id)).find((f) => f.id === id)?.estado).toBe('activa');
    // Volver a abrir la página sigue diciendo lo mismo.
    expect(await estadoDe(e.enlace.codigo)).toBe('activado');
  });

  it('si Mercado Pago todavía no la autoriza, dice "confirmando" y no la toca', async () => {
    const e = await escenario();
    const { id } = await pendienteEnProveedor(e);
    expect(await estadoDe(e.enlace.codigo)).toBe('confirmando');
    expect((await filas(e.membresia.id)).find((f) => f.id === id)?.estado).toBe('pendiente');
  });

  it('si Mercado Pago no responde, sigue "confirmando" en vez de dar por fallida la inscripción', async () => {
    const e = await escenario();
    await pendienteEnProveedor(e);
    prueba.pagos.fallarSiguiente(true);
    expect(await estadoDe(e.enlace.codigo)).toBe('confirmando');
  });

  it('si en Mercado Pago quedó cancelada, dice "no_activado"', async () => {
    const e = await escenario();
    const { proveedorId } = await pendienteEnProveedor(e);
    await prueba.pagos.actualizarSuscripcion('token-de-prueba', proveedorId, {
      estado: 'cancelada',
    });
    expect(await estadoDe(e.enlace.codigo)).toBe('no_activado');
  });

  it('sin ninguna inscripción, o con una cancelada en Corexa, dice "no_activado"', async () => {
    const e = await escenario();
    expect(await estadoDe(e.enlace.codigo)).toBe('no_activado');
    await viva(e, 'cancelada');
    expect(await estadoDe(e.enlace.codigo)).toBe('no_activado');
  });

  it('con el cobro automático activo dice "activado"', async () => {
    const e = await escenario();
    await viva(e, 'activa');
    expect(await estadoDe(e.enlace.codigo)).toBe('activado');
  });

  it('un código inexistente no revela nada: 404 igual que las otras rutas de la página', async () => {
    const respuesta = await revisar('A'.repeat(22));
    expect(respuesta.statusCode).toBe(404);
  });

  it('no mira la inscripción de otro socio ni de otro gimnasio', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    await viva(ajeno, 'activa');
    expect(await estadoDe(e.enlace.codigo)).toBe('no_activado');
  });
});
