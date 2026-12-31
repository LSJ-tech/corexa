import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  diaDe,
  fechaADate,
  formatearFecha,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type SocioDetalle,
} from '@corexa/shared';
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
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
  rutFicticio,
} from '../../apoyo/fabricas.js';
import { cifrar } from '../../../src/lib/cifrado.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';

/**
 * La invitación al cobro automático desde recepción: un correo con el enlace de pago del socio, que
 * se manda al darlo de alta (casilla de "Nuevo socio") o desde su ficha, una vez al día. No es el
 * consentimiento para cobrarle: ese lo da el socio en Mercado Pago.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const PRECIO = 25_000;
const hoy = () => hoyEnChile();

interface OpcionesGimnasio {
  /** El plan comercial no trae `cobro_automatico`. */
  sinFuncion?: boolean;
  /** El interruptor del cobro automático queda apagado. */
  interruptorApagado?: boolean;
}

async function gimnasio(opciones: OpcionesGimnasio = {}) {
  const { gimnasio: g, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const comercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones:
        opciones.sinFuncion === true ? ['cobro_en_linea'] : ['cobro_en_linea', 'cobro_automatico'],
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
      automaticoEncendido: opciones.interruptorApagado !== true,
    },
  });
  const planMensual = await migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const planTrimestral = await migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Trimestral ${randomUUID().slice(0, 6)}`,
      precio: 60_000,
      duracionDias: 90,
      duracionMeses: 3,
    },
  });
  const planPorDias = await migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Por días ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
    },
  });
  const token = accessTokenDe(await login(prueba.app, admin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  return { gimnasio: g, admin, planMensual, planTrimestral, planPorDias, token };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

/** Un usuario más del mismo gimnasio, con su sesión. */
async function usuarioDe(g: Gimnasio, rol: 'staff' | 'entrenador'): Promise<string> {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return accessTokenDe(await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()));
}

interface OpcionesSocio {
  vencimientoEnDias?: number;
  plan?: 'mensual' | 'trimestral' | 'por_dias';
  sinEmail?: boolean;
  aceptaCorreo?: boolean;
  /** Con una suscripción de cobro automático en este estado. */
  suscripcion?: 'activa' | 'pausada' | 'pendiente';
}

/** Un socio existente con su membresía, creado directo en la base. */
async function socio(g: Gimnasio, opciones: OpcionesSocio = {}) {
  const semilla = await crearSocio(migrador.prisma, g.gimnasio.id);
  const email = `${randomUUID()}@socio.cl`;
  const acepta = opciones.aceptaCorreo ?? true;
  const conCorreo = opciones.sinEmail !== true;
  const creado = await migrador.prisma.socio.update({
    where: { id: semilla.id },
    data: {
      nombre: 'Camila',
      email: conCorreo ? email : null,
      aceptaCorreo: conCorreo && acepta,
      aceptaCorreoEn: conCorreo && acepta ? new Date() : null,
    },
  });
  const plan =
    opciones.plan === 'trimestral'
      ? g.planTrimestral
      : opciones.plan === 'por_dias'
        ? g.planPorDias
        : g.planMensual;
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: creado.id,
    planId: plan.id,
    creadoPorId: g.admin.id,
  });
  const dia = sumarDias(hoy(), opciones.vencimientoEnDias ?? 30);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento: fechaADate(dia),
      diaPago: diaDe(dia),
    },
  });
  if (opciones.suscripcion !== undefined) {
    const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, creado.id);
    const fila = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado: opciones.suscripcion,
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: fila.id },
      data: { proximoCargo: fechaADate(dia) },
    });
  }
  return { socio: creado, email: conCorreo ? email : null, dia };
}

const invitar = (token: string, socioId: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/cobro-automatico/invitar`,
    headers: conToken(token),
    payload: {},
  });

/** Los correos de invitación que recibió esa dirección (la bienvenida no lleva enlace de pago). */
const invitacionesA = (correo: string) =>
  prueba.canales.correo.correos.filter((c) => c.destino === correo && c.texto.includes('/pagar/'));

const auditoria = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INVITAR },
    orderBy: { id: 'asc' },
  });

interface CuerpoAlta {
  email?: string | null;
  aceptaCorreo?: boolean;
  invitar?: boolean;
  planId?: string;
  pagaAhora?: boolean;
  inicio?: string;
}

async function alta(g: Gimnasio, c: CuerpoAlta = {}) {
  const email = c.email === undefined ? `${randomUUID()}@socio.cl` : c.email;
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/socios',
    headers: conToken(g.token),
    payload: {
      rut: rutFicticio(),
      nombre: 'Camila',
      apellido: 'Rojas',
      telefono: '+56912345678',
      email,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: c.aceptaCorreo ?? true,
      ...(c.invitar === undefined ? {} : { invitarCobroAutomatico: c.invitar }),
      membresia: {
        planId: c.planId ?? g.planMensual.id,
        inicio: c.inicio ?? hoy(),
        ...(c.pagaAhora === false
          ? {}
          : { primerPago: { monto: PRECIO, medio: 'efectivo', referencia: null } }),
      },
    },
  });
  await prueba.esperarSegundoPlano();
  return { respuesta, email };
}

describe('alta con la casilla "Enviar invitación al cobro automático"', () => {
  it('con "paga ahora" manda un correo con el enlace a /pagar/<código>, el monto y la fecha', async () => {
    const g = await gimnasio();
    const { respuesta, email } = await alta(g, { invitar: true });

    expect(respuesta.statusCode).toBe(201);
    const cuerpo = respuesta.json<{
      socio: { id: string; rut: string };
      invitacionCobroAutomatico: string;
    }>();
    expect(cuerpo.invitacionCobroAutomatico).toBe('enviada');
    const [correo, ...otros] = invitacionesA(email ?? '');
    expect(otros).toEqual([]);
    const enlace = await migrador.prisma.enlacePago.findFirstOrThrow({
      where: { socioId: cuerpo.socio.id, revocadoEn: null },
    });
    const url = `${prueba.config.APP_URL}/pagar/${enlace.codigo}`;
    const vence = formatearFecha(sumarMesesConDia(hoy(), 1, diaDe(hoy())));
    expect(correo?.texto).toBe(
      `Hola Camila, en ${g.gimnasio.nombre} puedes pagar tu plan de forma automática: se cobrará ` +
        `$25.000 cada mes en tu tarjeta, desde el ${vence}. Para activarlo, entra aquí: ${url}\n\n` +
        'Si no lo pediste, ignora este correo.',
    );
    expect(correo?.html).toContain(`href="${url}"`);
    const { codigoAvisos } = await migrador.prisma.socio.findUniqueOrThrow({
      where: { id: cuerpo.socio.id },
    });
    expect(correo?.baja?.pagina).toBe(`${prueba.config.APP_URL}/avisos-correo/${codigoAvisos}`);
    expect(JSON.stringify(cuerpo)).not.toContain(codigoAvisos);
    // Sin RUT ni teléfono, ni en el texto ni en el HTML.
    for (const texto of [correo?.texto, correo?.html]) {
      expect(texto).not.toContain(cuerpo.socio.rut);
      expect(texto).not.toContain('56912345678');
      expect(texto).not.toContain('912345678');
    }
  });

  it('un plan de varios meses dice "cada 3 meses"', async () => {
    const g = await gimnasio();
    const { respuesta, email } = await alta(g, { invitar: true, planId: g.planTrimestral.id });

    expect(respuesta.json<{ invitacionCobroAutomatico: string }>().invitacionCobroAutomatico).toBe(
      'enviada',
    );
    expect(invitacionesA(email ?? '')[0]?.texto).toContain('se cobrará $60.000 cada 3 meses');
  });

  it('sin la casilla no se manda ninguna invitación', async () => {
    const g = await gimnasio();
    const { respuesta, email } = await alta(g);

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json()).not.toHaveProperty('invitacionCobroAutomatico');
    expect(invitacionesA(email ?? '')).toHaveLength(0);
    expect(await auditoria(g.gimnasio.id)).toHaveLength(0);
  });

  it('sin consentimiento de correo no sale nada, el alta se guarda y la respuesta dice por qué', async () => {
    const g = await gimnasio();
    const { respuesta, email } = await alta(g, { invitar: true, aceptaCorreo: false });

    expect(respuesta.statusCode).toBe(201);
    const cuerpo = respuesta.json<{ socio: { id: string }; invitacionCobroAutomatico: string }>();
    expect(cuerpo.invitacionCobroAutomatico).toBe('sin_correo');
    expect(invitacionesA(email ?? '')).toHaveLength(0);
    expect(
      await migrador.prisma.socio.findUnique({ where: { id: cuerpo.socio.id } }),
    ).not.toBeNull();
    expect(await auditoria(g.gimnasio.id)).toHaveLength(0);
  });

  it('sin correo no sale nada, el alta se guarda y la respuesta dice por qué', async () => {
    const g = await gimnasio();
    const { respuesta } = await alta(g, { invitar: true, email: null, aceptaCorreo: false });

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<{ invitacionCobroAutomatico: string }>().invitacionCobroAutomatico).toBe(
      'sin_correo',
    );
  });

  it('un plan por días no ofrece la invitación: no sale nada y el alta se guarda', async () => {
    const g = await gimnasio();
    const { respuesta, email } = await alta(g, { invitar: true, planId: g.planPorDias.id });

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<{ invitacionCobroAutomatico: string }>().invitacionCobroAutomatico).toBe(
      'no_disponible',
    );
    expect(invitacionesA(email ?? '')).toHaveLength(0);
  });

  it('con vencimiento hoy (sin pago de partida) no se ofrece', async () => {
    // Reloj en un día 15: un día 31 no siempre hay un inicio que venza justo hoy.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${hoy().slice(0, 7)}-15T15:00:00Z`) });
    try {
      const g = await gimnasio();
      const { respuesta, email } = await alta(g, {
        invitar: true,
        pagaAhora: false,
        inicio: sumarMesesConDia(hoy(), -1, 15),
      });

      // El mes que partió hace un mes se da por pagado y vence hoy: el cobro empezaría hoy.
      expect(respuesta.statusCode).toBe(201);
      const cuerpo = respuesta.json<{
        socio: SocioDetalle;
        invitacionCobroAutomatico: string;
      }>();
      expect(cuerpo.socio.membresia?.vencimiento).toBe(hoy());
      expect(cuerpo.invitacionCobroAutomatico).toBe('no_disponible');
      expect(invitacionesA(email ?? '')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('con el interruptor apagado o el plan sin la función, no se ofrece', async () => {
    for (const opciones of [{ interruptorApagado: true }, { sinFuncion: true }]) {
      const g = await gimnasio(opciones);
      const { respuesta, email } = await alta(g, { invitar: true });
      expect(respuesta.statusCode).toBe(201);
      expect(
        respuesta.json<{ invitacionCobroAutomatico: string }>().invitacionCobroAutomatico,
      ).toBe('no_disponible');
      expect(invitacionesA(email ?? '')).toHaveLength(0);
    }
  });

  it('si el correo falla, el socio queda guardado y se puede reenviar desde la ficha', async () => {
    const g = await gimnasio();
    // Sin primer pago no hay aviso de pago: solo la bienvenida y la invitación usan el correo.
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true }, 2);
    const { respuesta, email } = await alta(g, { invitar: true, pagaAhora: false });

    expect(respuesta.statusCode).toBe(201);
    const cuerpo = respuesta.json<{ socio: { id: string }; invitacionCobroAutomatico: string }>();
    expect(cuerpo.invitacionCobroAutomatico).toBe('fallida');
    expect(invitacionesA(email ?? '')).toHaveLength(0);
    expect(
      await migrador.prisma.socio.findUnique({ where: { id: cuerpo.socio.id } }),
    ).not.toBeNull();
    expect(await migrador.prisma.membresia.count({ where: { socioId: cuerpo.socio.id } })).toBe(1);
    // Con un intento que falló (el de la bienvenida y el de la invitación), el día no se da por usado.
    const reenvio = await invitar(g.token, cuerpo.socio.id);
    expect(reenvio.statusCode).toBe(200);
    expect(reenvio.json()).toEqual({ resultado: 'enviada' });
    expect(invitacionesA(email ?? '')).toHaveLength(1);
  });

  it('la invitación sale con el primer pago ya aplicado', async () => {
    const g = await gimnasio();
    const { respuesta } = await alta(g, { invitar: true });
    const { socio: creado } = respuesta.json<{ socio: { id: string } }>();

    expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(1);
    expect((await auditoria(g.gimnasio.id))[0]?.entidadId).toBe(creado.id);
  });
});

describe('botón de la ficha', () => {
  it('manda la invitación, responde enviada y deja la auditoría sin el correo', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const respuesta = await invitar(g.token, s.socio.id);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ resultado: 'enviada' });
    const [correo] = invitacionesA(s.email ?? '');
    expect(correo?.texto).toContain(`${prueba.config.APP_URL}/pagar/`);
    expect(correo?.texto).toContain(`desde el ${formatearFecha(s.dia)}`);

    const filas = await auditoria(g.gimnasio.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      usuarioId: g.admin.id,
      entidad: 'socio',
      entidadId: s.socio.id,
    });
    expect(JSON.stringify(filas)).not.toContain(s.email ?? 'sin-correo');
    expect(JSON.stringify(filas)).not.toContain('@');
  });

  it('un segundo envío el mismo día responde 409 y no manda otro correo', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    expect((await invitar(g.token, s.socio.id)).statusCode).toBe(200);
    const segunda = await invitar(g.token, s.socio.id);

    expect(segunda.statusCode).toBe(409);
    expect(segunda.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
      'Ya le enviaste la invitación hoy. Puedes volver a enviarla mañana.',
    );
    expect(invitacionesA(s.email ?? '')).toHaveLength(1);
  });

  it('dos envíos a la vez mandan un solo correo', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const respuestas = await Promise.all([
      invitar(g.token, s.socio.id),
      invitar(g.token, s.socio.id),
    ]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(invitacionesA(s.email ?? '')).toHaveLength(1);
  });

  it('una invitación de ayer no impide la de hoy', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    await migrador.prisma.auditoria.create({
      data: {
        gimnasioId: g.gimnasio.id,
        accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INVITAR,
        entidad: 'socio',
        entidadId: s.socio.id,
        datos: { resultado: 'reservada' },
        creadoEn: new Date(Date.now() - 2 * 24 * 3_600_000),
      },
    });

    expect((await invitar(g.token, s.socio.id)).statusCode).toBe(200);
  });

  it('administrador, staff y entrenador pueden enviarla', async () => {
    const g = await gimnasio();
    const tokens = [g.token, await usuarioDe(g, 'staff'), await usuarioDe(g, 'entrenador')];
    for (const token of tokens) {
      const s = await socio(g);
      const respuesta = await invitar(token, s.socio.id);
      expect(respuesta.statusCode).toBe(200);
      expect(invitacionesA(s.email ?? '')).toHaveLength(1);
    }
  });

  it('sin sesión responde 401', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${s.socio.id}/cobro-automatico/invitar`,
      payload: {},
    });
    expect(respuesta.statusCode).toBe(401);
  });

  it('el gimnasio B no puede invitar a un socio de A: 404 y no sale nada', async () => {
    const a = await gimnasio();
    const b = await gimnasio();
    const s = await socio(a);
    const respuesta = await invitar(b.token, s.socio.id);

    expect(respuesta.statusCode).toBe(404);
    expect(invitacionesA(s.email ?? '')).toHaveLength(0);
    expect(await auditoria(a.gimnasio.id)).toHaveLength(0);
    expect(await auditoria(b.gimnasio.id)).toHaveLength(0);
  });

  it.each([
    ['un plan por días', { plan: 'por_dias' }],
    ['un vencimiento hoy', { vencimientoEnDias: 0 }],
    ['un plan ya vencido', { vencimientoEnDias: -3 }],
    ['una suscripción vigente', { suscripcion: 'activa' }],
    ['una suscripción pausada', { suscripcion: 'pausada' }],
  ] as const)('con %s no está disponible: 409 y no sale nada', async (_caso, opciones) => {
    const g = await gimnasio();
    const s = await socio(g, opciones);
    const respuesta = await invitar(g.token, s.socio.id);

    expect(respuesta.statusCode).toBe(409);
    expect(invitacionesA(s.email ?? '')).toHaveLength(0);
    expect(await auditoria(g.gimnasio.id)).toHaveLength(0);
  });

  it('un socio sin correo, o que no aceptó correo, responde 409 y dice por qué', async () => {
    const g = await gimnasio();
    const sinCorreo = await socio(g, { sinEmail: true });
    const sinConsentimiento = await socio(g, { aceptaCorreo: false });

    for (const s of [sinCorreo, sinConsentimiento]) {
      const respuesta = await invitar(g.token, s.socio.id);
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'El socio no tiene un correo con consentimiento para recibir avisos.',
      );
    }
    expect(await auditoria(g.gimnasio.id)).toHaveLength(0);
  });

  it('con el interruptor apagado o sin la función del plan responde 409', async () => {
    for (const opciones of [{ interruptorApagado: true }, { sinFuncion: true }]) {
      const g = await gimnasio(opciones);
      const s = await socio(g);
      expect((await invitar(g.token, s.socio.id)).statusCode).toBe(409);
      expect(invitacionesA(s.email ?? '')).toHaveLength(0);
    }
  });

  it('con el correo caído responde enviada: fallida y el día no se gasta', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    const primera = await invitar(g.token, s.socio.id);

    expect(primera.statusCode).toBe(200);
    expect(primera.json()).toEqual({ resultado: 'fallida' });
    expect((await invitar(g.token, s.socio.id)).json()).toEqual({ resultado: 'enviada' });
    expect(invitacionesA(s.email ?? '')).toHaveLength(1);
  });

  it('no manda el correo a una dirección que CORREO_SOLO_A no permite', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const antes = prueba.canales.correoPermitido;
    prueba.canales.correoPermitido = (destino) => destino === 'otra@example.com';
    try {
      const respuesta = await invitar(g.token, s.socio.id);
      expect(respuesta.json()).toEqual({ resultado: 'fallida' });
      expect(invitacionesA(s.email ?? '')).toHaveLength(0);
    } finally {
      prueba.canales.correoPermitido = antes;
    }
  });
});

describe('lo que la ficha y "Nuevo socio" saben', () => {
  const detalle = async (g: Gimnasio, id: string) =>
    (
      await prueba.app.inject({
        method: 'GET',
        url: `/v1/socios/${id}`,
        headers: conToken(g.token),
      })
    ).json<{ socio: { puedeInvitarCobroAutomatico: boolean } }>().socio.puedeInvitarCobroAutomatico;

  it('puedeInvitarCobroAutomatico es verdadero solo si la opción está disponible y hay correo con consentimiento', async () => {
    const g = await gimnasio();
    expect(await detalle(g, (await socio(g)).socio.id)).toBe(true);
    expect(await detalle(g, (await socio(g, { sinEmail: true })).socio.id)).toBe(false);
    expect(await detalle(g, (await socio(g, { aceptaCorreo: false })).socio.id)).toBe(false);
    expect(await detalle(g, (await socio(g, { plan: 'por_dias' })).socio.id)).toBe(false);
    expect(await detalle(g, (await socio(g, { vencimientoEnDias: 0 })).socio.id)).toBe(false);
    expect(await detalle(g, (await socio(g, { suscripcion: 'activa' })).socio.id)).toBe(false);
  });

  it('con el interruptor apagado el botón no aparece', async () => {
    const g = await gimnasio({ interruptorApagado: true });
    expect(await detalle(g, (await socio(g)).socio.id)).toBe(false);
  });

  it('"Nuevo socio" sabe si el gimnasio ofrece el cobro automático, incluso para el entrenador', async () => {
    const con = await gimnasio();
    const sin = await gimnasio({ interruptorApagado: true });
    const consulta = async (token: string) =>
      (
        await prueba.app.inject({
          method: 'GET',
          url: '/v1/socios/cobro-automatico/disponible',
          headers: conToken(token),
        })
      ).json<{ disponible: boolean }>();

    expect(await consulta(con.token)).toEqual({ disponible: true });
    expect(await consulta(await usuarioDe(con, 'entrenador'))).toEqual({ disponible: true });
    expect(await consulta(sin.token)).toEqual({ disponible: false });
  });
});
