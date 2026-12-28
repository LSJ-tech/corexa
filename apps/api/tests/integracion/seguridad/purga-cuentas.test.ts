import { randomBytes, randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgarCuentasCanceladas } from '../../../src/lib/db/sin-contexto.js';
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
import { buscarTexto } from '../../apoyo/buscar-texto.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * La purga de las cuentas de los gimnasios que dejaron COREXA hace 2 años. Se ejecuta con el rol
 * de la aplicación; el del migrador prepara y envejece las filas, con el reloj de la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();
let api: AppDePrueba;
let superadminId: string;
let token: string;

beforeAll(async () => {
  api = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadminId = superadmin.id;
  await ponerPassword(superadmin.id);
  token = accessTokenDe(await login(api.app, superadmin.email));
});

afterAll(async () => {
  await api.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

async function ponerPassword(id: string) {
  await migrador.prisma.usuario.update({
    where: { id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA), debeCambiarPassword: false },
  });
}

async function suscribir(gimnasioId: string) {
  const plan = await migrador.prisma.planComercial.create({
    data: { nombre: `Plan ${randomUUID().slice(0, 8)}`, precioMensual: 30_000 },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId, planId: plan.id, precioMensual: 30_000 },
  });
}

/** La edad es un intervalo de PostgreSQL: '2 years -1 day' es dos años menos un día. */
const cancelar = (gimnasioId: string, edad: string) =>
  migrador.prisma.$executeRaw`
    UPDATE suscripciones
    SET cancelada_en = now() - ${edad}::interval, motivo_cancelacion = 'prueba'
    WHERE gimnasio_id = ${gimnasioId}::uuid`;

/** Un gimnasio con suscripción y una cuenta de staff, sin actividad. */
async function gimnasioSuscrito() {
  const gimnasio = await crearGimnasio(migrador.prisma);
  await suscribir(gimnasio.id);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  return { gimnasio, staff };
}

/** Deja a una cuenta como autora de una membresía: ya no se puede borrar entera. */
async function registrarMembresia(gimnasioId: string, creadoPorId: string) {
  const plan = await crearPlan(migrador.prisma, gimnasioId);
  const socio = await crearSocio(migrador.prisma, gimnasioId);
  await crearMembresia(migrador.prisma, {
    gimnasioId,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId,
  });
}

const cuenta = (id: string) => migrador.prisma.usuario.findUnique({ where: { id } });

const avisosDe = async (id: string) => ({
  sesiones: await migrador.prisma.sesion.count({ where: { usuarioId: id } }),
  enlaces: await migrador.prisma.tokenRecuperacion.count({ where: { usuarioId: id } }),
  aparatos: await migrador.prisma.suscripcionPush.count({ where: { usuarioId: id } }),
});

/** Le deja a una cuenta una sesión, un enlace de recuperación y un aparato con avisos. */
async function conAccesos(usuarioId: string, gimnasioId: string) {
  const hash = () => randomBytes(32).toString('hex');
  const expiraEn = new Date(Date.now() + 3_600_000);
  await migrador.prisma.sesion.create({
    data: { usuarioId, familiaId: randomUUID(), refreshTokenHash: hash(), expiraEn },
  });
  await migrador.prisma.tokenRecuperacion.create({
    data: { usuarioId, tokenHash: hash(), expiraEn },
  });
  await migrador.prisma.suscripcionPush.create({
    data: {
      usuarioId,
      gimnasioId,
      endpoint: `https://push.example.com/${randomUUID()}`,
      p256dh: 'clave-de-prueba',
      auth: 'auth-de-prueba',
    },
  });
}

const datosEliminados = (id: string) =>
  migrador.prisma.auditoria.findMany({
    where: { accion: ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS, entidadId: id },
  });

describe('cuándo se purgan las cuentas', () => {
  it('a los 2 años de cancelada la suscripción, no antes', async () => {
    const reciente = await gimnasioSuscrito();
    const vencido = await gimnasioSuscrito();
    // Se purga cada hora: vence una hora antes para no pasarse nunca del plazo.
    const porVencer = await gimnasioSuscrito();
    await cancelar(reciente.gimnasio.id, '2 years -1 day');
    await cancelar(vencido.gimnasio.id, '2 years 1 day');
    await cancelar(porVencer.gimnasio.id, '2 years -30 minutes');
    const antes = await cuenta(reciente.staff.id);

    await expect(purgarCuentasCanceladas(app.prisma)).resolves.toBeGreaterThanOrEqual(2);

    expect(await cuenta(reciente.staff.id)).toEqual(antes);
    expect(await cuenta(vencido.staff.id)).toBeNull();
    expect(await cuenta(porVencer.staff.id)).toBeNull();
  });

  it('no toca al que volvió, al suspendido ni al que no tiene suscripción', async () => {
    const reactivado = await gimnasioSuscrito();
    await cancelar(reactivado.gimnasio.id, '3 years');
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: reactivado.gimnasio.id },
      data: { canceladaEn: null, motivoCancelacion: null },
    });
    const suspendido = await gimnasioSuscrito();
    await migrador.prisma.$executeRaw`
      UPDATE suscripciones
      SET suspendida_en = now() - interval '3 years', motivo_suspension = 'prueba'
      WHERE gimnasio_id = ${suspendido.gimnasio.id}::uuid`;
    const sinSuscripcion = await crearGimnasio(migrador.prisma);
    const solo = await crearUsuario(migrador.prisma, {
      gimnasioId: sinSuscripcion.id,
      rol: 'staff',
    });
    const ids = [reactivado.staff.id, suspendido.staff.id, solo.id];
    const antes = await Promise.all(ids.map(cuenta));

    await purgarCuentasCanceladas(app.prisma);

    expect(await Promise.all(ids.map(cuenta))).toEqual(antes);
  });

  it('en la segunda pasada devuelve 0 y no agrega auditoría', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    const conActividad = await crearUsuario(migrador.prisma, {
      gimnasioId: gimnasio.id,
      rol: 'staff',
    });
    await registrarMembresia(gimnasio.id, conActividad.id);
    await cancelar(gimnasio.id, '3 years');
    await purgarCuentasCanceladas(app.prisma);
    expect(await cuenta(conActividad.id)).not.toBeNull();
    const registros = () =>
      migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS },
      });
    const antes = await registros();

    await expect(purgarCuentasCanceladas(app.prisma)).resolves.toBe(0);

    expect(await registros()).toBe(antes);
    expect(await datosEliminados(staff.id)).toHaveLength(1);
    expect(await datosEliminados(conActividad.id)).toHaveLength(1);
  });

  /** Espera a que una consulta quede detenida por un bloqueo, o a que termine sin detenerse. */
  async function hastaQueEspere(esperando: number, terminada: () => boolean) {
    for (let i = 0; i < 200 && !terminada(); i += 1) {
      const [fila] = await migrador.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS "n" FROM pg_stat_activity
        WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
      if ((fila?.n ?? 0) >= esperando) return;
      await new Promise((listo) => setTimeout(listo, 25));
    }
  }

  it('espera a una reactivación en curso y respeta a quien volvió', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');
    let terminada = false;
    let purga: Promise<number> | undefined;

    await migrador.prisma.$transaction(async (tx) => {
      await tx.suscripcion.update({
        where: { gimnasioId: gimnasio.id },
        data: { canceladaEn: null, motivoCancelacion: null },
      });
      purga = purgarCuentasCanceladas(app.prisma).finally(() => {
        terminada = true;
      });
      await hastaQueEspere(1, () => terminada);
    });
    await purga;

    expect(await cuenta(staff.id)).not.toBeNull();
  });

  it('dos pasadas a la vez no repiten ni fallan', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');
    let terminadas = false;
    let pasadas: Promise<number[]> | undefined;

    // La fila retenida deja a las dos detenidas a la vez antes de decidir.
    await migrador.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${staff.id}::uuid FOR UPDATE`;
      pasadas = Promise.all([
        purgarCuentasCanceladas(app.prisma),
        purgarCuentasCanceladas(app.prisma),
      ]).finally(() => {
        terminadas = true;
      });
      await hastaQueEspere(2, () => terminadas);
    });
    await pasadas;

    expect(await cuenta(staff.id)).toBeNull();
    expect(await datosEliminados(staff.id)).toHaveLength(1);
  });
});

describe('qué queda de cada cuenta', () => {
  it('quien registró un pago queda solo con su nombre; quien no hizo nada desaparece', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await suscribir(g.gimnasio.id);
    const nada = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol: 'staff' });
    await conAccesos(g.admin.id, g.gimnasio.id);
    await conAccesos(nada.id, g.gimnasio.id);
    await migrador.prisma.usuario.update({
      where: { id: g.admin.id },
      data: { ultimoLogin: new Date(), bloqueadoHasta: new Date(), intentosFallidos: 3 },
    });
    const hoy = fechaADate(hoyEnChile());
    const pago = await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: hoy,
        registradoPorId: g.admin.id,
        vencimientoAnterior: hoy,
        vencimientoNuevo: fechaADate(sumarDias(hoyEnChile(), 30)),
      },
    });
    await cancelar(g.gimnasio.id, '3 years');
    expect(await avisosDe(g.admin.id)).toEqual({ sesiones: 1, enlaces: 1, aparatos: 1 });
    expect(await avisosDe(nada.id)).toEqual({ sesiones: 1, enlaces: 1, aparatos: 1 });

    await purgarCuentasCanceladas(app.prisma);

    expect(await cuenta(g.admin.id)).toMatchObject({
      nombre: g.admin.nombre,
      rol: 'admin',
      gimnasioId: g.gimnasio.id,
      email: `${g.admin.id}@eliminado.invalid`,
      passwordHash: '!',
      activo: false,
      ultimoLogin: null,
      bloqueadoHasta: null,
      intentosFallidos: 0,
    });
    const { registradoPor } = await migrador.prisma.pago.findUniqueOrThrow({
      where: { id: pago.id },
      include: { registradoPor: true },
    });
    expect(registradoPor?.nombre).toBe(g.admin.nombre);
    expect(await cuenta(nada.id)).toBeNull();
    for (const id of [g.admin.id, nada.id]) {
      expect(await avisosDe(id)).toEqual({ sesiones: 0, enlaces: 0, aparatos: 0 });
      const registros = await datosEliminados(id);
      expect(registros).toHaveLength(1);
      expect(registros[0]).toMatchObject({
        gimnasioId: g.gimnasio.id,
        usuarioId: null,
        entidad: 'usuario',
        datos: {},
      });
    }
  });

  it('el superadmin y el usuario de soporte quedan intactos', async () => {
    const { gimnasio } = await gimnasioSuscrito();
    const soporte = await migrador.prisma.usuario.create({
      data: {
        gimnasioId: gimnasio.id,
        rol: 'admin',
        nombre: 'Soporte',
        email: `soporte-${randomUUID()}@example.com`,
        passwordHash: 'sin-uso',
        soporteDeId: superadminId,
      },
    });
    await conAccesos(soporte.id, gimnasio.id);
    await cancelar(gimnasio.id, '3 years');
    const antes = await Promise.all([cuenta(soporte.id), cuenta(superadminId)]);

    await purgarCuentasCanceladas(app.prisma);

    expect(await Promise.all([cuenta(soporte.id), cuenta(superadminId)])).toEqual(antes);
    expect(await avisosDe(soporte.id)).toEqual({ sesiones: 1, enlaces: 1, aparatos: 1 });
    for (const id of [soporte.id, superadminId]) {
      await expect(
        migrador.prisma.$queryRaw`SELECT _eliminar_datos_cuenta(${id}::uuid)`,
      ).rejects.toThrow(/superadmin ni a soporte/);
    }
  });
});

const correoNuevo = (quien: string) => `${quien}-${randomUUID()}@example.com`;

async function pedir(
  method: 'POST' | 'PATCH',
  url: string,
  payload: object | undefined,
  conUnToken = token,
) {
  const respuesta = await api.app.inject({
    method,
    url,
    headers: conToken(conUnToken),
    ...(payload === undefined ? {} : { payload }),
  });
  expect(respuesta.statusCode, respuesta.body).toBeLessThan(300);
  return respuesta;
}

/**
 * Un gimnasio armado por las rutas reales, que anotan los correos en la bitácora: X nace con el
 * gimnasio, se le corrige el correo y deja de ser administrador; Y queda de administrador, edita
 * a Z dos veces y registra una membresía; a Z además se le cambia el rol y se le reenvía el acceso.
 */
async function gimnasioConHistoria() {
  const correos = {
    x1: correoNuevo('x1'),
    x2: correoNuevo('x2'),
    y: correoNuevo('y'),
    z1: correoNuevo('z1'),
    z2: correoNuevo('z2'),
    z3: correoNuevo('z3'),
  };
  const datos = { nombre: `Gimnasio ${randomUUID().slice(0, 8)}`, telefono: '+56221234567' };
  const alta = await pedir('POST', '/v1/gimnasios', {
    ...datos,
    admin: { nombre: 'Equis', email: correos.x1 },
  });
  const { gimnasio, admin: x } = alta.json<{ gimnasio: { id: string }; admin: { id: string } }>();
  const base = `/v1/gimnasios/${gimnasio.id}`;
  await pedir('PATCH', base, {
    ...datos,
    rut: null,
    admin: { nombre: 'Equis', email: correos.x2 },
  });
  const crear = async (nombre: string, email: string, rol: string) =>
    (await pedir('POST', `${base}/usuarios`, { nombre, email, rol })).json<{
      usuario: { id: string };
    }>().usuario.id;
  const y = await crear('Ygriega', correos.y, 'admin');
  const z = await crear('Zeta', correos.z1, 'staff');
  await ponerPassword(y);
  const tokenY = accessTokenDe(await login(api.app, correos.y));
  await pedir('PATCH', `/v1/usuarios/${z}`, { email: correos.z2 }, tokenY);
  await pedir('PATCH', `/v1/usuarios/${z}`, { nombre: 'Zeta Dos', email: correos.z3 }, tokenY);
  await pedir('PATCH', `${base}/usuarios/${z}/rol`, { rol: 'entrenador' });
  await pedir('POST', `${base}/usuarios/${z}/reenviar-acceso`, undefined);
  await pedir('PATCH', `${base}/usuarios/${x.id}/rol`, { rol: 'staff' });
  await registrarMembresia(gimnasio.id, y);
  await suscribir(gimnasio.id);
  return { gimnasio, x: x.id, y, z, correos, nombre: datos.nombre };
}

const bitacoraDe = async (entidadId: string, accion: string) =>
  (
    await migrador.prisma.auditoria.findMany({
      where: { entidadId, accion },
      orderBy: { id: 'asc' },
    })
  ).map((fila) => fila.datos);

describe('el correo de la cuenta borrada', () => {
  it('no queda en ninguna tabla ni en la bitácora, y el resto de cada registro sí', async () => {
    const { gimnasio, x, y, z, correos, nombre } = await gimnasioConHistoria();
    // Antes de purgar el buscador los encuentra donde deben estar: si no, no probaría nada.
    for (const correo of [correos.x1, correos.z1, correos.z2]) {
      expect(await buscarTexto(migrador.prisma, correo)).toEqual(['auditoria.datos']);
    }
    for (const correo of [correos.x2, correos.y, correos.z3]) {
      expect(await buscarTexto(migrador.prisma, correo.toUpperCase())).toEqual([
        'auditoria.datos',
        'usuarios.email',
      ]);
    }
    await cancelar(gimnasio.id, '3 years');

    await purgarCuentasCanceladas(app.prisma);

    for (const correo of Object.values(correos)) {
      expect(await buscarTexto(migrador.prisma, correo)).toEqual([]);
    }
    // X y Z no registraron nada; de Y, que registró una membresía, queda el nombre.
    expect([await cuenta(x), await cuenta(z)]).toEqual([null, null]);
    expect((await cuenta(y))?.nombre).toBe('Ygriega');
    expect(await bitacoraDe(gimnasio.id, ACCIONES_AUDITORIA.GIMNASIO_CREAR)).toEqual([{ nombre }]);
    const [editado] = await bitacoraDe(gimnasio.id, ACCIONES_AUDITORIA.GIMNASIO_EDITAR);
    expect(Object.keys(editado as object).sort()).toEqual([
      'adminNombre',
      'nombre',
      'rut',
      'telefono',
    ]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_CREAR)).toEqual([
      { nombre: 'Zeta', rol: 'staff' },
    ]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_EDITAR)).toEqual([
      {},
      { nombre: { antes: 'Zeta', despues: 'Zeta Dos' } },
    ]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_CAMBIAR_ROL)).toEqual([
      { rol: { antes: 'staff', despues: 'entrenador' } },
    ]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_REENVIAR_ACCESO)).toEqual([{}]);
  });

  it('el correo del administrador solo se quita por una cuenta que lo fue', async () => {
    const { gimnasio, x, z, correos } = await gimnasioConHistoria();
    const otro = await gimnasioConHistoria();
    const quitar = (id: string) =>
      migrador.prisma.$executeRaw`SELECT _quitar_correo_de_auditoria(${id}::uuid)`;

    await quitar(z);

    expect(await buscarTexto(migrador.prisma, correos.z1)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, correos.x1)).toEqual(['auditoria.datos']);

    // X ya no es administradora, pero lo fue.
    await quitar(x);

    expect(await buscarTexto(migrador.prisma, correos.x1)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, otro.correos.x1)).toEqual(['auditoria.datos']);
    expect(await bitacoraDe(gimnasio.id, ACCIONES_AUDITORIA.GIMNASIO_CREAR)).toHaveLength(1);
  });

  it('ya no sirve para entrar ni para recuperar la clave', async () => {
    const { gimnasio, y, correos } = await gimnasioConHistoria();
    const olvide = async (email: string) => {
      const respuesta = await api.app.inject({
        method: 'POST',
        url: '/v1/auth/olvide-password',
        remoteAddress: ipNueva(),
        payload: { email },
      });
      await api.esperarSegundoPlano();
      return respuesta;
    };
    const enviadosA = (email: string) =>
      api.canales.correo.correos.filter((c) => c.destino === email).length;
    const acceso = async (email: string) => {
      const respuesta = await login(api.app, email);
      return { estado: respuesta.statusCode, cuerpo: respuesta.json<unknown>() };
    };
    expect((await acceso(correos.y)).estado).toBe(200);
    const antes = enviadosA(correos.y);
    await olvide(correos.y);
    expect(enviadosA(correos.y)).toBe(antes + 1);
    await cancelar(gimnasio.id, '3 years');

    await purgarCuentasCanceladas(app.prisma);

    const inexistente = await acceso(correoNuevo('nadie'));
    expect(inexistente.estado).toBe(401);
    expect(await acceso(correos.y)).toEqual(inexistente);
    expect(await acceso(`${y}@eliminado.invalid`)).toEqual(inexistente);
    const total = api.canales.correo.correos.length;
    await olvide(correos.y);
    await olvide(`${y}@eliminado.invalid`);
    expect(api.canales.correo.correos).toHaveLength(total);
  });
});

describe('permisos', () => {
  it('la aplicación solo puede llamar a la purga, no a las funciones internas', async () => {
    const id = randomUUID();
    await expect(app.prisma.$queryRaw`SELECT _eliminar_datos_cuenta(${id}::uuid)`).rejects.toThrow(
      /permission denied for function/,
    );
    await expect(
      app.prisma.$executeRaw`SELECT _quitar_correo_de_auditoria(${id}::uuid)`,
    ).rejects.toThrow(/permission denied for function/);
    const filas = await migrador.prisma.$queryRaw<
      { nombre: string; publico: boolean; aplicacion: boolean }[]
    >`
      SELECT p.proname::text AS "nombre",
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0)
               OR p.proacl IS NULL AS "publico",
             has_function_privilege('corexa_aplicacion', p.oid, 'EXECUTE') AS "aplicacion"
      FROM pg_proc p
      WHERE p.proname IN
        ('purgar_cuentas_canceladas', '_eliminar_datos_cuenta', '_quitar_correo_de_auditoria')
      ORDER BY p.proname COLLATE "C"`;
    expect(filas).toEqual([
      { nombre: '_eliminar_datos_cuenta', publico: false, aplicacion: false },
      { nombre: '_quitar_correo_de_auditoria', publico: false, aplicacion: false },
      { nombre: 'purgar_cuentas_canceladas', publico: false, aplicacion: true },
    ]);
  });
});
