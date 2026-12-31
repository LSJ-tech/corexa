import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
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
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * Mover un vencimiento sin un pago y congelar a quien debe (diseño 2026-12-30). Las fechas son
 * relativas a hoy, con el reloj de la API detenido al mediodía: no depende de la hora ni del día
 * del mes. Planes de 25.000; el gimnasio parte con 3 días de aviso y 5 de gracia.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

const HOY = hoyEnChile();
const dia = (dias: number) => sumarDias(HOY, dias);
/** `meses` después de `fecha`, conservando su día. */
const masMeses = (fecha: FechaISO, meses: number) => sumarMesesConDia(fecha, meses, diaDe(fecha));
const PRECIO = 25_000;
const MOTIVO = 'Avisó que no vendría';
const OTRA_FECHA =
  'El vencimiento cambió mientras mirabas esta página. Recárgala y revisa antes de guardar.';
const DEBE = 'Este socio debe: congelarlo necesita la aprobación de un administrador.';

/** Vence hace 10 días: debe un mes. */
const DEBE_UNO = dia(-10);
/** Vence hace dos meses y 10 días: debe tres. */
const DEBE_TRES = sumarDias(masMeses(HOY, -2), -10);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${HOY}T15:00:00Z`) });
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  vi.useRealTimers();
});

interface Opciones {
  vencimiento?: FechaISO;
  porDias?: boolean;
  precioEspecial?: number;
}

async function tokenDe(email: string) {
  return accessTokenDe(await login(prueba.app, email, PASSWORD_DE_PRUEBA, ipNueva()));
}

async function usuarioConSesion(gimnasioId: string, rol: 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return { ...usuario, token: await tokenDe(usuario.email) };
}

/** Un gimnasio con su admin y un socio con membresía. */
async function escenario(opciones: Opciones = {}) {
  const { vencimiento = DEBE_UNO, porDias = false, precioEspecial } = opciones;
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: 'Mensual',
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: porDias ? null : 1,
    },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: admin.id,
      inicio: fechaADate(masMeses(vencimiento, -6)),
      vencimiento: fechaADate(vencimiento),
      diaPago: porDias ? null : diaDe(vencimiento),
      ...(precioEspecial === undefined ? {} : { precioEspecial, motivoPrecioEspecial: 'Convenio' }),
    },
  });
  return { gimnasio, admin, socio, membresia, vencimiento, token: await tokenDe(admin.email) };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

async function pedir(method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: object) {
  const respuesta = await prueba.app.inject({
    method,
    url,
    headers: conToken(token),
    remoteAddress: ipNueva(),
    ...(payload === undefined ? {} : { payload }),
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
}

const ruta = (e: Escenario, resto = '') => `/v1/socios/${e.socio.id}${resto}`;

const ajustar = (e: Escenario, ajuste: object, extra: object = {}, token = e.token) =>
  pedir('PUT', ruta(e, '/vencimiento'), token, {
    ajuste,
    vencimientoEsperado: e.vencimiento,
    motivo: MOTIVO,
    ...extra,
  });
const unMes = { tipo: 'meses', meses: 1 };
const aLaFecha = (vencimiento: FechaISO) => ({ tipo: 'fecha', vencimiento });

const congelar = (e: Escenario, extra: object = {}, token = e.token) =>
  pedir('POST', ruta(e, '/congelar'), token, {
    desde: e.vencimiento,
    motivo: MOTIVO,
    vencimientoEsperado: e.vencimiento,
    ...extra,
  });
const reactivar = (e: Escenario, token = e.token) => pedir('POST', ruta(e, '/reactivar'), token);

const socioDe = (respuesta: Awaited<ReturnType<typeof pedir>>) => {
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<{ socio: SocioDetalle }>().socio;
};

const guardada = (e: Escenario) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
const vencimientoDe = async (e: Escenario) => dateAFecha((await guardada(e)).vencimiento);
const ajustesDe = (e: Escenario) =>
  migrador.prisma.ajusteVencimiento.findMany({
    where: { membresiaId: e.membresia.id },
    orderBy: { id: 'asc' },
  });
const pagosDe = (e: Escenario) =>
  migrador.prisma.pago.count({ where: { membresiaId: e.membresia.id } });

const vino = (e: Escenario, fecha: FechaISO, anulada = false) =>
  migrador.prisma.asistencia.create({
    data: {
      gimnasioId: e.gimnasio.id,
      socioId: e.socio.id,
      membresiaId: e.membresia.id,
      registradoEn: new Date(`${fecha}T15:00:00Z`),
      fecha: fechaADate(fecha),
      origen: 'recepcion',
      registradoPorId: e.admin.id,
      estadoCobranza: 'vencido',
      ...(anulada
        ? { anuladaEn: new Date(), anuladaPorId: e.admin.id, motivoAnulacion: 'Error' }
        : {}),
    },
  });

const morosos = async (e: Escenario) =>
  (await pedir('GET', '/v1/morosos', e.token)).body.includes(e.socio.id);

const pagarUnMes = (e: Escenario, vencimientoEsperado: FechaISO) =>
  pedir('POST', ruta(e, '/pagos'), e.token, {
    monto: PRECIO,
    medio: 'efectivo',
    fechaPago: HOY,
    vencimientoEsperado,
  });

describe('no cobrar meses', () => {
  it('el que debe un mes sale de Morosos sin ningún pago, y queda anotado', async () => {
    const e = await escenario();
    // El día del vencimiento está pagado y un ingreso anulado no cuenta.
    await vino(e, DEBE_UNO);
    await vino(e, dia(-8));
    await vino(e, HOY);
    await vino(e, dia(-7), true);
    expect(await morosos(e)).toBe(true);

    const socio = socioDe(await ajustar(e, unMes));

    const nuevo = masMeses(DEBE_UNO, 1);
    expect(socio).toMatchObject({ vencimiento: nuevo, estadoCobranza: 'al_dia' });
    expect(socio.membresia?.deuda).toMatchObject({ periodos: 0 });
    expect(await morosos(e)).toBe(false);
    expect(await pagosDe(e)).toBe(0);
    expect(await ajustesDe(e)).toMatchObject([
      {
        tipo: 'meses_no_cobrados',
        vencimientoAnterior: fechaADate(DEBE_UNO),
        vencimientoNuevo: fechaADate(nuevo),
        desde: fechaADate(DEBE_UNO),
        hasta: fechaADate(nuevo),
        ingresos: 2,
        motivo: MOTIVO,
        solicitadoPorId: null,
        registradoPorId: e.admin.id,
      },
    ]);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: {
        accion: ACCIONES_AUDITORIA.MEMBRESIA_AJUSTAR_VENCIMIENTO,
        entidadId: e.membresia.id,
      },
    });
    expect(auditoria.usuarioId).toBe(e.admin.id);
    expect(auditoria.datos).toEqual({
      socioId: e.socio.id,
      tipo: 'meses_no_cobrados',
      vencimiento: { antes: DEBE_UNO, despues: nuevo },
      desde: DEBE_UNO,
      hasta: nuevo,
      ingresos: 2,
      motivo: MOTIVO,
    });
  });

  it('el que debe tres y no se le cobra uno sigue debiendo dos', async () => {
    const e = await escenario({ vencimiento: DEBE_TRES });
    const socio = socioDe(await ajustar(e, unMes));
    expect(socio.vencimiento).toBe(masMeses(DEBE_TRES, 1));
    expect(socio.membresia?.deuda).toMatchObject({ periodos: 2 });
  });

  it('en un plan por días avanza los días del tramo', async () => {
    const e = await escenario({ porDias: true });
    const socio = socioDe(await ajustar(e, { tipo: 'dias', desde: DEBE_UNO, hasta: HOY }));
    expect(socio).toMatchObject({ vencimiento: HOY, estadoCobranza: 'por_vencer' });
    expect(await ajustesDe(e)).toMatchObject([
      { tipo: 'meses_no_cobrados', desde: fechaADate(DEBE_UNO), hasta: fechaADate(HOY) },
    ]);
  });

  it('un moroso que queda al día conserva su precio especial', async () => {
    const e = await escenario({ precioEspecial: 18_000 });
    const socio = socioDe(await ajustar(e, unMes));
    expect(socio.membresia?.precioEspecial).toEqual({ monto: 18_000, motivo: 'Convenio' });
  });

  it('pedir más meses de los que debe responde 400 y no cambia nada', async () => {
    const e = await escenario();
    const respuesta = await ajustar(e, { tipo: 'meses', meses: 2 });
    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.body).toContain('ajuste.meses');
    expect(await vencimientoDe(e)).toBe(DEBE_UNO);
    expect(await ajustesDe(e)).toEqual([]);
  });
});

describe('corregir el vencimiento', () => {
  it('hacia adelante anota el tramo; hacia atrás, sin tramo', async () => {
    const e = await escenario({ vencimiento: dia(10) });
    socioDe(await ajustar(e, aLaFecha(dia(25))));
    const socio = socioDe(await ajustar(e, aLaFecha(dia(5)), { vencimientoEsperado: dia(25) }));

    expect(socio.membresia).toMatchObject({ vencimiento: dia(5), diaPago: diaDe(dia(5)) });
    expect(await ajustesDe(e)).toMatchObject([
      { tipo: 'correccion', desde: fechaADate(dia(10)), hasta: fechaADate(dia(25)) },
      { tipo: 'correccion', desde: null, hasta: null, ingresos: 0 },
    ]);
  });

  it('con otra fecha en pantalla responde 409 y no cambia nada', async () => {
    const e = await escenario();
    const respuesta = await ajustar(e, unMes, { vencimientoEsperado: dia(-11) });
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.body).toContain(OTRA_FECHA);
    expect(await vencimientoDe(e)).toBe(DEBE_UNO);
  });

  it('sin motivo o sin la fecha de la pantalla responde 400', async () => {
    const e = await escenario();
    expect((await ajustar(e, unMes, { motivo: ' ' })).statusCode).toBe(400);
    expect((await ajustar(e, unMes, { vencimientoEsperado: undefined })).statusCode).toBe(400);
    expect(await vencimientoDe(e)).toBe(DEBE_UNO);
  });

  it('congelada responde 409', async () => {
    const e = await escenario();
    socioDe(await congelar(e));
    expect((await ajustar(e, unMes)).statusCode).toBe(409);
  });

  it('anular el pago anterior se rechaza, y funciona al devolver la fecha', async () => {
    const e = await escenario({ vencimiento: dia(10) });
    const pagado = masMeses(dia(10), 1);
    const pago = (await pagarUnMes(e, pagado)).json<{ pago: { id: string } }>().pago;
    socioDe(await ajustar(e, aLaFecha(sumarDias(pagado, 5)), { vencimientoEsperado: pagado }));
    const anular = () => pedir('POST', `/v1/pagos/${pago.id}/anular`, e.token, { motivo: 'Error' });
    expect((await anular()).statusCode).toBe(409);

    socioDe(await ajustar(e, aLaFecha(pagado), { vencimientoEsperado: sumarDias(pagado, 5) }));
    expect((await anular()).statusCode).toBe(200);
    expect(await vencimientoDe(e)).toBe(dia(10));
  });

  it('a la vez que un pago, uno de los dos recibe 409 y la fecha es coherente', async () => {
    const e = await escenario();
    const nuevo = masMeses(DEBE_UNO, 1);
    const [ajuste, pago] = await Promise.all([ajustar(e, unMes), pagarUnMes(e, nuevo)]);

    const ganoElAjuste = ajuste.statusCode === 200;
    expect([ajuste.statusCode, pago.statusCode]).toEqual(ganoElAjuste ? [200, 409] : [409, 201]);
    expect(await vencimientoDe(e)).toBe(nuevo);
    expect(await pagosDe(e)).toBe(ganoElAjuste ? 0 : 1);
    expect(await ajustesDe(e)).toHaveLength(ganoElAjuste ? 1 : 0);
  });

  it('el aviso pendiente del vencimiento anterior no sale', async () => {
    const e = await escenario();
    const socio = await migrador.prisma.socio.update({
      where: { id: e.socio.id },
      data: {
        email: `socia.${e.socio.id}@example.com`,
        aceptaCorreo: true,
        aceptaCorreoEn: new Date(),
      },
    });
    const aviso = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: e.gimnasio.id,
        membresiaId: e.membresia.id,
        tipo: 'moroso',
        numero: 1,
        fechaObjetivo: fechaADate(HOY),
        cicloVencimiento: fechaADate(DEBE_UNO),
        claveIdempotencia: `prueba:${e.membresia.id}`,
      },
    });
    socioDe(await ajustar(e, unMes));

    const resultado = await enviarRecordatorio(
      {
        prisma: prueba.prisma,
        canales: prueba.canales,
        whatsapp: null,
        enlaces: ENLACES_PRUEBA,
        ahora: new Date(),
      },
      { gimnasioId: e.gimnasio.id, id: aviso.id },
    );
    expect(resultado).toBe('omitido');
    expect(prueba.canales.correo.enviados.filter((m) => m.destino === socio.email)).toEqual([]);
  });

  it('al eliminar los datos del socio se borran los motivos', async () => {
    const e = await escenario();
    socioDe(await ajustar(e, unMes));
    const eliminado = await pedir('POST', ruta(e, '/eliminar-datos'), e.token, {
      rut: e.socio.rut,
    });
    expect(eliminado.statusCode, eliminado.body).toBe(200);

    expect(await ajustesDe(e)).toMatchObject([{ motivo: '(eliminado)' }]);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: {
        accion: ACCIONES_AUDITORIA.MEMBRESIA_AJUSTAR_VENCIMIENTO,
        entidadId: e.membresia.id,
      },
    });
    expect(auditoria.datos).toEqual({ redactado: true });
  });
});

describe('congelar a quien debe', () => {
  it('queda congelado y sin deuda, y al reactivar corre los 15 días congelados y se anota', async () => {
    const e = await escenario({ vencimiento: dia(-15) });
    await vino(e, dia(-3));

    const congelado = socioDe(await congelar(e));
    expect(congelado).toMatchObject({ estadoCobranza: 'congelado' });
    expect(await morosos(e)).toBe(false);
    expect(await ajustesDe(e)).toEqual([]);

    const socio = socioDe(await reactivar(e));
    expect(socio).toMatchObject({ vencimiento: HOY });
    expect(await ajustesDe(e)).toMatchObject([
      {
        tipo: 'reactivacion',
        vencimientoAnterior: fechaADate(dia(-15)),
        vencimientoNuevo: fechaADate(HOY),
        desde: fechaADate(dia(-15)),
        hasta: fechaADate(HOY),
        ingresos: 1,
        motivo: MOTIVO,
        registradoPorId: e.admin.id,
      },
    ]);
  });

  it('reactivar el mismo día que "desde" no anota nada y vuelve a deber', async () => {
    const e = await escenario();
    socioDe(await congelar(e, { desde: HOY }));
    const socio = socioDe(await reactivar(e));
    expect(socio).toMatchObject({ vencimiento: DEBE_UNO });
    expect(socio.membresia?.deuda).toMatchObject({ periodos: 1 });
    expect(await ajustesDe(e)).toEqual([]);
  });

  it('con otra fecha responde 409 y sin fecha, 400', async () => {
    const e = await escenario();
    const otra = await congelar(e, { vencimientoEsperado: dia(-11) });
    expect(otra.statusCode).toBe(409);
    expect(otra.body).toContain(OTRA_FECHA);
    const sin = await congelar(e, { vencimientoEsperado: undefined });
    expect(sin.statusCode).toBe(400);
    expect(sin.body).toContain('vencimientoEsperado');
    expect((await guardada(e)).estado).toBe('activa');
  });

  it('con otra fecha tampoco se congela a quien está al día', async () => {
    const e = await escenario({ vencimiento: dia(10) });
    const respuesta = await congelar(e, { desde: HOY, vencimientoEsperado: dia(11) });
    expect(respuesta.statusCode).toBe(409);
    expect((await guardada(e)).estado).toBe('activa');
  });
});

describe('quién puede', () => {
  it.each(['staff', 'entrenador'] as const)('%s no mueve un vencimiento', async (rol) => {
    const e = await escenario();
    const { token } = await usuarioConSesion(e.gimnasio.id, rol);
    expect((await ajustar(e, unMes, {}, token)).statusCode).toBe(403);
    expect(await vencimientoDe(e)).toBe(DEBE_UNO);
  });

  it('el staff no congela a quien debe, pero sí a quien está al día', async () => {
    const e = await escenario();
    const staff = await usuarioConSesion(e.gimnasio.id, 'staff');
    const respuesta = await congelar(e, {}, staff.token);
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.body).toContain(DEBE);
    expect((await guardada(e)).estado).toBe('activa');

    const alDia = await escenario({ vencimiento: dia(10) });
    const suStaff = await usuarioConSesion(alDia.gimnasio.id, 'staff');
    socioDe(await congelar(alDia, { desde: HOY, vencimientoEsperado: undefined }, suStaff.token));
  });

  it('el staff congela con fecha pasada a quien está al día; al reactivar queda anotado', async () => {
    const e = await escenario({ vencimiento: dia(10) });
    const staff = await usuarioConSesion(e.gimnasio.id, 'staff');
    socioDe(await congelar(e, { desde: dia(-7) }, staff.token));
    expect(await ajustesDe(e)).toEqual([]);

    const socio = socioDe(await reactivar(e, staff.token));
    expect(socio).toMatchObject({ vencimiento: dia(17) });
    expect(await ajustesDe(e)).toMatchObject([
      { tipo: 'reactivacion', motivo: MOTIVO, registradoPorId: staff.id },
    ]);
  });

  it('el entrenador no congela directo', async () => {
    const e = await escenario();
    const { token } = await usuarioConSesion(e.gimnasio.id, 'entrenador');
    expect((await congelar(e, {}, token)).statusCode).toBe(403);
    expect((await guardada(e)).estado).toBe('activa');
  });

  it('un socio de otro gimnasio o eliminado responde 404 en las tres rutas', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    const eliminado = await escenario();
    await migrador.prisma.socio.update({
      where: { id: eliminado.socio.id },
      data: { eliminadoEn: new Date() },
    });
    const casos = [
      { objetivo: ajeno, token: e.token },
      { objetivo: eliminado, token: eliminado.token },
    ];
    for (const { objetivo, token } of casos) {
      const respuestas = [
        await ajustar(objetivo, unMes, {}, token),
        await pedir('GET', ruta(objetivo, '/vencimientos'), token),
        await pedir(
          'GET',
          ruta(objetivo, `/vencimientos/ingresos?desde=${DEBE_UNO}&hasta=${HOY}`),
          token,
        ),
      ];
      expect(respuestas.map((r) => r.statusCode)).toEqual([404, 404, 404]);
      expect(await vencimientoDe(objetivo)).toBe(DEBE_UNO);
    }
  });

  it('no admite un gimnasio en el cuerpo', async () => {
    const e = await escenario();
    const ajeno = await escenario();
    const respuesta = await ajustar(e, unMes, { gimnasioId: ajeno.gimnasio.id });
    expect(respuesta.statusCode).toBe(400);
  });
});

describe('historial e ingresos', () => {
  it('lista los cambios del más nuevo al más antiguo, con nombres', async () => {
    const e = await escenario({ vencimiento: dia(10) });
    const entrenador = await usuarioConSesion(e.gimnasio.id, 'entrenador');
    socioDe(await ajustar(e, aLaFecha(dia(20))));
    socioDe(await ajustar(e, aLaFecha(dia(15)), { vencimientoEsperado: dia(20) }));

    const respuesta = await pedir('GET', ruta(e, '/vencimientos'), entrenador.token);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const { ajustes } = respuesta.json<{ ajustes: object[] }>();
    expect(ajustes).toMatchObject([
      { vencimientoNuevo: dia(15), desde: null, hasta: null },
      {
        tipo: 'correccion',
        vencimientoAnterior: dia(10),
        vencimientoNuevo: dia(20),
        desde: dia(10),
        hasta: dia(20),
        ingresos: 0,
        motivo: MOTIVO,
        solicitadoPor: null,
        registradoPor: e.admin.nombre,
      },
    ]);
  });

  it('entrega a lo más 20 cambios', async () => {
    const e = await escenario();
    await migrador.prisma.ajusteVencimiento.createMany({
      data: Array.from({ length: 21 }, () => ({
        gimnasioId: e.gimnasio.id,
        membresiaId: e.membresia.id,
        tipo: 'correccion',
        vencimientoAnterior: fechaADate(dia(-10)),
        vencimientoNuevo: fechaADate(dia(-9)),
        ingresos: 0,
        motivo: MOTIVO,
        registradoPorId: e.admin.id,
      })),
    });
    const respuesta = await pedir('GET', ruta(e, '/vencimientos'), e.token);
    expect(respuesta.json<{ ajustes: unknown[] }>().ajustes).toHaveLength(20);
  });

  it('cuenta los ingresos válidos después de "desde" y hasta "hasta"', async () => {
    const e = await escenario();
    await vino(e, DEBE_UNO);
    await vino(e, dia(-5));
    await vino(e, dia(-2));
    await vino(e, dia(-4), true);
    const respuesta = await pedir(
      'GET',
      ruta(e, `/vencimientos/ingresos?desde=${DEBE_UNO}&hasta=${dia(-2)}`),
      e.token,
    );
    expect(respuesta.json()).toEqual({ ingresos: 2 });
    const mala = await pedir('GET', ruta(e, '/vencimientos/ingresos?desde=ayer'), e.token);
    expect(mala.statusCode).toBe(400);
  });
});
