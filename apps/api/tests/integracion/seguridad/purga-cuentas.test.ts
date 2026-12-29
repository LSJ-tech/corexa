import { randomBytes, randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, fechaADate, hoyEnChile, sumarDias } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgarCuentasVencidas } from '../../../src/lib/db/sin-contexto.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  cookieDe,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  refresh,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { envejecerRotacion } from '../../apoyo/sesiones.js';
import { hastaQueEspere } from '../../apoyo/bloqueos.js';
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

/**
 * Como la ruta real, anota la cancelación y cierra el acceso. La edad es un intervalo de
 * PostgreSQL: '2 years -1 day' es dos años menos un día.
 */
async function cancelar(gimnasioId: string, edad: string) {
  await migrador.prisma.$executeRaw`
    UPDATE suscripciones
    SET cancelada_en = now() - ${edad}::interval, motivo_cancelacion = 'prueba'
    WHERE gimnasio_id = ${gimnasioId}::uuid`;
  await migrador.prisma.gimnasio.update({ where: { id: gimnasioId }, data: { activo: false } });
}

/** Como la ruta real de reactivar: anula la cancelación y después abre el acceso. */
async function reactivar(tx: Pick<typeof migrador.prisma, 'suscripcion' | 'gimnasio'>, id: string) {
  await tx.suscripcion.update({
    where: { gimnasioId: id },
    data: { canceladaEn: null, motivoCancelacion: null },
  });
  await tx.gimnasio.update({ where: { id }, data: { activo: true } });
}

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
  // Una cadena: la sesión rotada apunta a la que la reemplazó.
  const familiaId = randomUUID();
  const actual = await migrador.prisma.sesion.create({
    data: { usuarioId, familiaId, refreshTokenHash: hash(), expiraEn },
  });
  await migrador.prisma.sesion.create({
    data: {
      usuarioId,
      familiaId,
      refreshTokenHash: hash(),
      expiraEn,
      revocadaEn: new Date(),
      motivoRevocacion: 'rotacion',
      reemplazadaPorId: actual.id,
    },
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

    const { eliminadas, fallidas } = await purgarCuentasVencidas(app.prisma);

    expect(eliminadas).toBeGreaterThanOrEqual(2);
    expect(fallidas).toBe(0);

    expect(await cuenta(reciente.staff.id)).toEqual(antes);
    expect(await cuenta(vencido.staff.id)).toBeNull();
    expect(await cuenta(porVencer.staff.id)).toBeNull();
  });

  it('no toca al que volvió, al suspendido ni al que no tiene suscripción', async () => {
    const reactivado = await gimnasioSuscrito();
    await cancelar(reactivado.gimnasio.id, '3 years');
    await reactivar(migrador.prisma, reactivado.gimnasio.id);
    const suspendido = await gimnasioSuscrito();
    await migrador.prisma.$executeRaw`
      UPDATE suscripciones
      SET suspendida_en = now() - interval '3 years', motivo_suspension = 'prueba'
      WHERE gimnasio_id = ${suspendido.gimnasio.id}::uuid`;
    await migrador.prisma.gimnasio.update({
      where: { id: suspendido.gimnasio.id },
      data: { activo: false },
    });
    const sinSuscripcion = await crearGimnasio(migrador.prisma);
    const solo = await crearUsuario(migrador.prisma, {
      gimnasioId: sinSuscripcion.id,
      rol: 'staff',
    });
    const ids = [reactivado.staff.id, suspendido.staff.id, solo.id];
    const antes = await Promise.all(ids.map(cuenta));

    await purgarCuentasVencidas(app.prisma);

    expect(await Promise.all(ids.map(cuenta))).toEqual(antes);
  });

  it('no toca las cuentas de un cancelado al que le abrieron el acceso', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    const conActividad = await crearUsuario(migrador.prisma, {
      gimnasioId: gimnasio.id,
      rol: 'staff',
    });
    await registrarMembresia(gimnasio.id, conActividad.id);
    const ids = [staff.id, conActividad.id];
    for (const id of ids) {
      await ponerPassword(id);
      await conAccesos(id, gimnasio.id);
    }
    await cancelar(gimnasio.id, '3 years');
    // "Abrir el acceso" no anula la cancelación: solo lo hace reactivar la suscripción.
    await pedir('PATCH', `/v1/gimnasios/${gimnasio.id}/estado`, { activo: true });
    const antes = await Promise.all(ids.map(cuenta));

    await purgarCuentasVencidas(app.prisma);

    expect(await Promise.all(ids.map(cuenta))).toEqual(antes);
    for (const id of ids) {
      expect(await avisosDe(id)).toEqual({ sesiones: 2, enlaces: 1, aparatos: 1 });
      expect(await datosEliminados(id)).toEqual([]);
    }
  });

  it('en la segunda pasada devuelve 0 y no agrega auditoría', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    const conActividad = await crearUsuario(migrador.prisma, {
      gimnasioId: gimnasio.id,
      rol: 'staff',
    });
    await registrarMembresia(gimnasio.id, conActividad.id);
    await cancelar(gimnasio.id, '3 years');
    await purgarCuentasVencidas(app.prisma);
    expect(await cuenta(conActividad.id)).not.toBeNull();
    const registros = () =>
      migrador.prisma.auditoria.count({
        where: { accion: ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS },
      });
    const antes = await registros();

    await expect(purgarCuentasVencidas(app.prisma)).resolves.toEqual({
      eliminadas: 0,
      fallidas: 0,
      codigo: null,
    });

    expect(await registros()).toBe(antes);
    expect(await datosEliminados(staff.id)).toHaveLength(1);
    expect(await datosEliminados(conActividad.id)).toHaveLength(1);
  });

  it('espera a una reactivación en curso y respeta a quien volvió', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');
    let terminada = false;
    let purga: Promise<unknown> | undefined;

    await migrador.prisma.$transaction(async (tx) => {
      await reactivar(tx, gimnasio.id);
      purga = purgarCuentasVencidas(app.prisma).finally(() => {
        terminada = true;
      });
      await hastaQueEspere(migrador.prisma, 1, () => terminada);
    });
    await purga;

    expect(await cuenta(staff.id)).not.toBeNull();
  });

  it('espera a que terminen de abrir el acceso y respeta las cuentas', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');
    const antes = await cuenta(staff.id);
    let terminada = false;
    let purga: Promise<unknown> | undefined;

    await migrador.prisma.$transaction(async (tx) => {
      await tx.gimnasio.update({ where: { id: gimnasio.id }, data: { activo: true } });
      purga = purgarCuentasVencidas(app.prisma).finally(() => {
        terminada = true;
      });
      await hastaQueEspere(migrador.prisma, 1, () => terminada);
    });
    await purga;

    expect(await cuenta(staff.id)).toEqual(antes);
    expect(await datosEliminados(staff.id)).toEqual([]);
  });

  it('dos pasadas a la vez no repiten ni fallan', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');
    let terminadas = false;
    let pasadas: Promise<unknown[]> | undefined;

    // La fila retenida deja a las dos detenidas a la vez antes de decidir.
    await migrador.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${staff.id}::uuid FOR UPDATE`;
      pasadas = Promise.all([
        purgarCuentasVencidas(app.prisma),
        purgarCuentasVencidas(app.prisma),
      ]).finally(() => {
        terminadas = true;
      });
      await hastaQueEspere(migrador.prisma, 2, () => terminadas);
    });
    await pasadas;

    expect(await cuenta(staff.id)).toBeNull();
    expect(await datosEliminados(staff.id)).toHaveLength(1);
  });
});

describe('una cuenta que no se puede borrar', () => {
  const quitarDisparador = async () => {
    await migrador.prisma.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS prueba_romper_cuenta ON usuarios',
    );
    await migrador.prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS prueba_romper_cuenta()');
  };

  it('no frena a las demás, se cuenta con su código y se borra en la pasada siguiente', async () => {
    // Lo que haya quedado de otras pruebas se purga antes: aquí se cuentan cantidades exactas.
    await purgarCuentasVencidas(app.prisma);
    const { gimnasio, staff } = await gimnasioSuscrito();
    const otra = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    const rota = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
    await conAccesos(rota.id, gimnasio.id);
    await cancelar(gimnasio.id, '3 years');
    const antes = await cuenta(rota.id);
    try {
      await migrador.prisma.$executeRawUnsafe(
        `CREATE FUNCTION prueba_romper_cuenta() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'falla de prueba' USING ERRCODE = 'check_violation'; END $$`,
      );
      await migrador.prisma.$executeRawUnsafe(
        `CREATE TRIGGER prueba_romper_cuenta BEFORE DELETE ON usuarios FOR EACH ROW
         WHEN (OLD.id = '${rota.id}'::uuid) EXECUTE FUNCTION prueba_romper_cuenta()`,
      );

      await expect(purgarCuentasVencidas(app.prisma)).resolves.toEqual({
        eliminadas: 2,
        fallidas: 1,
        codigo: '23514',
      });

      expect([await cuenta(staff.id), await cuenta(otra.id)]).toEqual([null, null]);
      // De la que falló no quedó nada a medias.
      expect(await cuenta(rota.id)).toEqual(antes);
      expect(await avisosDe(rota.id)).toEqual({ sesiones: 2, enlaces: 1, aparatos: 1 });
      expect(await datosEliminados(rota.id)).toEqual([]);
    } finally {
      await quitarDisparador();
    }

    await expect(purgarCuentasVencidas(app.prisma)).resolves.toEqual({
      eliminadas: 1,
      fallidas: 0,
      codigo: null,
    });
    expect(await cuenta(rota.id)).toBeNull();
    expect(await datosEliminados(rota.id)).toHaveLength(1);
  });

  it('la función que usa la versión anterior de la API también las borra', async () => {
    await purgarCuentasVencidas(app.prisma);
    const { gimnasio, staff } = await gimnasioSuscrito();
    await cancelar(gimnasio.id, '3 years');

    const filas = await app.prisma.$queryRaw`SELECT purgar_cuentas_canceladas() AS "cantidad"`;

    expect(filas).toEqual([{ cantidad: 1 }]);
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
    expect(await avisosDe(g.admin.id)).toEqual({ sesiones: 2, enlaces: 1, aparatos: 1 });
    expect(await avisosDe(nada.id)).toEqual({ sesiones: 2, enlaces: 1, aparatos: 1 });

    await purgarCuentasVencidas(app.prisma);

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

  it('quien solo editó un plan o a un socio queda con su nombre', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await suscribir(g.gimnasio.id);
    const editor = async () => {
      const staff = await crearUsuario(migrador.prisma, {
        gimnasioId: g.gimnasio.id,
        rol: 'staff',
      });
      await ponerPassword(staff.id);
      return { id: staff.id, token: accessTokenDe(await login(api.app, staff.email)) };
    };
    const dePlan = await editor();
    const deSocio = await editor();
    await pedir(
      'PUT',
      `/v1/planes/${g.plan.id}`,
      { nombre: 'Plan corregido', precio: 26_000, duracionDias: 30 },
      dePlan.token,
    );
    await pedir(
      'PUT',
      `/v1/socios/${g.socio.id}`,
      {
        nombre: 'Socia',
        rut: g.socio.rut,
        apellido: 'Corregida',
        telefono: '+56912345678',
        aceptaWhatsapp: false,
        aceptaCorreo: false,
        activo: true,
      },
      deSocio.token,
    );
    await cancelar(g.gimnasio.id, '3 years');

    await purgarCuentasVencidas(app.prisma);

    for (const { id } of [dePlan, deSocio]) {
      expect(await cuenta(id)).toMatchObject({ email: `${id}@eliminado.invalid`, activo: false });
    }
  });

  it('quien solo actuó sobre su propia cuenta se borra entero', async () => {
    const { gimnasio, staff } = await gimnasioSuscrito();
    await ponerPassword(staff.id);
    const nueva = 'otra-clave-de-prueba-larga';
    await pedir(
      'POST',
      '/v1/auth/cambiar-password',
      { passwordActual: PASSWORD_DE_PRUEBA, passwordNueva: nueva },
      accessTokenDe(await login(api.app, staff.email)),
    );
    const vieja = cookieDe(await login(api.app, staff.email, nueva));
    await refresh(api.app, vieja);
    await envejecerRotacion(migrador.prisma, vieja, 31);
    expect((await refresh(api.app, vieja)).statusCode).toBe(401);
    for (let i = 0; i < 5; i += 1) await login(api.app, staff.email, 'clave-equivocada-larga');
    const propias = await migrador.prisma.auditoria.findMany({ where: { usuarioId: staff.id } });
    expect(propias.map((f) => f.accion)).toEqual(
      expect.arrayContaining([
        ACCIONES_AUDITORIA.CAMBIO_PASSWORD,
        ACCIONES_AUDITORIA.REUSO_REFRESH,
        ACCIONES_AUDITORIA.LOGIN_FALLIDO_REPETIDO,
      ]),
    );
    await cancelar(gimnasio.id, '3 years');

    await purgarCuentasVencidas(app.prisma);

    expect(await cuenta(staff.id)).toBeNull();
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

    await purgarCuentasVencidas(app.prisma);

    expect(await Promise.all([cuenta(soporte.id), cuenta(superadminId)])).toEqual(antes);
    expect(await avisosDe(soporte.id)).toEqual({ sesiones: 2, enlaces: 1, aparatos: 1 });
    for (const id of [soporte.id, superadminId]) {
      await expect(
        migrador.prisma.$queryRaw`SELECT _eliminar_datos_cuenta(${id}::uuid)`,
      ).rejects.toThrow(/superadmin ni a soporte/);
    }
  });
});

const correoNuevo = (quien: string) => `${quien}-${randomUUID()}@example.com`;

async function pedir(
  method: 'POST' | 'PATCH' | 'PUT',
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
 * Un gimnasio armado por las rutas reales, que anotan los correos en la bitácora. X nace con el
 * gimnasio, se le corrige el correo dos veces desde el gimnasio y una desde sus usuarios, y deja
 * de ser administrador. Y queda de administrador y se le corrige el correo desde el gimnasio.
 * Z es editada dos veces por Y, se le cambia el rol y se le reenvía el acceso.
 */
async function gimnasioConHistoria() {
  const correos = {
    x1: correoNuevo('x1'),
    x2: correoNuevo('x2'),
    x3: correoNuevo('x3'),
    x4: correoNuevo('x4'),
    y1: correoNuevo('y1'),
    y2: correoNuevo('y2'),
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
  const corregirAdmin = (nombreAdmin: string, email: string) =>
    pedir('PATCH', base, { ...datos, rut: null, admin: { nombre: nombreAdmin, email } });
  await corregirAdmin('Equis', correos.x2);
  await corregirAdmin('Equis', correos.x3);
  const crear = async (nombre: string, email: string, rol: string) =>
    (await pedir('POST', `${base}/usuarios`, { nombre, email, rol })).json<{
      usuario: { id: string };
    }>().usuario.id;
  const y = await crear('Ygriega', correos.y1, 'admin');
  const z = await crear('Zeta', correos.z1, 'staff');
  await ponerPassword(y);
  const tokenY = accessTokenDe(await login(api.app, correos.y1));
  await pedir('PATCH', `/v1/usuarios/${x.id}`, { email: correos.x4 }, tokenY);
  await pedir('PATCH', `/v1/usuarios/${z}`, { email: correos.z2 }, tokenY);
  await pedir('PATCH', `/v1/usuarios/${z}`, { nombre: 'Zeta Dos', email: correos.z3 }, tokenY);
  await pedir('PATCH', `${base}/usuarios/${z}/rol`, { rol: 'entrenador' });
  await pedir('POST', `${base}/usuarios/${z}/reenviar-acceso`, undefined);
  await pedir('PATCH', `${base}/usuarios/${x.id}/rol`, { rol: 'staff' });
  // Con X fuera, el administrador del gimnasio es Y. Cambiarle el correo le repone la clave.
  await corregirAdmin('Ygriega', correos.y2);
  await ponerPassword(y);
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

const quitarCorreos = (id: string) =>
  migrador.prisma.$executeRaw`SELECT _quitar_correo_de_auditoria(${id}::uuid)`;

/** Un registro sobre el gimnasio, como lo deja la API o como lo dejaba la anterior. */
async function registroDeGimnasio(gimnasioId: string, datos: object, accion?: string) {
  const { id } = await migrador.prisma.auditoria.create({
    data: {
      gimnasioId,
      accion: accion ?? ACCIONES_AUDITORIA.GIMNASIO_EDITAR,
      entidad: 'gimnasio',
      entidadId: gimnasioId,
      datos,
    },
  });
  return id;
}

const datosDelRegistro = async (id: string) =>
  (await migrador.prisma.auditoria.findUniqueOrThrow({ where: { id } })).datos;

const cambioDeCorreo = (antes: string, despues: string) => ({
  adminNombre: { antes: 'Equis', despues: 'Equis' },
  adminEmail: { antes, despues },
});

describe('los registros anteriores, que solo tienen el correo', () => {
  it('sigue la cadena de correos de la cuenta y deja los del otro administrador', async () => {
    const { gimnasio, admin } = await crearGimnasioCompleto(migrador.prisma);
    const primero = correoNuevo('primero');
    const segundo = correoNuevo('segundo');
    const creado = await registroDeGimnasio(
      gimnasio.id,
      { nombre: 'Gimnasio', admin: primero },
      ACCIONES_AUDITORIA.GIMNASIO_CREAR,
    );
    const uno = await registroDeGimnasio(gimnasio.id, cambioDeCorreo(primero, segundo));
    const dos = await registroDeGimnasio(gimnasio.id, cambioDeCorreo(segundo, admin.email));
    const ajeno = cambioDeCorreo(correoNuevo('y1'), correoNuevo('y2'));
    const deOtro = await registroDeGimnasio(gimnasio.id, ajeno);

    await quitarCorreos(admin.id);

    expect(await datosDelRegistro(creado)).toEqual({ nombre: 'Gimnasio' });
    expect([await datosDelRegistro(uno), await datosDelRegistro(dos)]).toEqual([{}, {}]);
    expect(await datosDelRegistro(deOtro)).toEqual(ajeno);
  });

  it('no limpia los de antes de que existiera la cuenta: ese correo era de otra persona', async () => {
    const { gimnasio, admin } = await crearGimnasioCompleto(migrador.prisma);
    const anterior = correoNuevo('anterior');
    const antiguo = { nombre: 'Gimnasio', admin: admin.email };
    const creado = await registroDeGimnasio(
      gimnasio.id,
      antiguo,
      ACCIONES_AUDITORIA.GIMNASIO_CREAR,
    );
    const eslabon = cambioDeCorreo(anterior, admin.email);
    const corregido = await registroDeGimnasio(gimnasio.id, eslabon);
    await migrador.prisma.$executeRaw`
      UPDATE auditoria SET creado_en = now() - interval '1 day'
      WHERE id IN (${creado}::uuid, ${corregido}::uuid)`;
    // Uno posterior con el correo anterior: la cadena no pasa por un registro de antes.
    const posterior = cambioDeCorreo(anterior, correoNuevo('otro'));
    const despues = await registroDeGimnasio(gimnasio.id, posterior);

    await quitarCorreos(admin.id);

    expect(await datosDelRegistro(creado)).toEqual(antiguo);
    expect(await datosDelRegistro(corregido)).toEqual(eslabon);
    expect(await datosDelRegistro(despues)).toEqual(posterior);
  });

  it('un registro que dice de qué cuenta es no se busca por correo', async () => {
    const { gimnasio, admin } = await crearGimnasioCompleto(migrador.prisma);
    const deOtra = { adminId: randomUUID(), ...cambioDeCorreo(admin.email, admin.email) };
    const ajeno = await registroDeGimnasio(gimnasio.id, deOtra);

    await quitarCorreos(admin.id);

    expect(await datosDelRegistro(ajeno)).toEqual(deOtra);
  });
});

describe('el correo de la cuenta borrada', () => {
  it('no queda en ninguna tabla ni en la bitácora, y el resto de cada registro sí', async () => {
    const { gimnasio, x, y, z, correos, nombre } = await gimnasioConHistoria();
    // Antes de purgar el buscador los encuentra donde deben estar: si no, no probaría nada.
    // Lo que se corrigió desde el gimnasio no queda anotado: x1, x2 e y1 ya no están.
    for (const correo of [correos.x1, correos.x2, correos.y1]) {
      expect(await buscarTexto(migrador.prisma, correo)).toEqual([]);
    }
    for (const correo of [correos.x3, correos.z1, correos.z2]) {
      expect(await buscarTexto(migrador.prisma, correo)).toEqual(['auditoria.datos']);
    }
    for (const correo of [correos.x4, correos.z3]) {
      expect(await buscarTexto(migrador.prisma, correo.toUpperCase())).toEqual([
        'auditoria.datos',
        'usuarios.email',
      ]);
    }
    expect(await buscarTexto(migrador.prisma, correos.y2)).toEqual(['usuarios.email']);
    await cancelar(gimnasio.id, '3 years');

    await purgarCuentasVencidas(app.prisma);

    for (const correo of Object.values(correos)) {
      expect(await buscarTexto(migrador.prisma, correo)).toEqual([]);
    }
    // X y Z no hicieron nada; Y editó a otros y su nombre tiene que quedar.
    expect([await cuenta(x), await cuenta(z)]).toEqual([null, null]);
    expect((await cuenta(y))?.nombre).toBe('Ygriega');
    expect(await bitacoraDe(gimnasio.id, ACCIONES_AUDITORIA.GIMNASIO_CREAR)).toEqual([
      { nombre, adminId: x },
    ]);
    const editados = await bitacoraDe(gimnasio.id, ACCIONES_AUDITORIA.GIMNASIO_EDITAR);
    // Queda qué cuenta era, nunca su nombre ni su correo.
    expect(editados.map((datos) => Object.keys(datos as object).sort())).toEqual(
      Array.from({ length: 3 }, () => [
        'adminId',
        'cambioElCorreo',
        'cambioElNombre',
        'nombre',
        'rut',
        'telefono',
      ]),
    );
    // Z se borró entero: sus registros tampoco llevan su nombre.
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_CREAR)).toEqual([{ rol: 'staff' }]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_EDITAR)).toEqual([{}, {}]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_CAMBIAR_ROL)).toEqual([
      { rol: { antes: 'staff', despues: 'entrenador' } },
    ]);
    expect(await bitacoraDe(z, ACCIONES_AUDITORIA.USUARIO_REENVIAR_ACCESO)).toEqual([{}]);
  });

  it('quita solo los correos de esa cuenta, no los de otro administrador', async () => {
    const { x, z, correos } = await gimnasioConHistoria();
    const otro = await gimnasioConHistoria();

    await quitarCorreos(z);

    expect(await buscarTexto(migrador.prisma, correos.z1)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, correos.x3)).toEqual(['auditoria.datos']);

    await quitarCorreos(x);

    expect(await buscarTexto(migrador.prisma, correos.x3)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, correos.x4)).toEqual(['usuarios.email']);
    expect(await buscarTexto(migrador.prisma, otro.correos.x3)).toEqual(['auditoria.datos']);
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
    expect((await acceso(correos.y2)).estado).toBe(200);
    const antes = enviadosA(correos.y2);
    await olvide(correos.y2);
    expect(enviadosA(correos.y2)).toBe(antes + 1);
    await cancelar(gimnasio.id, '3 years');

    await purgarCuentasVencidas(app.prisma);

    const inexistente = await acceso(correoNuevo('nadie'));
    expect(inexistente.estado).toBe(401);
    expect(await acceso(correos.y2)).toEqual(inexistente);
    expect(await acceso(`${y}@eliminado.invalid`)).toEqual(inexistente);
    const total = api.canales.correo.correos.length;
    await olvide(correos.y2);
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
        ('purgar_cuentas_canceladas', 'purgar_cuentas_vencidas', 'olvidar_administrador_anterior',
         '_eliminar_datos_cuenta', '_quitar_correo_de_auditoria')
      ORDER BY p.proname COLLATE "C"`;
    expect(filas).toEqual([
      { nombre: '_eliminar_datos_cuenta', publico: false, aplicacion: false },
      { nombre: '_quitar_correo_de_auditoria', publico: false, aplicacion: false },
      { nombre: 'olvidar_administrador_anterior', publico: false, aplicacion: true },
      { nombre: 'purgar_cuentas_canceladas', publico: false, aplicacion: true },
      { nombre: 'purgar_cuentas_vencidas', publico: false, aplicacion: true },
    ]);
  });

  it('olvidar_administrador_anterior exige superadmin y una cuenta del gimnasio', async () => {
    const { gimnasio, admin } = await crearGimnasioCompleto(migrador.prisma);
    const ajeno = await crearGimnasioCompleto(migrador.prisma);
    const olvidar = (id: string, superadmin: boolean) =>
      enContexto(
        app.prisma,
        { usuarioId: superadminId, gimnasioId: gimnasio.id, superadmin },
        (tx) => tx.$executeRaw`SELECT olvidar_administrador_anterior(${id}::uuid)`,
      );

    await expect(olvidar(admin.id, false)).rejects.toThrow(/solo el superadmin/);
    await expect(olvidar(ajeno.admin.id, true)).rejects.toThrow(/la cuenta no existe/);
    await expect(olvidar(admin.id, true)).resolves.toBeDefined();
  });
});
