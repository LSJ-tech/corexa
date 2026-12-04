import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  fechaADate,
  hoyEnChile,
  mensajeCartel,
  MENSAJES_INGRESO,
  sumarDias,
  type IngresoRegistrado,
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
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Bloqueo del ingreso con deuda (diseño 2026-12-03). El cartel solo pide el RUT: por eso quien
 * debe y quien no está inscrito reciben exactamente la misma respuesta.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

let direccion = 0;
/** Cada escenario usa su propia IP: así no comparten el límite de intentos. */
const otraIp = () => {
  direccion += 1;
  return `10.30.${String(Math.floor(direccion / 250))}.${String(direccion % 250)}`;
};

async function gimnasio(bloquear = true) {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  await migrador.prisma.gimnasio.update({
    where: { id: gimnasio.id },
    data: { bloquearIngresoConDeuda: bloquear },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  return {
    id: gimnasio.id,
    nombre: gimnasio.nombre,
    admin,
    staff,
    plan,
    ip: otraIp(),
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

/** Socio con un plan que vence en `dias` (null: sin plan). */
async function socio(
  g: Gimnasio,
  dias: number | null = 20,
  opciones: { activo?: boolean; congelada?: boolean } = {},
) {
  const creado = await crearSocio(migrador.prisma, g.id);
  if (opciones.activo === false) {
    await migrador.prisma.socio.update({ where: { id: creado.id }, data: { activo: false } });
  }
  if (dias !== null) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: creado.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      estado: opciones.congelada === true ? 'congelada' : 'activa',
    });
    const vence = sumarDias(hoyEnChile(), dias);
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { inicio: fechaADate(sumarDias(vence, -30)), vencimiento: fechaADate(vence) },
    });
  }
  return creado;
}

const ingresosDe = (gimnasioId: string) =>
  migrador.prisma.asistencia.findMany({ where: { gimnasioId }, orderBy: { id: 'asc' } });

const auditoriasDe = (gimnasioId: string, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId, accion }, orderBy: { id: 'asc' } });

// --- Cartel ------------------------------------------------------------------------------

async function crearCartel(g: Gimnasio): Promise<string> {
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/carteles',
    headers: conToken(g.tokenAdmin),
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ cartel: { codigo: string } }>().cartel.codigo;
}

function marcar(codigo: string, rut: string, ip: string) {
  return prueba.app.inject({
    method: 'POST',
    url: `/v1/asistencia/cartel/${codigo}/ingresos`,
    remoteAddress: ip,
    headers: { origin: origen },
    payload: { rut },
  });
}

const REGISTRADO = {
  mensaje: MENSAJES_INGRESO.registrado,
  resultado: 'registrado',
  tono: 'verde',
};
const NO_HABILITADO = {
  mensaje: MENSAJES_INGRESO.noHabilitado,
  resultado: 'no_habilitado',
  tono: 'rojo',
};

describe('cartel con el bloqueo encendido', () => {
  it.each([
    { caso: 'al día', dias: 20, opciones: {} },
    { caso: 'por vencer', dias: 2, opciones: {} },
    { caso: 'congelado', dias: 20, opciones: { congelada: true } },
  ])('socio $caso: registra el ingreso', async ({ dias, opciones }) => {
    const g = await gimnasio();
    const s = await socio(g, dias, opciones);
    const codigo = await crearCartel(g);

    const respuesta = await marcar(codigo, s.rut, g.ip);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual(REGISTRADO);
    expect(await ingresosDe(g.id)).toHaveLength(1);
  });

  it.each([
    { caso: 'vencido', dias: -2, opciones: {} },
    { caso: 'moroso', dias: -30, opciones: {} },
    { caso: 'sin plan', dias: null, opciones: {} },
    { caso: 'inactivo', dias: 20, opciones: { activo: false } },
  ])('socio $caso: no registra y recibe el mensaje firme', async ({ dias, opciones }) => {
    const g = await gimnasio();
    const s = await socio(g, dias, opciones);
    const codigo = await crearCartel(g);

    const respuesta = await marcar(codigo, s.rut, g.ip);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual(NO_HABILITADO);
    expect(await ingresosDe(g.id)).toHaveLength(0);
  });

  it('quien debe, quien no está inscrito y el RUT de otro gimnasio ven exactamente lo mismo', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const moroso = await socio(g, -30);
    const ajeno = await socio(otro);
    const codigo = await crearCartel(g);

    const respuestas = await Promise.all(
      [moroso.rut, ajeno.rut, '11111111-1'].map((rut) => marcar(codigo, rut, g.ip)),
    );

    for (const respuesta of respuestas) {
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.body).toBe(respuestas[0]?.body);
    }
    expect(respuestas[0]?.json()).toEqual(NO_HABILITADO);
    expect(await ingresosDe(g.id)).toHaveLength(0);
    expect(await ingresosDe(otro.id)).toHaveLength(0);
  });

  it('el mensaje no lleva nombres, montos ni la palabra "moroso"', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);
    const codigo = await crearCartel(g);

    const { mensaje } = (await marcar(codigo, s.rut, g.ip)).json<{ mensaje: string }>();

    expect(mensaje).not.toContain(s.nombre);
    expect(mensaje).not.toContain(s.apellido);
    expect(mensaje.toLowerCase()).not.toContain('moroso');
    expect(mensaje).not.toContain('$');
  });

  it('tarda al menos 400 ms también cuando no habilita', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);
    const codigo = await crearCartel(g);

    const inicio = performance.now();
    await marcar(codigo, s.rut, g.ip);

    expect(performance.now() - inicio).toBeGreaterThanOrEqual(390);
  });

  it('quien quedó habilitado tras pagar entra con la misma marca', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);
    const codigo = await crearCartel(g);
    expect((await marcar(codigo, s.rut, g.ip)).json()).toEqual(NO_HABILITADO);

    const vence = sumarDias(hoyEnChile(), 30);
    await migrador.prisma.membresia.updateMany({
      where: { socioId: s.id },
      data: { vencimiento: fechaADate(vence) },
    });
    expect((await marcar(codigo, s.rut, g.ip)).json()).toEqual(REGISTRADO);
    expect(await ingresosDe(g.id)).toHaveLength(1);
  });
});

describe('cartel con el bloqueo apagado', () => {
  it('registra a quien debe, con su alerta, y responde el mensaje neutro de siempre', async () => {
    const g = await gimnasio(false);
    const s = await socio(g, -30);
    const codigo = await crearCartel(g);

    const respuesta = await marcar(codigo, s.rut, g.ip);

    expect(respuesta.json()).toEqual({ mensaje: mensajeCartel(g.nombre) });
    const [ingreso] = await ingresosDe(g.id);
    expect(ingreso).toMatchObject({ socioId: s.id, alerta: 'con_deuda' });
  });
});

// --- Registro manual ---------------------------------------------------------------------

const registrar = (token: string, socioId: string, payload: object = {}) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/asistencias`,
    headers: conToken(token),
    payload,
  });

describe('registro manual con el bloqueo encendido', () => {
  it('al día entra con normalidad', async () => {
    const g = await gimnasio();
    const s = await socio(g, 20);

    const respuesta = await registrar(g.tokenStaff, s.id);

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<IngresoRegistrado>().asistencia.alerta).toBeNull();
  });

  it.each([
    { caso: 'vencido', dias: -2, opciones: {}, mensaje: MENSAJES_INGRESO.recepcionPorDeuda },
    { caso: 'moroso', dias: -30, opciones: {}, mensaje: MENSAJES_INGRESO.recepcionPorDeuda },
    { caso: 'sin plan', dias: null, opciones: {}, mensaje: MENSAJES_INGRESO.recepcionSinVigencia },
    {
      caso: 'inactivo',
      dias: 20,
      opciones: { activo: false },
      mensaje: MENSAJES_INGRESO.recepcionSinVigencia,
    },
  ])(
    'socio $caso: responde 409 con el motivo y no registra',
    async ({ dias, opciones, mensaje }) => {
      const g = await gimnasio();
      const s = await socio(g, dias, opciones);

      // Ni siquiera confirmando que está inactivo: con el bloqueo, solo lo autoriza un administrador.
      for (const payload of [{}, { confirmarInactivo: true }]) {
        const respuesta = await registrar(g.tokenStaff, s.id, payload);
        expect(respuesta.statusCode).toBe(409);
        expect(respuesta.json()).toMatchObject({
          error: { codigo: CODIGOS_ERROR.INGRESO_NO_HABILITADO, mensaje },
        });
      }
      expect(await ingresosDe(g.id)).toHaveLength(0);
    },
  );

  it('el administrador lo autoriza con un motivo, y queda auditado', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);

    const respuesta = await registrar(g.tokenAdmin, s.id, {
      autorizacion: { motivo: 'Pagó en efectivo, regulariza hoy' },
    });

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<IngresoRegistrado>().asistencia).toMatchObject({
      origen: 'recepcion',
      alerta: 'con_deuda',
    });
    const [autorizada] = await auditoriasDe(g.id, ACCIONES_AUDITORIA.ASISTENCIA_AUTORIZAR);
    expect(autorizada).toMatchObject({
      usuarioId: g.admin.id,
      datos: { socioId: s.id, alerta: 'con_deuda', motivo: 'Pagó en efectivo, regulariza hoy' },
    });
    expect(await auditoriasDe(g.id, ACCIONES_AUDITORIA.ASISTENCIA_MANUAL)).toHaveLength(0);
  });

  it('el entrenador no puede autorizar, aunque mande el motivo', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);

    const respuesta = await registrar(g.tokenStaff, s.id, { autorizacion: { motivo: 'Es amigo' } });

    expect(respuesta.statusCode).toBe(403);
    expect(await ingresosDe(g.id)).toHaveLength(0);
    expect(await auditoriasDe(g.id, ACCIONES_AUDITORIA.ASISTENCIA_AUTORIZAR)).toHaveLength(0);
  });

  it('la autorización pide un motivo con sentido', async () => {
    const g = await gimnasio();
    const s = await socio(g, -30);

    for (const autorizacion of [
      { motivo: '' },
      { motivo: 'ab' },
      { motivo: 'x'.repeat(301) },
      {},
    ]) {
      expect((await registrar(g.tokenAdmin, s.id, { autorizacion })).statusCode).toBe(400);
    }
    expect(await ingresosDe(g.id)).toHaveLength(0);
  });

  it('autorizar a un socio que no lo necesita queda como un registro manual común', async () => {
    const g = await gimnasio();
    const s = await socio(g, 20);

    const respuesta = await registrar(g.tokenAdmin, s.id, {
      autorizacion: { motivo: 'Por si acaso' },
    });

    expect(respuesta.statusCode).toBe(201);
    expect(await auditoriasDe(g.id, ACCIONES_AUDITORIA.ASISTENCIA_AUTORIZAR)).toHaveLength(0);
    expect(await auditoriasDe(g.id, ACCIONES_AUDITORIA.ASISTENCIA_MANUAL)).toHaveLength(1);
  });
});

describe('registro manual con el bloqueo apagado', () => {
  it('no cambia nada: registra a quien debe con su alerta', async () => {
    const g = await gimnasio(false);
    const s = await socio(g, -30);

    const respuesta = await registrar(g.tokenStaff, s.id);

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<IngresoRegistrado>().asistencia.alerta).toBe('con_deuda');
  });

  it('un socio inactivo sigue pidiendo confirmación', async () => {
    const g = await gimnasio(false);
    const s = await socio(g, 20, { activo: false });

    const sin = await registrar(g.tokenStaff, s.id);
    expect(sin.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.SOCIO_INACTIVO } });
    const con = await registrar(g.tokenStaff, s.id, { confirmarInactivo: true });
    expect(con.statusCode).toBe(201);
  });
});

// --- Interruptor en la configuración -----------------------------------------------------

const guardar = (token: string, payload: object) =>
  prueba.app.inject({
    method: 'PATCH',
    url: '/v1/configuracion',
    headers: conToken(token),
    payload,
  });

const bloqueoGuardado = async (id: string) =>
  (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id } })).bloquearIngresoConDeuda;

describe('interruptor del bloqueo en la configuración', () => {
  it('el admin lo enciende y lo apaga, con auditoría de antes y después', async () => {
    const g = await gimnasio(false);

    const encendido = await guardar(g.tokenAdmin, {
      diasAviso: 3,
      diasGracia: 5,
      bloquearIngresoConDeuda: true,
    });
    expect(encendido.statusCode).toBe(200);
    expect(encendido.json()).toEqual({
      configuracion: { diasAviso: 3, diasGracia: 5, bloquearIngresoConDeuda: true },
    });
    expect(await bloqueoGuardado(g.id)).toBe(true);

    await guardar(g.tokenAdmin, { diasAviso: 3, diasGracia: 5, bloquearIngresoConDeuda: false });
    expect(await bloqueoGuardado(g.id)).toBe(false);

    const registros = await auditoriasDe(g.id, ACCIONES_AUDITORIA.CONFIGURACION_EDITAR);
    expect(registros.map((r) => r.datos)).toEqual([
      { bloquearIngresoConDeuda: { antes: false, despues: true } },
      { bloquearIngresoConDeuda: { antes: true, despues: false } },
    ]);
  });

  it('guardar solo los días no cambia el bloqueo', async () => {
    const g = await gimnasio(true);

    const respuesta = await guardar(g.tokenAdmin, { diasAviso: 7, diasGracia: 2 });

    expect(respuesta.json()).toEqual({
      configuracion: { diasAviso: 7, diasGracia: 2, bloquearIngresoConDeuda: true },
    });
    expect(await bloqueoGuardado(g.id)).toBe(true);
  });

  it('el entrenador no puede cambiarlo', async () => {
    const g = await gimnasio(false);

    const respuesta = await guardar(g.tokenStaff, {
      diasAviso: 3,
      diasGracia: 5,
      bloquearIngresoConDeuda: true,
    });

    expect(respuesta.statusCode).toBe(403);
    expect(await bloqueoGuardado(g.id)).toBe(false);
  });

  it('solo afecta al gimnasio de la sesión', async () => {
    const a = await gimnasio(false);
    const b = await gimnasio(false);
    const moroso = await socio(b, -30);
    const codigoB = await crearCartel(b);

    await guardar(a.tokenAdmin, { diasAviso: 3, diasGracia: 5, bloquearIngresoConDeuda: true });

    expect(await bloqueoGuardado(b.id)).toBe(false);
    expect((await marcar(codigoB, moroso.rut, b.ip)).json()).toEqual({
      mensaje: mensajeCartel(b.nombre),
    });
  });

  it('rechaza un valor que no es booleano', async () => {
    const g = await gimnasio(false);

    for (const valor of ['true', 1, null]) {
      const respuesta = await guardar(g.tokenAdmin, {
        diasAviso: 3,
        diasGracia: 5,
        bloquearIngresoConDeuda: valor,
      });
      expect(respuesta.statusCode).toBe(400);
    }
    expect(await bloqueoGuardado(g.id)).toBe(false);
  });
});
