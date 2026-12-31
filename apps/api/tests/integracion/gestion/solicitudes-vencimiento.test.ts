import {
  ACCIONES_AUDITORIA,
  AVISO_SOLICITUD,
  dateAFecha,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
  type Solicitud,
} from '@corexa/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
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
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * El staff y el entrenador piden cambios de vencimiento; los resuelve solo el administrador
 * (diseño 2026-12-30). Fechas relativas a hoy, con el reloj detenido al mediodía.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

const HOY = hoyEnChile();
const dia = (dias: number) => sumarDias(HOY, dias);
const masMeses = (fecha: FechaISO, meses: number) => sumarMesesConDia(fecha, meses, diaDe(fecha));
const PRECIO = 25_000;
const MOTIVO = 'Avisó que no vendría';
/** Vence hace 10 días: debe un mes. */
const DEBE_UNO = dia(-10);
const OTRA_FECHA =
  'El vencimiento cambió mientras mirabas esta página. Recárgala y revisa antes de guardar.';

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${HOY}T15:00:00Z`) });
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  vi.useRealTimers();
});

async function tokenDe(email: string) {
  return accessTokenDe(await login(prueba.app, email, PASSWORD_DE_PRUEBA, ipNueva()));
}

async function usuarioConSesion(gimnasioId: string, rol: 'admin' | 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return { ...usuario, token: await tokenDe(usuario.email) };
}

/** Un gimnasio con sus tres roles y un socio con membresía vencida. */
async function escenario({ porDias = false } = {}) {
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
      inicio: fechaADate(masMeses(DEBE_UNO, -6)),
      vencimiento: fechaADate(DEBE_UNO),
      diaPago: porDias ? null : diaDe(DEBE_UNO),
    },
  });
  return {
    gimnasio,
    admin: { ...admin, token: await tokenDe(admin.email) },
    staff: await usuarioConSesion(gimnasio.id, 'staff'),
    entrenador: await usuarioConSesion(gimnasio.id, 'entrenador'),
    plan,
    socio,
    membresia,
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

async function llamar(metodo: 'GET' | 'POST' | 'PUT', url: string, token: string, cuerpo?: object) {
  const respuesta = await prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    remoteAddress: ipNueva(),
    ...(cuerpo === undefined ? {} : { payload: cuerpo }),
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
}

const conDeuda = (e: Escenario, opcion: object, extra: object = {}) => ({
  tipo: 'congelar_con_deuda',
  socioId: e.socio.id,
  opcion,
  vencimientoEsperado: DEBE_UNO,
  motivo: MOTIVO,
  ...extra,
});
const otraFecha = (e: Escenario, vencimiento: FechaISO = dia(10)) => ({
  tipo: 'cambiar_vencimiento',
  socioId: e.socio.id,
  vencimiento,
  vencimientoEsperado: DEBE_UNO,
  motivo: MOTIVO,
});
const UN_MES = { tipo: 'meses', meses: 1 };

const pedir = (token: string, cuerpo: object) => llamar('POST', '/v1/solicitudes', token, cuerpo);
async function pedida(token: string, cuerpo: object): Promise<Solicitud> {
  const r = await pedir(token, cuerpo);
  expect(r.statusCode, r.body).toBe(201);
  return r.json<{ solicitud: Solicitud }>().solicitud;
}
const resolver = (token: string, id: string, decision: object = { decision: 'aprobar' }) =>
  llamar('POST', `/v1/solicitudes/${id}/resolver`, token, decision);
async function resuelta(token: string, id: string, decision?: object): Promise<Solicitud> {
  const r = await resolver(token, id, decision);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<{ solicitud: Solicitud }>().solicitud;
}

const guardada = (e: Escenario) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
const ajustesDe = (e: Escenario) =>
  migrador.prisma.ajusteVencimiento.findMany({ where: { membresiaId: e.membresia.id } });
const sinCambios = async (e: Escenario) => {
  const m = await guardada(e);
  expect([m.estado, dateAFecha(m.vencimiento)]).toEqual(['activa', DEBE_UNO]);
  expect(await ajustesDe(e)).toHaveLength(0);
};
const vino = (e: Escenario, fecha: FechaISO) =>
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
    },
  });
const total = async (token: string) =>
  (await llamar('GET', '/v1/solicitudes/pendientes/total', token)).json<{ total: number }>().total;

/** Cada forma de pedir, con lo que se ve mientras espera, resuelta y lo que hace al aprobar. */
const CASOS = [
  {
    nombre: 'no cobrar meses',
    porDias: false,
    cuerpo: (e: Escenario) => conDeuda(e, UN_MES),
    espera: {
      opcion: 'meses',
      desde: DEBE_UNO,
      hasta: masMeses(DEBE_UNO, 1),
      vencimientoAntes: DEBE_UNO,
      vencimientoDespues: masMeses(DEBE_UNO, 1),
      dejaDeCobrar: PRECIO,
      ingresos: 1,
    },
    pedido: { opcion: 'meses', desde: DEBE_UNO, hasta: masMeses(DEBE_UNO, 1) },
    estado: 'activa',
    vencimiento: masMeses(DEBE_UNO, 1),
    ajuste: 'meses_no_cobrados',
  },
  {
    nombre: 'no cobrar días',
    porDias: true,
    cuerpo: (e: Escenario) => conDeuda(e, { tipo: 'dias', desde: DEBE_UNO, hasta: HOY }),
    espera: {
      opcion: 'dias',
      desde: DEBE_UNO,
      hasta: HOY,
      vencimientoAntes: DEBE_UNO,
      vencimientoDespues: HOY,
      dejaDeCobrar: PRECIO,
      ingresos: 1,
    },
    pedido: { opcion: 'dias', desde: DEBE_UNO, hasta: HOY },
    estado: 'activa',
    vencimiento: HOY,
    ajuste: 'meses_no_cobrados',
  },
  {
    nombre: 'congelar con deuda',
    porDias: false,
    cuerpo: (e: Escenario) => conDeuda(e, { tipo: 'congelar', desde: DEBE_UNO }),
    espera: {
      opcion: 'congelar',
      desde: DEBE_UNO,
      hasta: null,
      vencimientoAntes: DEBE_UNO,
      vencimientoDespues: null,
      dejaDeCobrar: PRECIO,
      ingresos: 1,
    },
    pedido: { opcion: 'congelar', desde: DEBE_UNO, hasta: null },
    estado: 'congelada',
    vencimiento: DEBE_UNO,
    ajuste: null,
  },
  {
    nombre: 'cambiar el vencimiento',
    porDias: false,
    cuerpo: (e: Escenario) => otraFecha(e),
    espera: {
      opcion: 'fecha',
      desde: null,
      hasta: null,
      vencimientoAntes: DEBE_UNO,
      vencimientoDespues: dia(10),
      dejaDeCobrar: PRECIO,
      ingresos: 1,
    },
    pedido: { opcion: 'fecha', desde: null, hasta: null, vencimientoDespues: dia(10) },
    estado: 'activa',
    vencimiento: dia(10),
    ajuste: 'correccion',
  },
  {
    // Solo suma lo que debe hoy: los meses que aún no debe se ven en las dos fechas.
    nombre: 'cambiar el vencimiento a varios meses más',
    porDias: false,
    cuerpo: (e: Escenario) => otraFecha(e, masMeses(HOY, 6)),
    espera: {
      opcion: 'fecha',
      desde: null,
      hasta: null,
      vencimientoAntes: DEBE_UNO,
      vencimientoDespues: masMeses(HOY, 6),
      dejaDeCobrar: PRECIO,
      ingresos: 1,
    },
    pedido: { opcion: 'fecha', desde: null, hasta: null, vencimientoDespues: masMeses(HOY, 6) },
    estado: 'activa',
    vencimiento: masMeses(HOY, 6),
    ajuste: 'correccion',
  },
] as const;

const SOLO_LO_PEDIDO = {
  clase: 'vencimiento',
  vencimientoAntes: null,
  vencimientoDespues: null,
  dejaDeCobrar: null,
  ingresos: null,
};

describe.each(CASOS)('pedir: $nombre', (caso) => {
  it.each(['staff', 'entrenador'] as const)(
    'lo pide el %s y el administrador lo aprueba',
    async (rol) => {
      const e = await escenario({ porDias: caso.porDias });
      await vino(e, dia(-5));

      const solicitud = await pedida(e[rol].token, caso.cuerpo(e));
      expect(solicitud).toMatchObject({
        estado: 'pendiente',
        detalle: { clase: 'vencimiento', ...caso.espera },
      });
      expect(Date.parse(solicitud.venceEn) - Date.parse(solicitud.creadaEn)).toBe(86_400_000);
      await sinCambios(e);

      const aprobada = await resuelta(e.admin.token, solicitud.id);
      expect(aprobada).toMatchObject({ estado: 'aprobada', resultado: null });
      expect(aprobada.detalle).toEqual({ ...SOLO_LO_PEDIDO, ...caso.pedido });

      const m = await guardada(e);
      expect([m.estado, dateAFecha(m.vencimiento)]).toEqual([caso.estado, caso.vencimiento]);
      const ajustes = await ajustesDe(e);
      expect(ajustes.map((a) => [a.tipo, a.solicitadoPorId, a.registradoPorId])).toEqual(
        caso.ajuste === null ? [] : [[caso.ajuste, e[rol].id, e.admin.id]],
      );
      const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
        where: {
          gimnasioId: e.gimnasio.id,
          accion:
            caso.ajuste === null
              ? ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR
              : ACCIONES_AUDITORIA.MEMBRESIA_AJUSTAR_VENCIMIENTO,
        },
      });
      expect(auditoria.usuarioId).toBe(e.admin.id);
      expect(auditoria.datos).toMatchObject({ solicitadoPorId: e[rol].id });
    },
  );
});

describe('quién puede pedir y resolver', () => {
  it('el ensayo devuelve el mismo error que tendría el administrador', async () => {
    const e = await escenario();
    const directo = await llamar('PUT', `/v1/socios/${e.socio.id}/vencimiento`, e.admin.token, {
      ajuste: { tipo: 'meses', meses: 5 },
      vencimientoEsperado: DEBE_UNO,
      motivo: MOTIVO,
    });
    const alPedir = await pedir(e.staff.token, conDeuda(e, { tipo: 'meses', meses: 5 }));

    expect(alPedir.statusCode).toBe(400);
    expect(alPedir.json<{ error: object }>().error).toEqual(
      directo.json<{ error: object }>().error,
    );
    const vieja = await pedir(
      e.staff.token,
      conDeuda(e, UN_MES, { vencimientoEsperado: dia(-11) }),
    );
    expect([vieja.statusCode, vieja.body]).toEqual([409, expect.stringContaining(OTRA_FECHA)]);
    expect(await total(e.admin.token)).toBe(0);
  });

  it('el staff no puede pedir los otros siete tipos', async () => {
    const e = await escenario();
    const socioId = e.socio.id;
    const plan = { nombre: 'Verano', precio: 20_000, duracionDias: 30 };
    const otros = [
      { tipo: 'anular_pago', pagoId: randomUUID() },
      { tipo: 'autorizar_ingreso', socioId },
      { tipo: 'crear_plan', plan },
      { tipo: 'editar_plan', planId: e.plan.id, plan },
      { tipo: 'precio_especial', socioId, monto: 18_000 },
      { tipo: 'congelar', socioId, desde: HOY },
      { tipo: 'reactivar', socioId },
    ];
    for (const cuerpo of otros) {
      const r = await pedir(e.staff.token, { ...cuerpo, motivo: MOTIVO });
      expect(r.statusCode, cuerpo.tipo).toBe(403);
    }
    expect(await total(e.admin.token)).toBe(0);
  });

  it('el administrador no pide: lo hace directo', async () => {
    const e = await escenario();
    expect((await pedir(e.admin.token, otraFecha(e))).statusCode).toBe(403);
  });

  it.each([{ decision: 'aprobar' }, { decision: 'rechazar', motivo: 'No corresponde' }])(
    'ni el staff ni el entrenador resuelven ($decision), propia o ajena',
    async (decision) => {
      const e = await escenario();
      const otroStaff = await usuarioConSesion(e.gimnasio.id, 'staff');
      for (const cuerpo of [conDeuda(e, UN_MES), otraFecha(e)]) {
        const { id } = await pedida(e.staff.token, cuerpo);
        for (const token of [e.staff.token, otroStaff.token, e.entrenador.token]) {
          expect((await resolver(token, id, decision)).statusCode).toBe(403);
        }
      }
      await sinCambios(e);
      expect(await total(e.admin.token)).toBe(2);
    },
  );

  it('el contador del staff no las suma; el del administrador sí', async () => {
    const e = await escenario();
    await pedida(e.staff.token, otraFecha(e));
    await pedida(e.entrenador.token, {
      tipo: 'precio_especial',
      socioId: e.socio.id,
      monto: 18_000,
      motivo: MOTIVO,
    });
    expect(await total(e.staff.token)).toBe(1);
    expect(await total(e.admin.token)).toBe(2);
    // El staff las ve en la bandeja; el entrenador, solo la suya.
    const lista = async (token: string) =>
      (await llamar('GET', '/v1/solicitudes', token)).json<{ solicitudes: Solicitud[] }>()
        .solicitudes;
    expect(await lista(e.staff.token)).toHaveLength(2);
    expect(await lista(e.entrenador.token)).toHaveLength(1);
  });

  it('el push y el correo llegan solo a los administradores', async () => {
    const e = await escenario();
    const endpoint = (usuarioId: string) =>
      `https://fcm.googleapis.com/fcm/send/vencimiento-${usuarioId}`;
    await migrador.prisma.suscripcionPush.createMany({
      data: [e.admin.id, e.staff.id].map((usuarioId) => ({
        gimnasioId: e.gimnasio.id,
        usuarioId,
        endpoint: endpoint(usuarioId),
        p256dh: 'B'.repeat(87),
        auth: 'a'.repeat(22),
      })),
    });
    const sinAparato = await usuarioConSesion(e.gimnasio.id, 'admin');
    prueba.canales.push.enviados.length = 0;
    prueba.canales.correo.correos.length = 0;

    await pedida(e.entrenador.token, conDeuda(e, UN_MES));

    expect(prueba.canales.push.enviados.map((x) => x.destino.endpoint)).toEqual([
      endpoint(e.admin.id),
    ]);
    expect(prueba.canales.push.enviados[0]?.aviso).toEqual(AVISO_SOLICITUD);
    expect(prueba.canales.correo.correos.map((c) => c.destino)).toEqual([sinAparato.email]);
  });
});

describe('al resolver', () => {
  it('pedir, pagar y aprobar: no se aplica', async () => {
    const e = await escenario();
    const { id } = await pedida(e.staff.token, conDeuda(e, UN_MES));
    const pago = await llamar('POST', `/v1/socios/${e.socio.id}/pagos`, e.admin.token, {
      monto: PRECIO,
      medio: 'efectivo',
      fechaPago: HOY,
      // El de un pago es el vencimiento nuevo que mostró la pantalla.
      vencimientoEsperado: masMeses(DEBE_UNO, 1),
    });
    expect(pago.statusCode, pago.body).toBeLessThan(300);

    const r = await resuelta(e.admin.token, id);
    expect(r).toMatchObject({ estado: 'no_aplicable', resultado: OTRA_FECHA });
    expect(await ajustesDe(e)).toHaveLength(0);
  });

  it('de dos solicitudes sobre el mismo vencimiento, la segunda no se aplica', async () => {
    const e = await escenario();
    const primera = await pedida(e.staff.token, conDeuda(e, UN_MES));
    const segunda = await pedida(e.staff.token, otraFecha(e));

    expect((await resuelta(e.admin.token, primera.id)).estado).toBe('aprobada');
    expect(await resuelta(e.admin.token, segunda.id)).toMatchObject({
      estado: 'no_aplicable',
      resultado: OTRA_FECHA,
    });
    expect(await ajustesDe(e)).toHaveLength(1);
  });

  it('dos aprobaciones a la vez: una sola se aplica', async () => {
    const e = await escenario();
    const otro = await usuarioConSesion(e.gimnasio.id, 'admin');
    const { id } = await pedida(e.staff.token, conDeuda(e, UN_MES));

    const respuestas = await Promise.all([resolver(e.admin.token, id), resolver(otro.token, id)]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await ajustesDe(e)).toHaveLength(1);
  });

  it('rechazar no cambia nada', async () => {
    const e = await escenario();
    const { id } = await pedida(e.staff.token, otraFecha(e));
    const r = await resuelta(e.admin.token, id, { decision: 'rechazar', motivo: 'Debe pagar' });
    expect(r).toMatchObject({ estado: 'rechazada', motivoRechazo: 'Debe pagar' });
    await sinCambios(e);
  });

  it('vencida no cambia nada ni se puede aprobar', async () => {
    const e = await escenario();
    const { id } = await pedida(e.staff.token, otraFecha(e));
    await migrador.prisma.solicitudAprobacion.update({
      where: { id },
      data: { creadoEn: new Date(Date.now() - 2000), expiraEn: new Date(Date.now() - 1000) },
    });
    expect((await resolver(e.admin.token, id)).statusCode).toBe(409);
    await sinCambios(e);
  });
});

describe('pendientes en la ficha', () => {
  it('lista solo las que esperan sobre el vencimiento', async () => {
    const e = await escenario();
    const solicitud = await pedida(e.staff.token, otraFecha(e));
    await pedida(e.entrenador.token, {
      tipo: 'precio_especial',
      socioId: e.socio.id,
      monto: 18_000,
      motivo: MOTIVO,
    });
    const ver = async () =>
      (await llamar('GET', `/v1/socios/${e.socio.id}/vencimientos`, e.entrenador.token)).json<{
        pendientes: object[];
      }>().pendientes;

    expect(await ver()).toEqual([
      {
        id: solicitud.id,
        tipo: 'cambiar_vencimiento',
        detalle: solicitud.detalle,
        solicitante: { id: e.staff.id, nombre: e.staff.nombre },
        venceEn: solicitud.venceEn,
      },
    ]);
    await resuelta(e.admin.token, solicitud.id);
    expect(await ver()).toEqual([]);
  });
});
