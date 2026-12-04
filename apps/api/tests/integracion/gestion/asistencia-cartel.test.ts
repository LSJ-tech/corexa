import {
  ACCIONES_AUDITORIA,
  calcularDigitoVerificador,
  formatearRut,
  mensajeCartel,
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
import {
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
  rutFicticio,
} from '../../apoyo/fabricas.js';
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

let direccion = 0;
/** Cada escenario usa su propia IP: así no comparten el límite de intentos. */
const otraIp = () => {
  direccion += 1;
  return `10.20.${String(Math.floor(direccion / 250))}.${String(direccion % 250)}`;
};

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
    ip: otraIp(),
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function socio(g: Gimnasio, cambios: { activo?: boolean; rut?: string } = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  const actualizado = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: cambios,
  });
  await crearMembresia(migrador.prisma, {
    gimnasioId: g.id,
    socioId: creado.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  return actualizado;
}

function panel(g: Gimnasio, method: 'GET' | 'POST', ruta = '', token = g.token) {
  return prueba.app.inject({
    method,
    url: `/v1/asistencia/carteles${ruta}`,
    headers: conToken(token),
  });
}

async function crearCartel(g: Gimnasio): Promise<string> {
  const respuesta = await panel(g, 'POST');
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ cartel: { codigo: string } }>().cartel.codigo;
}

function marcar(codigo: string, rut: string, ip: string, desde = origen) {
  return prueba.app.inject({
    method: 'POST',
    url: `/v1/asistencia/cartel/${codigo}/ingresos`,
    remoteAddress: ip,
    headers: { origin: desde },
    payload: { rut },
  });
}

function estado(codigo: string, ip: string) {
  return prueba.app.inject({
    method: 'GET',
    url: `/v1/asistencia/cartel/${codigo}`,
    remoteAddress: ip,
    headers: { origin: origen },
  });
}

const ingresosDe = (gimnasioId: string) =>
  migrador.prisma.asistencia.findMany({ where: { gimnasioId }, orderBy: { id: 'asc' } });

function rutConK(): string {
  let cuerpo = 40_000_000 + Math.floor(Math.random() * 5_000_000);
  while (calcularDigitoVerificador(String(cuerpo)) !== 'K') cuerpo += 1;
  return `${String(cuerpo)}-K`;
}

describe('marcar con el cartel', () => {
  it('registra al socio con origen cartel y no revela nada en la respuesta', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const codigo = await crearCartel(g);

    const visto = await estado(codigo, g.ip);
    expect(visto.json()).toEqual({ gimnasio: g.nombre });

    const respuesta = await marcar(codigo, s.rut, g.ip);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ mensaje: mensajeCartel(g.nombre) });

    const [ingreso] = await ingresosDe(g.id);
    expect(ingreso).toMatchObject({
      socioId: s.id,
      origen: 'cartel',
      dispositivoId: null,
      registradoPorId: null,
      alerta: null,
    });
    expect(ingreso?.cartelId).not.toBeNull();
  });

  it('a un socio inactivo lo registra con alerta y le responde lo mismo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { activo: false });
    const codigo = await crearCartel(g);

    const respuesta = await marcar(codigo, s.rut, g.ip);

    expect(respuesta.json()).toEqual({ mensaje: mensajeCartel(g.nombre) });
    const [ingreso] = await ingresosDe(g.id);
    expect(ingreso?.alerta).toBe('inactivo');
  });

  it('un RUT desconocido o de otro gimnasio recibe lo mismo y no registra nada', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const ajeno = await socio(otro);
    const codigo = await crearCartel(g);

    for (const rut of [ajeno.rut, '11111111-1']) {
      const respuesta = await marcar(codigo, rut, g.ip);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json()).toEqual({ mensaje: mensajeCartel(g.nombre) });
    }
    expect(await ingresosDe(g.id)).toHaveLength(0);
    expect(await ingresosDe(otro.id)).toHaveLength(0);
  });

  it('tarda al menos 400 ms, exista o no el socio', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const codigo = await crearCartel(g);

    for (const rut of [s.rut, '11111111-1']) {
      const inicio = performance.now();
      await marcar(codigo, rut, g.ip);
      expect(performance.now() - inicio).toBeGreaterThanOrEqual(390);
    }
  });

  it('acepta el RUT con puntos, espacios y k minúscula', async () => {
    const g = await gimnasio();
    const s = await socio(g, { rut: rutConK() });
    const codigo = await crearCartel(g);

    await marcar(codigo, ` ${formatearRut(s.rut).toLowerCase()} `, g.ip);

    expect(await ingresosDe(g.id)).toHaveLength(1);
  });

  it('no cuenta otra visita antes de 3 horas, y sí después', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const codigo = await crearCartel(g);
    await marcar(codigo, s.rut, g.ip);
    const [primero] = await ingresosDe(g.id);

    const haceMinutos = (minutos: number) =>
      migrador.prisma.asistencia.update({
        where: { id: primero?.id ?? '' },
        data: { registradoEn: new Date(Date.now() - minutos * 60_000) },
      });
    await haceMinutos(179);
    await marcar(codigo, s.rut, g.ip);
    expect(await ingresosDe(g.id)).toHaveLength(1);

    await haceMinutos(181);
    await marcar(codigo, s.rut, g.ip);
    expect(await ingresosDe(g.id)).toHaveLength(2);
  });

  it('dos marcas simultáneas crean un solo ingreso', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const codigo = await crearCartel(g);

    await Promise.all([marcar(codigo, s.rut, g.ip), marcar(codigo, s.rut, g.ip)]);

    expect(await ingresosDe(g.id)).toHaveLength(1);
  });

  it('un cartel reemplazado, desactivado o de un gimnasio inactivo no registra', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const antiguo = await crearCartel(g);
    const vigente = await crearCartel(g);

    for (const codigo of [antiguo, 'noesuncodigo', 'A'.repeat(22)]) {
      const respuesta = await marcar(codigo, s.rut, g.ip);
      expect(respuesta.statusCode).toBe(404);
      expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'Este cartel ya no está activo. Acércate a recepción.',
      );
    }
    expect((await estado(antiguo, g.ip)).statusCode).toBe(404);

    expect((await panel(g, 'POST', '/desactivar')).json()).toEqual({ cartel: null });
    expect((await marcar(vigente, s.rut, g.ip)).statusCode).toBe(404);

    const nuevo = await crearCartel(g);
    await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { activo: false } });
    expect((await marcar(nuevo, s.rut, g.ip)).statusCode).toBe(404);
    expect(await ingresosDe(g.id)).toHaveLength(0);
  });

  it('exige un origen permitido', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const codigo = await crearCartel(g);

    const respuesta = await marcar(codigo, s.rut, g.ip, 'https://otro-sitio.example');

    expect(respuesta.statusCode).toBe(403);
    expect(await ingresosDe(g.id)).toHaveLength(0);
  });

  it('limita a 40 RUT distintos cada 15 minutos por IP; repetir uno no gasta cupo', async () => {
    const g = await gimnasio();
    const codigo = await crearCartel(g);
    const ruts = Array.from(new Set(Array.from({ length: 60 }, rutFicticio))).slice(0, 41);
    const [primero = ''] = ruts;

    const permitidos = await Promise.all(
      [...ruts.slice(0, 40), primero, primero].map((rut) => marcar(codigo, rut, g.ip)),
    );
    expect(permitidos.every((r) => r.statusCode === 200)).toBe(true);
    expect((await marcar(codigo, ruts[40] ?? '', g.ip)).statusCode).toBe(429);
    expect((await marcar(codigo, primero, g.ip)).statusCode).toBe(200);
    expect((await marcar(codigo, ruts[40] ?? '', otraIp())).statusCode).toBe(200);
  });
});

describe('administrar el cartel', () => {
  it('solo el admin lo crea, lo ve y lo desactiva, y queda auditado', async () => {
    const g = await gimnasio();
    for (const [method, ruta] of [
      ['GET', ''],
      ['POST', ''],
      ['POST', '/desactivar'],
    ] as const) {
      expect((await panel(g, method, ruta, g.tokenStaff)).statusCode).toBe(403);
    }

    expect((await panel(g, 'GET')).json()).toEqual({ cartel: null });
    const codigo = await crearCartel(g);
    expect((await panel(g, 'GET')).json()).toMatchObject({ cartel: { codigo } });
    await panel(g, 'POST', '/desactivar');
    // Desactivar de nuevo no falla ni se audita otra vez.
    expect((await panel(g, 'POST', '/desactivar')).statusCode).toBe(200);

    const acciones = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.id, entidad: 'cartel' },
      orderBy: { creadoEn: 'asc' },
    });
    expect(acciones.map((a) => a.accion)).toEqual([
      ACCIONES_AUDITORIA.ASISTENCIA_ACTIVAR_CARTEL,
      ACCIONES_AUDITORIA.ASISTENCIA_DESACTIVAR_CARTEL,
    ]);
  });
});
