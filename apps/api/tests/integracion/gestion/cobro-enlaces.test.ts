import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  fechaADate,
  hoyEnChile,
  type EnlacePago,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import { turnoDelSocio } from '../../../src/modules/cobro-en-linea/enlaces.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import {
  crearCuentaCobro,
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * El enlace de pago de cada socio: uno activo, estable, que el personal copia y manda. Se pide,
 * se regenera (el anterior deja de servir) y se revoca al eliminar los datos del socio.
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

/** Un gimnasio con sus tres roles y un socio con membresía; con el plan Pro o sin él. */
async function gimnasioDePrueba(pro: boolean) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: pro ? ['cobro_en_linea'] : [],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await conSesion(gimnasio.id, 'admin');
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.usuario.id,
  });
  return {
    gimnasio,
    admin,
    staff: await conSesion(gimnasio.id, 'staff'),
    entrenador: await conSesion(gimnasio.id, 'entrenador'),
    socio,
    membresia,
  };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

const pedir = (metodo: 'GET' | 'POST', socioId: string, token: string, regenerar = false) =>
  prueba.app.inject({
    method: metodo,
    url: `/v1/socios/${socioId}/enlace-pago${regenerar ? '/regenerar' : ''}`,
    headers: conToken(token),
  });

const activosDe = (socioId: string) =>
  migrador.prisma.enlacePago.findMany({ where: { socioId, revocadoEn: null } });

describe('GET /v1/socios/:id/enlace-pago', () => {
  it('pedir el enlace dos veces devuelve el mismo código', async () => {
    const g = await gimnasioDePrueba(true);

    const primera = await pedir('GET', g.socio.id, g.admin.token);
    expect(primera.statusCode).toBe(200);
    const enlace = primera.json<EnlacePago>();
    expect(enlace.codigo).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(enlace.url).toBe(`${prueba.config.APP_URL}/pagar/${enlace.codigo}`);

    const segunda = await pedir('GET', g.socio.id, g.staff.token);
    expect(segunda.json<EnlacePago>().codigo).toBe(enlace.codigo);

    const filas = await migrador.prisma.enlacePago.findMany({ where: { socioId: g.socio.id } });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ codigo: enlace.codigo, creadoPorId: g.admin.usuario.id });
  });

  it('dos primeras peticiones a la vez no fallan y devuelven el mismo enlace', async () => {
    const g = await gimnasioDePrueba(true);

    const respuestas = await Promise.all(
      [g.admin, g.staff, g.entrenador, g.admin, g.staff].map((quien) =>
        pedir('GET', g.socio.id, quien.token),
      ),
    );

    expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    const codigos = new Set(respuestas.map((r) => r.json<EnlacePago>().codigo));
    expect(codigos.size).toBe(1);
    expect(await activosDe(g.socio.id)).toHaveLength(1);
  });

  it('dice si el cobro está encendido, para quien no puede leer el estado del cobro', async () => {
    const g = await gimnasioDePrueba(true);
    const leer = async () =>
      (await pedir('GET', g.socio.id, g.entrenador.token)).json<EnlacePago>().encendido;

    expect(await leer()).toBe(false);

    const cuenta = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
    expect(await leer()).toBe(true);

    await migrador.prisma.cuentaCobro.update({
      where: { id: cuenta.id },
      data: { encendido: false },
    });
    expect(await leer()).toBe(false);
  });

  it('sin la configuración para cobrar, se entrega como apagado aunque la cuenta esté encendida', async () => {
    const g = await gimnasioDePrueba(true);
    await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
    // La misma condición que usa la página de pago: sin clave de cifrado no se puede cobrar.
    const sinClave = await crearAppDePrueba(undefined, { MP_CLAVE_CIFRADO: '' });
    try {
      const respuesta = await sinClave.app.inject({
        method: 'GET',
        url: `/v1/socios/${g.socio.id}/enlace-pago`,
        headers: conToken(g.admin.token),
      });
      expect(respuesta.json<EnlacePago>().encendido).toBe(false);
    } finally {
      await sinClave.cerrar();
    }
  });

  it('sin la función del plan responde 403', async () => {
    const g = await gimnasioDePrueba(false);

    for (const [metodo, regenerar] of [
      ['GET', false],
      ['POST', true],
    ] as const) {
      const respuesta = await pedir(metodo, g.socio.id, g.admin.token, regenerar);
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
        CODIGOS_ERROR.FUNCION_NO_INCLUIDA,
      );
    }
    expect(await migrador.prisma.enlacePago.count({ where: { socioId: g.socio.id } })).toBe(0);
  });

  it('un socio de otro gimnasio responde 404', async () => {
    const g = await gimnasioDePrueba(true);
    const otro = await gimnasioDePrueba(true);

    for (const [metodo, regenerar] of [
      ['GET', false],
      ['POST', true],
    ] as const) {
      const respuesta = await pedir(metodo, otro.socio.id, g.admin.token, regenerar);
      expect(respuesta.statusCode).toBe(404);
    }
    const inexistente = await pedir('GET', randomUUID(), g.admin.token);
    expect(inexistente.statusCode).toBe(404);
    expect(await migrador.prisma.enlacePago.count({ where: { socioId: otro.socio.id } })).toBe(0);
  });

  it('sin sesión responde 401', async () => {
    const g = await gimnasioDePrueba(true);
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/socios/${g.socio.id}/enlace-pago`,
    });
    expect(respuesta.statusCode).toBe(401);
  });
});

describe('POST /v1/socios/:id/enlace-pago/regenerar', () => {
  it('regenerar revoca el anterior y crea otro', async () => {
    const g = await gimnasioDePrueba(true);
    const anterior = (await pedir('GET', g.socio.id, g.admin.token)).json<EnlacePago>();

    const respuesta = await pedir('POST', g.socio.id, g.staff.token, true);
    expect(respuesta.statusCode).toBe(200);
    const nuevo = respuesta.json<EnlacePago>();
    expect(nuevo.codigo).not.toBe(anterior.codigo);
    expect(nuevo.url).toBe(`${prueba.config.APP_URL}/pagar/${nuevo.codigo}`);

    const filas = await migrador.prisma.enlacePago.findMany({ where: { socioId: g.socio.id } });
    expect(filas).toHaveLength(2);
    expect(filas.find((f) => f.codigo === anterior.codigo)?.revocadoEn).not.toBeNull();
    expect(filas.find((f) => f.codigo === nuevo.codigo)?.revocadoEn).toBeNull();

    // El nuevo es el que se entrega desde ahora.
    const siguiente = await pedir('GET', g.socio.id, g.admin.token);
    expect(siguiente.json<EnlacePago>().codigo).toBe(nuevo.codigo);
  });

  it('queda en la auditoría, sin el código', async () => {
    const g = await gimnasioDePrueba(true);
    await pedir('GET', g.socio.id, g.admin.token);
    const nuevo = (await pedir('POST', g.socio.id, g.staff.token, true)).json<EnlacePago>();

    const registros = await migrador.prisma.auditoria.findMany({
      where: {
        gimnasioId: g.gimnasio.id,
        accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_REGENERAR_ENLACE,
      },
    });
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      usuarioId: g.staff.usuario.id,
      entidad: 'socio',
      entidadId: g.socio.id,
    });
    expect(JSON.stringify(registros[0]?.datos)).not.toContain(nuevo.codigo);
  });

  it('regenerar sin enlace previo crea uno', async () => {
    const g = await gimnasioDePrueba(true);
    const respuesta = await pedir('POST', g.socio.id, g.admin.token, true);
    expect(respuesta.statusCode).toBe(200);
    expect(await activosDe(g.socio.id)).toHaveLength(1);
  });

  it('dos regeneraciones a la vez dejan un solo enlace activo', async () => {
    const g = await gimnasioDePrueba(true);
    await pedir('GET', g.socio.id, g.admin.token);

    const respuestas = await Promise.all([
      pedir('POST', g.socio.id, g.admin.token, true),
      pedir('POST', g.socio.id, g.staff.token, true),
    ]);

    expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await activosDe(g.socio.id)).toHaveLength(1);
  });
});

describe('eliminar los datos de un socio', () => {
  const eliminar = (g: Gimnasio, socioId: string) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/socios/${socioId}/eliminar-datos`,
      headers: conToken(g.admin.token),
      payload: { rut: g.socio.rut },
    });

  it('eliminar los datos de un socio revoca su enlace', async () => {
    const g = await gimnasioDePrueba(true);
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: g.admin.usuario.id,
        vencimientoAnterior: g.membresia.vencimiento,
        vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 30 * 86_400_000),
      },
    });
    const enlace = (await pedir('GET', g.socio.id, g.admin.token)).json<EnlacePago>();

    const respuesta = await eliminar(g, g.socio.id);
    expect(respuesta.statusCode).toBe(200);

    expect(await activosDe(g.socio.id)).toHaveLength(0);
    const fila = await migrador.prisma.enlacePago.findUniqueOrThrow({
      where: { codigo: enlace.codigo },
    });
    expect(fila.revocadoEn).not.toBeNull();
  });

  it('sin historial, el socio se borra por completo y su enlace con él', async () => {
    const g = await gimnasioDePrueba(true);
    await pedir('GET', g.socio.id, g.admin.token);

    const respuesta = await eliminar(g, g.socio.id);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ resultado: string }>().resultado).toBe('borrado');

    expect(await migrador.prisma.enlacePago.count({ where: { socioId: g.socio.id } })).toBe(0);
  });

  it('con un cobro abierto, el socio se anonimiza y su enlace queda revocado', async () => {
    const g = await gimnasioDePrueba(true);
    const enlace = (await pedir('GET', g.socio.id, g.admin.token)).json<EnlacePago>();
    const fila = await migrador.prisma.enlacePago.findUniqueOrThrow({
      where: { codigo: enlace.codigo },
    });
    await migrador.prisma.cobroEnLinea.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        enlaceId: fila.id,
        monto: 25_000,
        periodos: 1,
        vencimientoBase: g.membresia.vencimiento,
        planId: g.membresia.planId,
        expiraEn: new Date(Date.now() + 3_600_000),
      },
    });

    const respuesta = await eliminar(g, g.socio.id);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ resultado: string }>().resultado).toBe('anonimizado');

    const despues = await migrador.prisma.enlacePago.findUniqueOrThrow({ where: { id: fila.id } });
    expect(despues.revocadoEn).not.toBeNull();
    expect(await migrador.prisma.cobroEnLinea.count({ where: { enlaceId: fila.id } })).toBe(1);
  });

  it('un socio eliminado ya no tiene enlace: responde 404 y no crea otro', async () => {
    const g = await gimnasioDePrueba(true);
    await pedir('GET', g.socio.id, g.admin.token);
    expect((await eliminar(g, g.socio.id)).statusCode).toBe(200);

    expect((await pedir('GET', g.socio.id, g.admin.token)).statusCode).toBe(404);
    expect((await pedir('POST', g.socio.id, g.admin.token, true)).statusCode).toBe(404);
    expect(await activosDe(g.socio.id)).toHaveLength(0);
  });
});

describe('turno por socio', () => {
  it('es el mismo con el id del socio en mayúsculas', async () => {
    const socioId = randomUUID();
    const libre = await migrador.prisma.$transaction(async (tx) => {
      await turnoDelSocio(tx, socioId.toUpperCase());
      // Otra conexión, mientras la primera tiene el turno.
      const [fila] = await migrador.prisma.$queryRaw<{ libre: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${socioId}, 0)) AS "libre"`;
      return fila?.libre;
    });
    expect(libre).toBe(false);
  });
});
