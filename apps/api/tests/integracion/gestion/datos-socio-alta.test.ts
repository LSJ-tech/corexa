import { randomBytes } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  hoyEnChile,
  MENSAJE_DATOS_ENVIADOS,
  type EnvioDatos,
  type ListaEnvios,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import { darDeBaja } from '../../../src/modules/whatsapp/baja.js';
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
  crearPlan,
  crearSocio,
  crearUsuario,
  personaFicticia,
  rutFicticio,
} from '../../apoyo/fabricas.js';

/** Inscribir a quien llenó "Actualiza tus datos": el alta desde su envío y lo que la prepara. */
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

const REVISADO = 'Este envío ya fue revisado.';
const CAMBIO = 'Este envío cambió. Revísalo de nuevo.';
const RUT_REPETIDO = 'Ya existe un socio con ese RUT en este gimnasio.';
const APAGADA = 'La actualización de datos no está activada en tu gimnasio.';

/** Un instante fijo: las pruebas no dependen de la hora a la que corren. */
const ENVIADO = new Date('2026-06-10T16:00:00Z');
const PRIMER_PAGO = { monto: 25_000, medio: 'efectivo', referencia: null };

async function gimnasio(encendida = true) {
  const { gimnasio: creado, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  await migrador.prisma.gimnasio.update({
    where: { id: creado.id },
    data: { actualizarDatos: encendida },
  });
  return {
    id: creado.id,
    adminId: admin.id,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    plan: await crearPlan(migrador.prisma, creado.id),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function tokenDe(g: Gimnasio, rol: 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return accessTokenDe(await login(prueba.app, usuario.email));
}

function envio(g: Gimnasio, datos: Record<string, unknown> = {}) {
  return migrador.prisma.envioDatos.create({
    data: {
      gimnasioId: g.id,
      rut: rutFicticio(),
      nombre: 'Juan',
      apellido: 'Ejemplo',
      telefono: '+56911112222',
      email: 'juan@ejemplo.cl',
      aceptaWhatsapp: true,
      aceptaCorreo: true,
      creadoEn: ENVIADO,
      enviadoEn: ENVIADO,
      ...datos,
    },
  });
}
type Envio = Awaited<ReturnType<typeof envio>>;

async function ficha(g: Gimnasio, datos: Record<string, unknown> = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  return migrador.prisma.socio.update({ where: { id: creado.id }, data: datos });
}

/** Lo que manda "Nuevo socio" lleno con los datos del envío, salvo lo que se cambie. */
function cuerpoDe(g: Gimnasio, e: Envio, cambios: Record<string, unknown> = {}) {
  return {
    rut: e.rut,
    nombre: e.nombre,
    apellido: e.apellido,
    telefono: e.telefono,
    email: e.email,
    fechaNacimiento: null,
    aceptaWhatsapp: e.aceptaWhatsapp,
    aceptaCorreo: e.aceptaCorreo,
    membresia: { planId: g.plan.id, inicio: hoyEnChile() },
    envio: { id: e.id, veces: e.veces },
    ...cambios,
  };
}

async function crear(g: Gimnasio, cuerpo: object, token = g.token) {
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/socios',
    remoteAddress: ipNueva(),
    headers: conToken(token),
    payload: cuerpo,
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
}

/** Crea y exige que resulte; devuelve la ficha de la respuesta. */
async function creado(g: Gimnasio, cuerpo: object, token = g.token) {
  const respuesta = await crear(g, cuerpo, token);
  expect(respuesta.statusCode, respuesta.body).toBe(201);
  return respuesta.json<{ socio: SocioDetalle }>().socio;
}

const pedir = (g: Gimnasio, ruta: string) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/datos-socio${ruta}`,
    remoteAddress: ipNueva(),
    headers: conToken(g.token),
  });

async function lista(g: Gimnasio) {
  const respuesta = await pedir(g, '');
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<ListaEnvios>();
}

const mensajeDe = (respuesta: { body: string }) =>
  (JSON.parse(respuesta.body) as { error: { mensaje: string } }).error.mensaje;

const envioEnBase = (id: string) => migrador.prisma.envioDatos.findUnique({ where: { id } });
const socioEnBase = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const sociosDe = (g: Gimnasio) => migrador.prisma.socio.count({ where: { gimnasioId: g.id } });
const auditoriaDe = (g: Gimnasio, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id, accion } });

/** Nada se creó y el envío sigue en la lista. */
async function nadaCambio(g: Gimnasio, e: Envio, socios = 0) {
  expect(await sociosDe(g)).toBe(socios);
  expect(await envioEnBase(e.id)).not.toBeNull();
  expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.id } })).toBe(0);
  expect(await migrador.prisma.membresia.count({ where: { gimnasioId: g.id } })).toBe(0);
  expect(await auditoriaDe(g, ACCIONES_AUDITORIA.SOCIO_CREAR)).toHaveLength(0);
}

describe('crear al socio desde su envío', () => {
  it.each([
    ['sin primer pago', undefined, 0],
    ['con primer pago', PRIMER_PAGO, 1],
  ])('%s deja al socio y borra el envío', async (_caso, primerPago, pagos) => {
    const g = await gimnasio();
    const e = await envio(g);
    const socio = await creado(
      g,
      cuerpoDe(g, e, {
        membresia: {
          planId: g.plan.id,
          inicio: hoyEnChile(),
          ...(primerPago === undefined ? {} : { primerPago }),
        },
      }),
    );

    expect(socio).toMatchObject({ rut: e.rut, nombre: 'Juan', apellido: 'Ejemplo' });
    expect(await envioEnBase(e.id)).toBeNull();
    expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.id } })).toBe(pagos);
  });

  it('guarda el RUT que corrigió recepción', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const rut = rutFicticio();
    const socio = await creado(g, cuerpoDe(g, e, { rut }));
    expect((await socioEnBase(socio.id)).rut).toBe(rut);
    expect(await envioEnBase(e.id)).toBeNull();
  });

  it('de un mayor de edad no anota una declaración que no se le pidió', async () => {
    const g = await gimnasio();
    const adulto = await envio(g, { fechaNacimiento: new Date('1987-03-21') });
    await creado(g, cuerpoDe(g, adulto));
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.SOCIO_CREAR);
    expect(evento?.datos).toMatchObject({ envioId: adulto.id });
    expect(evento?.datos).not.toHaveProperty('declaroEdad');
  });

  it('anota el envío y la declaración de edad, sin teléfono ni correo', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const socio = await creado(g, cuerpoDe(g, e));

    const eventos = await auditoriaDe(g, ACCIONES_AUDITORIA.SOCIO_CREAR);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ entidadId: socio.id, usuarioId: g.adminId });
    expect(eventos[0]?.datos).toEqual({
      rut: e.rut,
      nombre: 'Juan Ejemplo',
      envioId: e.id,
      declaroEdad: true,
    });
    const todo = JSON.stringify(
      await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id } }),
    );
    expect(todo).not.toContain('911112222');
    expect(todo).not.toContain('juan@ejemplo.cl');
  });

  it('administrador, staff y entrenador pueden', async () => {
    const g = await gimnasio();
    for (const token of [g.token, await tokenDe(g, 'staff'), await tokenDe(g, 'entrenador')]) {
      const persona = personaFicticia('Ejemplo');
      const e = await envio(g, { ...persona, email: null, aceptaCorreo: false });
      await creado(g, cuerpoDe(g, e), token);
      expect(await envioEnBase(e.id)).toBeNull();
    }
  });
});

describe('fecha de los permisos', () => {
  /** Entre justo antes y justo después del alta. */
  async function creadoAhora(g: Gimnasio, cuerpo: object) {
    const desde = Date.now();
    const socio = await socioEnBase((await creado(g, cuerpo)).id);
    const esAhora = (fecha: Date | null) =>
      fecha !== null && fecha.getTime() >= desde && fecha.getTime() <= Date.now();
    return { socio, esAhora };
  }

  it('es la del envío si la persona marcó la casilla y no cambió el número ni el correo', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const socio = await socioEnBase((await creado(g, cuerpoDe(g, e))).id);
    expect(socio).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ENVIADO,
      aceptaCorreo: true,
      aceptaCorreoEn: ENVIADO,
    });
  });

  it('es la del momento para lo que recepción cambió', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const otroNumero = await creadoAhora(g, cuerpoDe(g, e, { telefono: '+56933334444' }));
    expect(otroNumero.esAhora(otroNumero.socio.aceptaWhatsappEn)).toBe(true);
    expect(otroNumero.socio.aceptaCorreoEn).toEqual(ENVIADO);

    const otro = await gimnasio();
    const segundo = await envio(otro);
    const otroCorreo = await creadoAhora(
      otro,
      cuerpoDe(otro, segundo, { email: 'otra@ejemplo.cl' }),
    );
    expect(otroCorreo.esAhora(otroCorreo.socio.aceptaCorreoEn)).toBe(true);
    expect(otroCorreo.socio.aceptaWhatsappEn).toEqual(ENVIADO);
  });

  it('es la del momento si la casilla no venía marcada, y no hay fecha sin permiso', async () => {
    const g = await gimnasio();
    const e = await envio(g, { aceptaWhatsapp: false, aceptaCorreo: false });
    const { socio, esAhora } = await creadoAhora(g, cuerpoDe(g, e, { aceptaWhatsapp: true }));
    expect(esAhora(socio.aceptaWhatsappEn)).toBe(true);
    expect(socio.aceptaCorreoEn).toBeNull();
  });
});

describe('con una BAJA de WhatsApp de ese celular en otra ficha', () => {
  const HORA = 3_600_000;
  const TELEFONO = '+56911112222';

  /** Otra ficha del gimnasio con ese celular responde BAJA en ese instante. */
  async function bajaEnOtraFicha(g: Gimnasio, cuando: Date) {
    await ficha(g, { telefono: TELEFONO });
    await darDeBaja(prueba.prisma, g.id, {
      telefono: TELEFONO,
      momento: cuando.getTime() / 1000,
      ahora: new Date(),
    });
  }
  const DESPUES = new Date(ENVIADO.getTime() + HORA);

  /** Recepción ya confirmó que es otra persona: el celular lo comparte con la otra ficha. */
  async function alta(g: Gimnasio, e: Envio, cambios: Record<string, unknown> = {}) {
    const socio = await creado(g, cuerpoDe(g, e, { confirmaNuevo: true, ...cambios }));
    return socioEnBase(socio.id);
  }

  it.each([
    ['marcada en el alta', true],
    ['desmarcada en el alta', false],
  ])(
    'posterior al envío, con la casilla %s: queda sin WhatsApp y con esa baja',
    async (_caso, aceptaWhatsapp) => {
      const g = await gimnasio();
      const e = await envio(g);
      await bajaEnOtraFicha(g, DESPUES);
      expect(await alta(g, e, { aceptaWhatsapp })).toMatchObject({
        aceptaWhatsapp: false,
        aceptaWhatsappEn: null,
        whatsappBajaEn: DESPUES,
        aceptaCorreo: true,
      });
    },
  );

  it('anterior al envío: se crea con WhatsApp y la fecha del envío', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    await bajaEnOtraFicha(g, new Date(ENVIADO.getTime() - HORA));
    expect(await alta(g, e)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ENVIADO,
      whatsappBajaEn: null,
    });
  });

  it('con el teléfono cambiado en el alta, el permiso es del momento', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    await bajaEnOtraFicha(g, DESPUES);
    const desde = Date.now();
    const socio = await alta(g, e, { telefono: '+56933334444' });
    expect(socio).toMatchObject({ aceptaWhatsapp: true, whatsappBajaEn: null });
    expect(socio.aceptaWhatsappEn?.getTime()).toBeGreaterThanOrEqual(desde);
  });

  it('la de otro gimnasio no cuenta', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    await bajaEnOtraFicha(await gimnasio(), DESPUES);
    expect(await socioEnBase((await creado(g, cuerpoDe(g, e))).id)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ENVIADO,
      whatsappBajaEn: null,
    });
  });

  it('el envío la trae, con la más reciente; sin baja, o de otro gimnasio, viene en null', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    await bajaEnOtraFicha(await gimnasio(), DESPUES);
    const bajaDe = async () =>
      (await pedir(g, `/${e.id}`)).json<{ envio: EnvioDatos }>().envio.bajaDelNumero;
    expect(await bajaDe()).toBeNull();

    await ficha(g, { telefono: TELEFONO, whatsappBajaEn: ENVIADO });
    await ficha(g, { telefono: TELEFONO, whatsappBajaEn: DESPUES });
    // La de una ficha eliminada no cuenta.
    const masTarde = new Date(DESPUES.getTime() + HORA);
    await ficha(g, { telefono: TELEFONO, whatsappBajaEn: masTarde, eliminadoEn: new Date() });
    expect(await bajaDe()).toBe(DESPUES.toISOString());
    expect((await lista(g)).envios[0]?.bajaDelNumero).toBe(DESPUES.toISOString());
  });
});

describe('cuando no se puede crear', () => {
  it('si el socio reenvió, pide revisarlo de nuevo', async () => {
    const g = await gimnasio();
    const e = await envio(g, { veces: 2 });
    const respuesta = await crear(g, cuerpoDe(g, e, { envio: { id: e.id, veces: 1 } }));
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(CAMBIO);
    await nadaCambio(g, e);
  });

  it('un envío ya revisado responde 404', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    await migrador.prisma.envioDatos.delete({ where: { id: e.id } });
    const respuesta = await crear(g, cuerpoDe(g, e));
    expect(respuesta.statusCode).toBe(404);
    expect(mensajeDe(respuesta)).toBe(REVISADO);
    expect(await sociosDe(g)).toBe(0);
  });

  it('el envío de otro gimnasio responde 404 y queda como estaba', async () => {
    const g = await gimnasio();
    const ajeno = await gimnasio();
    const e = await envio(ajeno);
    const respuesta = await crear(g, cuerpoDe(g, e));
    expect(respuesta.statusCode).toBe(404);
    expect(mensajeDe(respuesta)).toBe(REVISADO);
    expect(await sociosDe(g)).toBe(0);
    await nadaCambio(ajeno, e);
  });

  it('con la función apagada responde 403', async () => {
    const g = await gimnasio(false);
    const e = await envio(g);
    const respuesta = await crear(g, cuerpoDe(g, e));
    expect(respuesta.statusCode).toBe(403);
    expect(mensajeDe(respuesta)).toBe(APAGADA);
    await nadaCambio(g, e);
  });

  it('pide un identificador y unas veces válidos', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    for (const malo of [{ id: 'no-es-uuid', veces: 1 }, { id: e.id, veces: 0 }, { id: e.id }]) {
      expect((await crear(g, cuerpoDe(g, e, { envio: malo }))).statusCode).toBe(400);
    }
    await nadaCambio(g, e);
  });

  it('con el RUT de un socio responde lo de siempre, sin preguntar si es otra persona', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, { nombre: 'Juan', apellido: 'Ejemplo' });
    const e = await envio(g, { rut: socio.rut });
    const respuesta = await crear(g, cuerpoDe(g, e, { confirmaNuevo: true }));
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(RUT_REPETIDO);
    await nadaCambio(g, e, 1);
  });

  it('con un parecido sin confirmar conserva el envío; confirmado, crea y anota su id', async () => {
    const g = await gimnasio();
    const parecido = await ficha(g, { telefono: '+56911112222' });
    const e = await envio(g);
    const respuesta = await crear(g, cuerpoDe(g, e));
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json()).toMatchObject({ error: { codigo: 'SOCIO_PARECIDO' } });
    await nadaCambio(g, e, 1);

    await creado(g, cuerpoDe(g, e, { confirmaNuevo: true }));
    expect(await envioEnBase(e.id)).toBeNull();
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.SOCIO_CREAR);
    expect(evento?.datos).toMatchObject({ envioId: e.id, parecidos: [parecido.id] });
  });

  it('si el primer pago falla, no queda nada y el envío sigue', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const cuerpo = cuerpoDe(g, e, {
      membresia: { planId: g.plan.id, inicio: hoyEnChile(), primerPago: PRIMER_PAGO },
    });
    // Una falla de la base justo al registrar el pago de este gimnasio.
    await migrador.prisma.$executeRawUnsafe(`
      CREATE FUNCTION prueba_falla_alta_desde_envio() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'falla interna de prueba'; END $$`);
    try {
      await migrador.prisma.$executeRawUnsafe(`
        CREATE TRIGGER prueba_falla_alta_desde_envio BEFORE INSERT ON pagos FOR EACH ROW
        WHEN (NEW.gimnasio_id = '${g.id}') EXECUTE FUNCTION prueba_falla_alta_desde_envio()`);
      expect((await crear(g, cuerpo)).statusCode).toBe(500);
      await nadaCambio(g, e);
    } finally {
      await migrador.prisma.$executeRawUnsafe(
        'DROP FUNCTION prueba_falla_alta_desde_envio() CASCADE',
      );
    }
    await creado(g, cuerpo);
    expect(await envioEnBase(e.id)).toBeNull();
  });
});

describe('a la vez', () => {
  it('dos personas de recepción: se crea uno solo y a la otra se le dice por qué', async () => {
    const g = await gimnasio();
    const e = await envio(g);
    const respuestas = await Promise.all([crear(g, cuerpoDe(g, e)), crear(g, cuerpoDe(g, e))]);

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([201, 404]);
    const segunda = respuestas.find((r) => r.statusCode === 404);
    expect(segunda && mensajeDe(segunda)).toBe(REVISADO);
    expect(await sociosDe(g)).toBe(1);
    expect(await auditoriaDe(g, ACCIONES_AUDITORIA.SOCIO_CREAR)).toHaveLength(1);
  });

  it('reenviar y crear no se traban', async () => {
    const g = await gimnasio();
    const { codigo } = await migrador.prisma.codigoDatos.create({
      data: {
        gimnasioId: g.id,
        creadoPorId: g.adminId,
        codigo: randomBytes(16).toString('base64url'),
      },
    });
    for (let vuelta = 0; vuelta < 3; vuelta += 1) {
      const persona = personaFicticia('Ejemplo');
      const e = await envio(g, { ...persona, email: null, aceptaCorreo: false });
      const reenvio = prueba.app.inject({
        method: 'POST',
        url: `/v1/mis-datos/${codigo}`,
        remoteAddress: ipNueva(),
        headers: { origin: origen },
        payload: {
          rut: e.rut,
          nombre: e.nombre,
          apellido: e.apellido,
          fechaNacimiento: '2001-02-03',
          telefono: e.telefono,
          email: 'juan@ejemplo.cl',
          aceptaWhatsapp: true,
          aceptaCorreo: true,
          confirmaEdad: true,
        },
      });
      const [enviado, alta] = await Promise.all([reenvio, crear(g, cuerpoDe(g, e))]);

      expect(enviado.json()).toEqual({ mensaje: MENSAJE_DATOS_ENVIADOS });
      const antes = await envioEnBase(e.id);
      if (alta.statusCode === 201) {
        // El alta ganó: el reenvío quedó como un envío aparte.
        expect(antes).toBeNull();
      } else {
        // El reenvío ganó: no se creó con los datos viejos.
        expect(alta.statusCode, alta.body).toBe(409);
        expect(mensajeDe(alta)).toBe(CAMBIO);
        expect(antes).toMatchObject({ veces: 2 });
      }
    }
  });
});

describe('los parecidos de cada envío', () => {
  it('van con los envíos sin ficha por RUT, haya o no propuesta, y sin el RUT provisorio', async () => {
    const g = await gimnasio();
    const [fila] = await migrador.prisma.$queryRaw<{ rut: string }[]>`
      SELECT unnest(generar_ruts_pendientes(1)) AS "rut"`;
    const sinRut = await ficha(g, {
      rut: fila?.rut,
      rutPendiente: true,
      nombre: 'Juan',
      apellido: 'Ejemplo',
      telefono: null,
    });
    await envio(g, { email: null, aceptaCorreo: false });

    const respuesta = await pedir(g, '');
    expect(respuesta.body).not.toContain(sinRut.rut);
    const [primero] = respuesta.json<ListaEnvios>().envios;
    expect(primero?.propuesta).toEqual({ socioId: sinRut.id, por: 'nombre' });
    expect(primero?.parecidos).toEqual([
      {
        id: sinRut.id,
        nombre: 'Juan',
        apellido: 'Ejemplo',
        rut: null,
        activo: true,
        plan: null,
        coincide: ['nombre'],
      },
    ]);
  });

  it('sin propuesta también van, y con el RUT de un socio no', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, { telefono: '+56911112222' });
    await envio(g);
    await envio(g, { rut: socio.rut, enviadoEn: new Date('2026-06-11T16:00:00Z') });

    const [sinRut, conRut] = (await lista(g)).envios;
    expect(sinRut?.propuesta).toBeNull();
    expect(sinRut?.parecidos).toMatchObject([{ id: socio.id, coincide: ['telefono'] }]);
    expect(conRut?.propuesta).toEqual({ socioId: socio.id, por: 'rut' });
    expect(conRut?.parecidos).toEqual([]);
  });
});

describe('un envío solo', () => {
  it('devuelve lo mismo que la lista', async () => {
    const g = await gimnasio();
    await ficha(g, { telefono: '+56911112222' });
    const e = await envio(g);
    const respuesta = await pedir(g, `/${e.id}`);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const [enLista] = (await lista(g)).envios;
    expect(respuesta.json<{ envio: EnvioDatos }>().envio).toEqual(enLista);
  });

  it('responde 404 si no existe o es de otro gimnasio', async () => {
    const g = await gimnasio();
    const ajeno = await envio(await gimnasio());
    for (const id of [g.id, ajeno.id]) {
      const respuesta = await pedir(g, `/${id}`);
      expect(respuesta.statusCode).toBe(404);
      expect(mensajeDe(respuesta)).toBe(REVISADO);
    }
  });

  it('pide un identificador válido y no tapa la cantidad', async () => {
    const g = await gimnasio();
    expect((await pedir(g, '/no-es-uuid')).statusCode).toBe(400);
    expect((await pedir(g, '/cantidad')).json()).toEqual({ porAprobar: 0 });
  });

  it('con la función apagada responde 403', async () => {
    const g = await gimnasio(false);
    const e = await envio(g);
    const respuesta = await pedir(g, `/${e.id}`);
    expect(respuesta.statusCode).toBe(403);
    expect(mensajeDe(respuesta)).toBe(APAGADA);
  });
});
