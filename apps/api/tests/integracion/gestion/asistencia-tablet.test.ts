import {
  ACCIONES_AUDITORIA,
  contenidoQr,
  fechaADate,
  hoyEnChile,
  MENSAJES_INGRESO,
  sumarDias,
  type RespuestaTablet,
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

const COOKIE_TABLET = 'corexa_tablet';

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  return {
    id: gimnasio.id,
    nombre: gimnasio.nombre,
    admin,
    plan,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function socio(
  g: Gimnasio,
  dias: number | null = 20,
  activo = true,
  estadoMembresia: 'activa' | 'congelada' = 'activa',
) {
  const creado = await crearSocio(migrador.prisma, g.id);
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: { nombre: 'Camila Andrea', apellido: 'Secreta', activo },
  });
  if (dias !== null) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: creado.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
      estado: estadoMembresia,
    });
    const vence = sumarDias(hoyEnChile(), dias);
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { inicio: fechaADate(sumarDias(vence, -30)), vencimiento: fechaADate(vence) },
    });
  }
  return creado;
}

const activar = (token: string, nombre = 'Tablet entrada') =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/dispositivos',
    headers: conToken(token),
    payload: { nombre },
  });

/** Activa una tablet y devuelve su id y su cookie. */
async function tablet(g: Gimnasio) {
  const respuesta = await activar(g.token);
  expect(respuesta.statusCode).toBe(201);
  const cookie = respuesta.cookies.find((c) => c.name === COOKIE_TABLET);
  return {
    respuesta,
    cookie,
    valor: cookie?.value ?? '',
    id: respuesta.json<{ dispositivo: { id: string } }>().dispositivo.id,
  };
}

const leer = (valor: string, codigo: string, conOrigen = origen) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/asistencia/tablet/ingresos',
    headers: { origin: conOrigen },
    cookies: { [COOKIE_TABLET]: valor },
    payload: { codigo },
  });

const estado = (valor: string) =>
  prueba.app.inject({
    method: 'GET',
    url: '/v1/asistencia/tablet/estado',
    headers: { origin: origen },
    cookies: { [COOKIE_TABLET]: valor },
  });

const cuantas = (gimnasioId: string) => migrador.prisma.asistencia.count({ where: { gimnasioId } });

describe('activar y revocar tablets', () => {
  it('entrega el token solo en una cookie HttpOnly acotada, y audita', async () => {
    const g = await gimnasio();
    const { cookie, respuesta, valor } = await tablet(g);

    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Strict',
      path: '/v1/asistencia/tablet',
    });
    expect(valor.length).toBeGreaterThan(40);
    expect(respuesta.body).not.toContain(valor);
    expect((await estado(valor)).json()).toEqual({ gimnasio: g.nombre });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_TABLET },
    });
    expect(JSON.stringify(auditoria)).not.toContain(valor);
  });

  it('solo el admin activa, lista y revoca; revocada deja de servir', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    expect((await activar(g.tokenStaff)).statusCode).toBe(403);
    const t = await tablet(g);
    const revocar = (token: string) =>
      prueba.app.inject({
        method: 'PATCH',
        url: `/v1/asistencia/dispositivos/${t.id}/revocar`,
        headers: conToken(token),
      });
    expect((await revocar(otro.token)).statusCode).toBe(404);
    expect((await revocar(g.token)).statusCode).toBe(200);

    const lista = await prueba.app.inject({
      method: 'GET',
      url: '/v1/asistencia/dispositivos',
      headers: conToken(g.token),
    });
    expect(lista.json()).toMatchObject({ dispositivos: [{ id: t.id, nombre: 'Tablet entrada' }] });
    const s = await socio(g);
    const respuesta = await leer(t.valor, contenidoQr(s.codigoAcceso));
    expect(respuesta.statusCode).toBe(401);
    expect(await cuantas(g.id)).toBe(0);
  });

  it('sigue funcionando si se desactiva el admin, y no si se desactiva el gimnasio', async () => {
    const g = await gimnasio();
    const t = await tablet(g);
    await migrador.prisma.usuario.update({ where: { id: g.admin.id }, data: { activo: false } });
    const s = await socio(g);
    expect((await leer(t.valor, contenidoQr(s.codigoAcceso))).statusCode).toBe(200);

    await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } });
    expect((await estado(t.valor)).statusCode).toBe(401);
  });
});

describe('lectura del QR en la tablet', () => {
  it.each([
    { caso: 'al día', dias: 20, tono: 'verde', mensaje: '¡Te damos la bienvenida, Camila!' },
    { caso: 'por vencer', dias: 2, tono: 'verde', mensaje: 'Tu plan vence el' },
    { caso: 'vencido', dias: -2, tono: 'ambar', mensaje: 'Tu plan está vencido' },
    { caso: 'moroso', dias: -30, tono: 'ambar', mensaje: 'Tu plan está vencido' },
    { caso: 'sin plan', dias: null, tono: 'ambar', mensaje: 'Pasa por recepción' },
  ])('socio $caso: registra y responde sin datos sensibles', async ({ dias, tono, mensaje }) => {
    const g = await gimnasio();
    const t = await tablet(g);
    const s = await socio(g, dias);

    const respuesta = await leer(t.valor, contenidoQr(s.codigoAcceso));

    expect(respuesta.statusCode).toBe(200);
    const cuerpo = respuesta.json<RespuestaTablet>();
    expect(cuerpo).toMatchObject({ resultado: 'registrado', tono, repetido: false });
    expect(cuerpo.mensaje).toContain(mensaje);
    expect(Object.keys(cuerpo).sort()).toEqual(['mensaje', 'repetido', 'resultado', 'tono']);
    for (const privado of ['Secreta', 'Andrea', s.rut, s.id, 'moroso', '$']) {
      expect(respuesta.body).not.toContain(privado);
    }
    const guardada = await migrador.prisma.asistencia.findFirstOrThrow({
      where: { socioId: s.id },
    });
    expect(guardada).toMatchObject({ origen: 'tablet', dispositivoId: t.id });
  });

  it('inactivo, código ajeno, regenerado o inválido: no registra', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const t = await tablet(g);
    const inactivo = await socio(g, 20, false);
    const ajeno = await socio(otro);
    const viejo = await socio(g);
    await migrador.prisma.$executeRaw`
      UPDATE socios SET codigo_acceso = generar_codigo_acceso() WHERE id = ${viejo.id}::uuid`;

    for (const codigo of [
      contenidoQr(inactivo.codigoAcceso),
      contenidoQr(ajeno.codigoAcceso),
      contenidoQr(viejo.codigoAcceso),
      'https://example.com',
    ]) {
      const respuesta = await leer(t.valor, codigo);
      expect(respuesta.json()).toMatchObject({ resultado: 'no_registrado', tono: 'gris' });
    }
    expect(await cuantas(g.id)).toBe(0);
    expect(await cuantas(otro.id)).toBe(0);
  });

  it('dos lecturas seguidas son un ingreso', async () => {
    const g = await gimnasio();
    const t = await tablet(g);
    const s = await socio(g);
    await leer(t.valor, contenidoQr(s.codigoAcceso));
    const segunda = await leer(t.valor, contenidoQr(s.codigoAcceso));
    expect(segunda.json()).toMatchObject({ resultado: 'registrado', repetido: true });
    expect(await cuantas(g.id)).toBe(1);
  });

  it('exige la cookie y un origen permitido; cookie y token no se intercambian', async () => {
    const g = await gimnasio();
    const t = await tablet(g);
    const s = await socio(g);
    const codigo = contenidoQr(s.codigoAcceso);

    expect((await leer('', codigo)).statusCode).toBe(401);
    expect((await leer(t.valor, codigo, 'https://otro.example')).statusCode).toBe(403);
    const conAcceso = await prueba.app.inject({
      method: 'POST',
      url: '/v1/asistencia/tablet/ingresos',
      headers: { ...conToken(g.token), origin: origen },
      payload: { codigo },
    });
    expect(conAcceso.statusCode).toBe(401);
    const conCookie = await prueba.app.inject({
      method: 'GET',
      url: '/v1/asistencia/hoy',
      cookies: { [COOKIE_TABLET]: t.valor },
    });
    expect(conCookie.statusCode).toBe(401);
    expect(await cuantas(g.id)).toBe(0);
    expect(prueba.lineasLog.join('')).not.toContain(s.codigoAcceso);
  });
});

describe('la tablet con el bloqueo del ingreso con deuda encendido', () => {
  async function conBloqueo() {
    const g = await gimnasio();
    await migrador.prisma.gimnasio.update({
      where: { id: g.id },
      data: { bloquearIngresoConDeuda: true },
    });
    return { g, t: await tablet(g) };
  }

  it.each([
    { caso: 'vencido dentro de los días de gracia', dias: -1, activo: true },
    { caso: 'moroso', dias: -30, activo: true },
    { caso: 'sin plan', dias: null, activo: true },
    { caso: 'inactivo', dias: 20, activo: false },
  ])('socio $caso: no registra y no dice quién es ni por qué', async ({ dias, activo }) => {
    const { g, t } = await conBloqueo();
    const s = await socio(g, dias, activo);

    const respuesta = await leer(t.valor, contenidoQr(s.codigoAcceso));

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({
      resultado: 'no_habilitado',
      tono: 'rojo',
      mensaje: MENSAJES_INGRESO.tabletNoHabilitado,
      repetido: false,
    });
    expect(respuesta.body).not.toContain('Camila');
    expect(await cuantas(g.id)).toBe(0);
    // El rechazo no deshace el "último uso" de la tablet.
    const dispositivo = await migrador.prisma.dispositivoAsistencia.findUniqueOrThrow({
      where: { id: t.id },
    });
    expect(dispositivo.ultimoUsoEn).not.toBeNull();
  });

  it.each([
    { caso: 'al día', dias: 20, membresia: 'activa', tono: 'verde' },
    { caso: 'que vence hoy', dias: 0, membresia: 'activa', tono: 'verde' },
    { caso: 'congelado', dias: -30, membresia: 'congelada', tono: 'ambar' },
  ] as const)('socio $caso: registra como siempre', async ({ dias, membresia, tono }) => {
    const { g, t } = await conBloqueo();
    const s = await socio(g, dias, true, membresia);

    const respuesta = await leer(t.valor, contenidoQr(s.codigoAcceso));

    expect(respuesta.json()).toMatchObject({ resultado: 'registrado', tono });
    expect(await cuantas(g.id)).toBe(1);
  });

  it('un código que no es del gimnasio sigue en gris, aunque ese socio deba', async () => {
    const { g, t } = await conBloqueo();
    const ajeno = await socio(await gimnasio(), -30);

    const respuesta = await leer(t.valor, contenidoQr(ajeno.codigoAcceso));

    expect(respuesta.json()).toMatchObject({ resultado: 'no_registrado', tono: 'gris' });
    expect(await cuantas(g.id)).toBe(0);
  });

  it('después del rechazo, un administrador lo autoriza desde la ficha y queda registrado', async () => {
    const { g, t } = await conBloqueo();
    const s = await socio(g, -30);
    await leer(t.valor, contenidoQr(s.codigoAcceso));

    const autorizado = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${s.id}/asistencias`,
      headers: conToken(g.token),
      payload: { autorizacion: { motivo: 'Paga hoy en recepción' } },
    });

    expect(autorizado.statusCode).toBe(201);
    const [ingreso] = await migrador.prisma.asistencia.findMany({ where: { gimnasioId: g.id } });
    expect(ingreso).toMatchObject({ socioId: s.id, origen: 'recepcion', alerta: 'con_deuda' });
  });
});
