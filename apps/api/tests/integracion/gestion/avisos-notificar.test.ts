import { AVISO_SOLICITUD, dateAFecha, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import type { CanalPush } from '../../../src/modules/avisos/canal-push.js';
import { CanalPushApagado } from '../../../src/modules/avisos/push-fake.js';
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

/**
 * Avisos de una solicitud nueva (diseño 2026-12-05, etapa 2): un push a cada aparato activo de
 * quien resuelve, y un correo solo a quien no tiene ninguno (salvo en un ingreso). Un aviso caído
 * nunca impide crear la solicitud, y ninguno lleva datos del socio.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let contador = 0;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

function nuevoEndpoint(): string {
  contador += 1;
  return `https://fcm.googleapis.com/fcm/send/notificar-${String(contador)}-${String(Date.now())}`;
}

/** Un aparato activo (o dado de baja) de un usuario, guardado directo en la base. */
async function aparato(gimnasioId: string, usuarioId: string, activa = true) {
  return migrador.prisma.suscripcionPush.create({
    data: {
      gimnasioId,
      usuarioId,
      endpoint: nuevoEndpoint(),
      p256dh: 'B'.repeat(87),
      auth: 'a'.repeat(22),
      activa,
    },
  });
}

/** Administrador, staff, entrenador que pide, un socio con un pago y el bloqueo encendido. */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  await migrador.prisma.gimnasio.update({
    where: { id: gimnasio.id },
    data: { bloquearIngresoConDeuda: true },
  });
  const passwordHash = await hashearPassword(PASSWORD_DE_PRUEBA);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.updateMany({
    where: { id: { in: [staff.id, entrenador.id] } },
    data: { passwordHash },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  const pago = await migrador.prisma.pago.create({
    data: {
      gimnasioId: gimnasio.id,
      membresiaId: membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: admin.id,
      vencimientoAnterior: fechaADate(sumarDias(dateAFecha(membresia.vencimiento), -30)),
      vencimientoNuevo: membresia.vencimiento,
    },
  });
  const tokenEntrenador = accessTokenDe(await login(prueba.app, entrenador.email));
  return { gimnasio, admin, staff, entrenador, socio, pago, tokenEntrenador };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const pedirAnulacion = (e: Escenario) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/solicitudes',
    headers: conToken(e.tokenEntrenador),
    payload: { tipo: 'anular_pago', pagoId: e.pago.id, motivo: 'Cobro doble de Camila Fuentes' },
  });

const pedirIngreso = (e: Escenario) =>
  prueba.app.inject({
    method: 'POST',
    url: '/v1/solicitudes',
    headers: conToken(e.tokenEntrenador),
    payload: { tipo: 'autorizar_ingreso', socioId: e.socio.id, motivo: 'Dice que pagó en caja' },
  });

/** Pide y espera a que terminen los avisos, que salen después de responder. */
async function pedir(
  pedirUna: (e: Escenario) => ReturnType<typeof pedirAnulacion>,
  e: Escenario,
): Promise<number> {
  const respuesta = await pedirUna(e);
  await prueba.esperarSegundoPlano();
  return respuesta.statusCode;
}

const destinosDePush = () => prueba.canales.push.enviados.map((envio) => envio.destino.endpoint);
const correosA = (email: string) =>
  prueba.canales.correo.correos.filter((c) => c.destino === email);

function limpiarEnviados(): void {
  prueba.canales.push.enviados.length = 0;
  prueba.canales.correo.correos.length = 0;
  prueba.lineasLog.length = 0;
}

describe('a quién le llega el push', () => {
  it('cada aparato activo de quien resuelve recibe uno, y el entrenador que pidió no', async () => {
    limpiarEnviados();
    const e = await escenario();
    const deAdmin = await aparato(e.gimnasio.id, e.admin.id);
    const deStaff = await aparato(e.gimnasio.id, e.staff.id);
    await aparato(e.gimnasio.id, e.entrenador.id);

    expect(await pedir(pedirAnulacion, e)).toBe(201);

    expect(destinosDePush().sort()).toEqual([deAdmin.endpoint, deStaff.endpoint].sort());
    for (const envio of prueba.canales.push.enviados) {
      expect(envio.aviso).toEqual(AVISO_SOLICITUD);
      expect(envio.opciones).toEqual({ vigenciaSegundos: 86_400, urgencia: 'normal' });
    }
  });

  it('no reciben nada: un aparato dado de baja, un usuario desactivado ni quien ya no aprueba', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id, false);
    const desactivado = await crearUsuario(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      rol: 'staff',
    });
    await aparato(e.gimnasio.id, desactivado.id);
    await migrador.prisma.usuario.update({
      where: { id: desactivado.id },
      data: { activo: false },
    });
    const exStaff = await crearUsuario(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      rol: 'entrenador',
    });
    await aparato(e.gimnasio.id, exStaff.id);

    await pedir(pedirAnulacion, e);

    expect(destinosDePush()).toEqual([]);
    // Ninguno de los tres es destinatario, así que tampoco hay correo para ellos.
    expect(correosA(desactivado.email)).toHaveLength(0);
    expect(correosA(exStaff.email)).toHaveLength(0);
  });

  it('el aparato de otro gimnasio no recibe nada', async () => {
    limpiarEnviados();
    const e = await escenario();
    const otro = await escenario();
    await aparato(otro.gimnasio.id, otro.admin.id);
    await aparato(e.gimnasio.id, e.admin.id);

    await pedir(pedirAnulacion, e);

    expect(prueba.canales.push.enviados).toHaveLength(1);
  });

  it('una persona con dos aparatos recibe dos avisos y ningún correo', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);
    await aparato(e.gimnasio.id, e.admin.id);

    await pedir(pedirAnulacion, e);

    expect(prueba.canales.push.enviados).toHaveLength(2);
    expect(correosA(e.admin.email)).toHaveLength(0);
  });
});

describe('el correo de respaldo', () => {
  it('sale solo a quien no tiene ningún aparato activo, genérico y con clave de idempotencia', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);

    const respuesta = await pedirAnulacion(e);
    await prueba.esperarSegundoPlano();
    const { solicitud } = respuesta.json<{ solicitud: { id: string } }>();

    expect(correosA(e.admin.email)).toHaveLength(0);
    const [correo] = correosA(e.staff.email);
    expect(correo?.asunto).toBe('Hay una solicitud por aprobar');
    expect(correo?.claveIdempotencia).toBe(`solicitud-${solicitud.id}-${e.staff.id}`);
    const todo = `${correo?.asunto ?? ''}${correo?.texto ?? ''}${correo?.html ?? ''}`;
    expect(todo).not.toContain('Camila');
    expect(todo).not.toContain('25.000');
    expect(correosA(e.entrenador.email)).toHaveLength(0);
  });

  it('no sale si la dirección no está permitida (CORREO_SOLO_A)', async () => {
    limpiarEnviados();
    const e = await escenario();
    const original = prueba.canales.correoPermitido;
    prueba.canales.correoPermitido = (destino) => destino !== e.staff.email;
    try {
      await pedir(pedirAnulacion, e);
    } finally {
      prueba.canales.correoPermitido = original;
    }
    expect(correosA(e.staff.email)).toHaveLength(0);
    expect(correosA(e.admin.email)).toHaveLength(1);
  });

  it('un aparato dado de baja cuenta como no tener ninguno', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.staff.id, false);
    await pedir(pedirAnulacion, e);
    expect(correosA(e.staff.email)).toHaveLength(1);
  });
});

describe('solicitudes de planes (etapa 3)', () => {
  it('al pedir crear un plan sale push a admin y staff y correo a quien no tiene aparato', async () => {
    limpiarEnviados();
    const e = await escenario();
    const deAdmin = await aparato(e.gimnasio.id, e.admin.id);

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/solicitudes',
      headers: conToken(e.tokenEntrenador),
      payload: {
        tipo: 'crear_plan',
        plan: { nombre: 'Plan Trimestral', precio: 60_000, duracionDias: 90 },
        motivo: 'Lo pidió un grupo de socios',
      },
    });
    await prueba.esperarSegundoPlano();

    expect(respuesta.statusCode).toBe(201);
    expect(destinosDePush()).toEqual([deAdmin.endpoint]);
    expect(prueba.canales.push.enviados[0]?.aviso).toEqual(AVISO_SOLICITUD);
    expect(correosA(e.admin.email)).toHaveLength(0);
    expect(correosA(e.staff.email)).toHaveLength(1);
    expect(correosA(e.entrenador.email)).toHaveLength(0);
  });
});

describe('solicitudes de ingreso', () => {
  it('llegan con urgencia alta y vigencia de 10 minutos, y sin correo para nadie', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);

    expect(await pedir(pedirIngreso, e)).toBe(201);

    expect(prueba.canales.push.enviados).toHaveLength(1);
    expect(prueba.canales.push.enviados[0]?.opciones).toEqual({
      vigenciaSegundos: 600,
      urgencia: 'high',
    });
    expect(prueba.canales.correo.correos).toHaveLength(0);
  });
});

describe('cuando un aviso falla', () => {
  it('un aparato que el servicio dice que ya no existe queda inactivo', async () => {
    limpiarEnviados();
    const e = await escenario();
    const caduco = await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: true, error: 'estado 410' });

    expect(await pedir(pedirAnulacion, e)).toBe(201);

    const fila = await migrador.prisma.suscripcionPush.findUniqueOrThrow({
      where: { id: caduco.id },
    });
    expect(fila.activa).toBe(false);
  });

  it('otro tipo de falla no desactiva el aparato', async () => {
    limpiarEnviados();
    const e = await escenario();
    const sigue = await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: false, error: 'estado 500' });

    expect(await pedir(pedirAnulacion, e)).toBe(201);

    const fila = await migrador.prisma.suscripcionPush.findUniqueOrThrow({
      where: { id: sigue.id },
    });
    expect(fila.activa).toBe(true);
  });

  it('un canal que lanza una excepción no cambia el 201 ni deja rastro en los registros', async () => {
    limpiarEnviados();
    const e = await escenario();
    const sigue = await aparato(e.gimnasio.id, e.admin.id);
    const original = prueba.canales.push;
    const roto: CanalPush = {
      modo: 'real',
      clavePublica: 'x',
      enviar: () => Promise.reject(new Error(`falla secreta en ${sigue.endpoint}`)),
    };
    Object.assign(prueba.canales, { push: roto });
    try {
      expect(await pedir(pedirAnulacion, e)).toBe(201);
    } finally {
      Object.assign(prueba.canales, { push: original });
    }
    expect(prueba.lineasLog.join(' ')).not.toContain(sigue.endpoint);
    const fila = await migrador.prisma.suscripcionPush.findUniqueOrThrow({
      where: { id: sigue.id },
    });
    expect(fila.activa).toBe(true);
  });
});

describe('cuando ningún push le llega a una persona', () => {
  it('si su único aparato ya no existe, recibe el correo de respaldo', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: true, error: 'estado 410' });

    await pedir(pedirAnulacion, e);

    expect(correosA(e.admin.email)).toHaveLength(1);
  });

  it('si el servicio de push falla (500), también recibe el correo y el aparato sigue activo', async () => {
    limpiarEnviados();
    const e = await escenario();
    const sigue = await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: false, error: 'estado 500' });

    await pedir(pedirAnulacion, e);

    expect(correosA(e.admin.email)).toHaveLength(1);
    const fila = await migrador.prisma.suscripcionPush.findUniqueOrThrow({
      where: { id: sigue.id },
    });
    expect(fila.activa).toBe(true);
  });

  it('si le llega en al menos un aparato, no recibe correo', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);
    await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: false, error: 'estado 500' });

    await pedir(pedirAnulacion, e);

    expect(prueba.canales.push.enviados).toHaveLength(1);
    expect(correosA(e.admin.email)).toHaveLength(0);
  });

  it('un autorizar_ingreso con el push caído no manda correo (llegaría tarde)', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: false, error: 'estado 500' });

    await pedir(pedirIngreso, e);

    expect(prueba.canales.correo.correos).toHaveLength(0);
  });
});

describe('lo que queda en los registros', () => {
  it('las fallas de push quedan anotadas con su código y sin la dirección del aparato', async () => {
    limpiarEnviados();
    const e = await escenario();
    const sigue = await aparato(e.gimnasio.id, e.admin.id);
    prueba.canales.push.programarFallo({ caducada: false, error: 'estado 403' });

    await pedir(pedirAnulacion, e);

    const lineas = prueba.lineasLog.filter((linea) => linea.includes('Avisos con fallas'));
    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toContain('estado 403');
    expect(prueba.lineasLog.join(' ')).not.toContain(sigue.endpoint);
  });

  it('cuando todo sale bien no se anota ninguna falla', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);

    await pedir(pedirAnulacion, e);

    expect(prueba.lineasLog.some((linea) => linea.includes('Avisos con fallas'))).toBe(false);
  });
});

describe('con los avisos apagados', () => {
  it('la solicitud se crea, no hay pushes y el correo sale a todos los que corresponde', async () => {
    limpiarEnviados();
    const e = await escenario();
    await aparato(e.gimnasio.id, e.admin.id);
    const original = prueba.canales.push;
    Object.assign(prueba.canales, { push: new CanalPushApagado() });
    try {
      expect(await pedir(pedirAnulacion, e)).toBe(201);
    } finally {
      Object.assign(prueba.canales, { push: original });
    }
    expect(prueba.canales.push.enviados).toHaveLength(0);
    // Sin push no hay otra forma de avisar: el correo sale incluso a quien tenía un aparato.
    expect(correosA(e.admin.email)).toHaveLength(1);
    expect(correosA(e.staff.email)).toHaveLength(1);
  });
});
