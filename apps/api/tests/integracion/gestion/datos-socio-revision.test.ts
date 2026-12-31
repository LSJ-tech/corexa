import { randomBytes } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  parsearFechaISO,
  PERMISO_RESCATE_DESDE,
  sumarDias,
  type ListaEnvios,
  type ListaRescate,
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
import { crearPlan, crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const REVISADO = 'Este envío ya fue revisado.';
const CAMBIO = 'Este envío cambió. Revísalo de nuevo.';
const SIN_SOCIO = 'No encontramos ese socio.';
const CON_PLAN = 'Este socio ya tiene un plan vigente.';
const APAGADA = 'La actualización de datos no está activada en tu gimnasio.';

/** Un instante fijo: las pruebas no dependen de la hora a la que corren. */
const ENVIADO = new Date('2026-06-10T16:00:00Z');
const ANTES = new Date('2026-01-05T16:00:00Z');
const fecha = (texto: string) => {
  const valida = parsearFechaISO(texto);
  if (valida === null) throw new Error(texto);
  return fechaADate(valida);
};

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

interface DatosFicha {
  nombre?: string;
  apellido?: string;
  rut?: string;
  rutPendiente?: boolean;
  telefono?: string | null;
  email?: string | null;
  activo?: boolean;
  eliminadoEn?: Date;
  aceptaWhatsapp?: boolean;
  aceptaWhatsappEn?: Date;
  aceptaCorreo?: boolean;
  aceptaCorreoEn?: Date;
  fechaNacimiento?: Date;
}

async function ficha(g: Gimnasio, datos: DatosFicha = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  return migrador.prisma.socio.update({ where: { id: creado.id }, data: datos });
}

/** Un RUT provisorio como los que pone la base al importar sin RUT. */
async function rutProvisorio(): Promise<string> {
  const [fila] = await migrador.prisma.$queryRaw<{ rut: string }[]>`
    SELECT unnest(generar_ruts_pendientes(1)) AS "rut"`;
  if (fila === undefined) throw new Error('Sin RUT provisorio.');
  return fila.rut;
}

/** Una ficha importada sin RUT y sin teléfono ni correo, salvo que se diga. */
async function fichaSinRut(g: Gimnasio, datos: DatosFicha = {}) {
  return ficha(g, {
    rut: await rutProvisorio(),
    rutPendiente: true,
    nombre: 'Ana',
    apellido: 'Ejemplo',
    telefono: null,
    ...datos,
  });
}

interface DatosEnvio {
  rut?: string;
  nombre?: string;
  apellido?: string;
  telefono?: string;
  email?: string | null;
  aceptaWhatsapp?: boolean;
  aceptaCorreo?: boolean;
  veces?: number;
  enviadoEn?: Date;
  fechaNacimiento?: Date;
}

function envio(g: Gimnasio, datos: DatosEnvio = {}) {
  return migrador.prisma.envioDatos.create({
    data: {
      gimnasioId: g.id,
      rut: rutFicticio(),
      nombre: 'Ana',
      apellido: 'Ejemplo',
      telefono: '+56911112222',
      email: 'ana@ejemplo.cl',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      creadoEn: ENVIADO,
      enviadoEn: ENVIADO,
      ...datos,
    },
  });
}

function pedir(token: string, method: 'GET' | 'POST' | 'DELETE', url: string, cuerpo?: object) {
  return prueba.app.inject({
    method,
    url: `/v1/datos-socio${url}`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
    ...(cuerpo === undefined ? {} : { payload: cuerpo }),
  });
}

const listar = (g: Gimnasio, token = g.token) => pedir(token, 'GET', '');
const aprobar = (
  g: Gimnasio,
  envioId: string,
  cuerpo: { socioId: string } & Record<string, unknown>,
  token = g.token,
) => pedir(token, 'POST', `/${envioId}/aprobar`, { veces: 1, ...cuerpo });
const descartar = (g: Gimnasio, envioId: string, veces = 1, token = g.token) =>
  pedir(token, 'DELETE', `/${envioId}?veces=${String(veces)}`);

const cantidad = (g: Gimnasio, token = g.token) => pedir(token, 'GET', '/cantidad');
const lista = async (g: Gimnasio) => {
  const respuesta = await listar(g);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<ListaEnvios>();
};
const mensajeDe = (respuesta: { body: string }) =>
  (JSON.parse(respuesta.body) as { error: { mensaje: string } }).error.mensaje;

const socioEnBase = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const envioEnBase = (id: string) => migrador.prisma.envioDatos.findUnique({ where: { id } });
const membresiasDe = (socioId: string) =>
  migrador.prisma.membresia.findMany({ where: { socioId } });
const auditoriaDe = (g: Gimnasio, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id, accion } });

/** Aprueba y exige que resulte; devuelve la ficha de la respuesta. */
async function aprobado(
  g: Gimnasio,
  envioId: string,
  cuerpo: { socioId: string } & Record<string, unknown>,
) {
  const respuesta = await aprobar(g, envioId, { ...cuerpo });
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  return respuesta.json<{ socio: SocioDetalle }>().socio;
}

/** Espera a que haya `cantidad` conexiones detenidas por un bloqueo en la base de pruebas. */
async function esperarBloqueadas(cantidad: number): Promise<void> {
  for (let intento = 0; intento < 400; intento += 1) {
    const [fila] = await migrador.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(DISTINCT l.pid)::int AS "total"
      FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE NOT l.granted AND a.datname = current_database()`;
    if ((fila?.total ?? 0) >= cantidad) return;
    await new Promise((seguir) => setTimeout(seguir, 5));
  }
  throw new Error('Nadie quedó esperando el bloqueo.');
}

describe('la lista por aprobar', () => {
  it('va del más antiguo al más nuevo, con lo que envió cada uno', async () => {
    const g = await gimnasio();
    const nuevo = await envio(g, { enviadoEn: new Date('2026-06-11T16:00:00Z') });
    const antiguo = await envio(g, {
      veces: 2,
      email: null,
      aceptaWhatsapp: true,
      enviadoEn: ANTES,
    });

    const { envios } = await lista(g);
    expect(envios.map((e) => e.id)).toEqual([antiguo.id, nuevo.id]);
    expect(envios[0]).toEqual({
      id: antiguo.id,
      nombre: 'Ana',
      apellido: 'Ejemplo',
      rut: antiguo.rut,
      fechaNacimiento: null,
      telefono: '+56911112222',
      email: null,
      aceptaWhatsapp: true,
      aceptaCorreo: false,
      veces: 2,
      enviadoEn: ANTES.toISOString(),
      bajaDelNumero: null,
      propuesta: null,
      parecidos: [],
    });
  });

  it('cuenta los socios activos y cuántos están incompletos', async () => {
    const g = await gimnasio();
    const completo = await ficha(g);
    await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: completo.id,
        planId: g.plan.id,
        creadoPorId: g.adminId,
        inicio: fecha('2026-05-01'),
        vencimiento: fecha('2026-05-31'),
      },
    });
    const conPlan = async (datos: DatosFicha) => {
      const creado = await ficha(g, datos);
      await migrador.prisma.membresia.create({
        data: {
          gimnasioId: g.id,
          socioId: creado.id,
          planId: g.plan.id,
          creadoPorId: g.adminId,
          inicio: fecha('2026-05-01'),
          vencimiento: fecha('2026-05-31'),
        },
      });
      return creado;
    };
    await conPlan({ apellido: '' });
    await conPlan({ rut: await rutProvisorio(), rutPendiente: true });
    await conPlan({ telefono: null });
    await ficha(g); // sin membresía
    const terminada = await conPlan({});
    await migrador.prisma.membresia.updateMany({
      where: { socioId: terminada.id },
      data: { estado: 'terminada' },
    });
    await ficha(g, { activo: false, apellido: '' });
    await ficha(g, { eliminadoEn: ANTES, apellido: '' });

    expect(await lista(g)).toMatchObject({ activos: 6, incompletas: 5 });
  });

  const propuestaDe = async (g: Gimnasio) => (await lista(g)).envios[0]?.propuesta;

  it.each([true, false])('propone por RUT a la ficha, activa %s', async (activo) => {
    const g = await gimnasio();
    const socio = await ficha(g, { nombre: 'Otra', activo });
    await fichaSinRut(g);
    await envio(g, { rut: socio.rut });
    expect(await propuestaDe(g)).toEqual({ socioId: socio.id, por: 'rut' });
  });

  it('propone por teléfono a la ficha sin RUT', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g, { telefono: '+56911112222', apellido: '' });
    await envio(g);
    expect(await propuestaDe(g)).toEqual({ socioId: socio.id, por: 'telefono' });
  });

  it('propone por nombre a la ficha sin RUT ni teléfono', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g, { nombre: 'ÁNA' });
    await envio(g);
    expect(await propuestaDe(g)).toEqual({ socioId: socio.id, por: 'nombre' });
  });

  it.each([
    ['dos con el mismo nombre', [{}, {}]],
    [
      'padre e hijo con el mismo teléfono',
      [{ telefono: '+56911112222', apellido: '' }, { telefono: '+56911112222' }],
    ],
    ['ninguna', [{ nombre: 'Berta' }]],
    ['mismo nombre con otro teléfono', [{ telefono: '+56933334444' }]],
    ['una eliminada', [{ eliminadoEn: ANTES }]],
  ])('no propone a nadie si hay %s', async (_caso, fichas: DatosFicha[]) => {
    const g = await gimnasio();
    for (const datos of fichas) await fichaSinRut(g, datos);
    await envio(g);
    expect(await propuestaDe(g)).toBeNull();
  });

  it('nunca propone por nombre a una ficha con otro RUT, ni por RUT a una eliminada', async () => {
    const g = await gimnasio();
    await ficha(g, { nombre: 'Ana', apellido: 'Ejemplo', telefono: '+56911112222' });
    const eliminada = await ficha(g, { eliminadoEn: ANTES });
    await envio(g);
    await envio(g, { rut: eliminada.rut, nombre: 'Berta' });
    expect((await lista(g)).envios.map((e) => e.propuesta)).toEqual([null, null]);
  });

  it('no muestra el RUT provisorio', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    await envio(g);
    expect((await listar(g)).body).not.toContain(socio.rut);
  });
});

describe('aprobar', () => {
  it('completa lo vacío, borra el envío y devuelve la ficha', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g, { apellido: '' });
    const enviado = await envio(g, { apellido: 'Ejemplo' });

    const detalle = await aprobado(g, enviado.id, { socioId: socio.id });
    expect(detalle).toMatchObject({
      id: socio.id,
      apellido: 'Ejemplo',
      rut: enviado.rut,
      rutPendiente: false,
      telefono: '+56911112222',
      email: 'ana@ejemplo.cl',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      membresia: null,
    });
    expect(await envioEnBase(enviado.id)).toBeNull();
    expect(await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR)).toMatchObject([
      {
        usuarioId: g.adminId,
        entidad: 'socio',
        entidadId: socio.id,
        datos: {
          envioId: enviado.id,
          campos: ['apellido', 'rut', 'telefono', 'email'],
          permisos: [],
          declaroEdad: true,
        },
      },
    ]);
  });

  describe('la fecha de nacimiento', () => {
    const nacimiento = fecha('2011-05-14');
    const otra = fecha('1990-01-31');
    const camposAprobados = async (g: Gimnasio) =>
      (await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR)).map(
        (a) => (a.datos as { campos: string[] }).campos,
      );

    it('la bitácora anota la declaración solo si se le pidió: era menor el día en que envió', async () => {
      const g = await gimnasio();
      const declaro = async (fechaNacimiento: Date) => {
        const socio = await ficha(g);
        const enviado = await envio(g, { rut: socio.rut, fechaNacimiento });
        await aprobado(g, enviado.id, { socioId: socio.id });
        const eventos = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
        const evento = eventos.find((e) => e.entidadId === socio.id);
        return (evento?.datos as { declaroEdad?: boolean } | undefined)?.declaroEdad;
      };
      expect(await declaro(nacimiento)).toBe(true);
      expect(await declaro(fecha('1987-03-21'))).toBeUndefined();
    });

    it('llega al panel como texto y completa la ficha; la bitácora no la anota', async () => {
      const g = await gimnasio();
      const socio = await ficha(g);
      const enviado = await envio(g, { rut: socio.rut, fechaNacimiento: nacimiento });
      expect((await lista(g)).envios[0]?.fechaNacimiento).toBe('2011-05-14');

      const detalle = await aprobado(g, enviado.id, { socioId: socio.id });

      expect(detalle.fechaNacimiento).toBe('2011-05-14');
      expect((await socioEnBase(socio.id)).fechaNacimiento).toEqual(nacimiento);
      const [campos] = await camposAprobados(g);
      expect(campos).toContain('fechaNacimiento');
      const bitacora = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
      expect(JSON.stringify(bitacora.map((a) => a.datos))).not.toContain('2011');
    });

    it('la distinta queda igual hasta que se elige cambiarla', async () => {
      const g = await gimnasio();
      const socio = await ficha(g, { fechaNacimiento: otra });
      const primero = await envio(g, { rut: socio.rut, fechaNacimiento: nacimiento });
      await aprobado(g, primero.id, { socioId: socio.id });
      expect((await socioEnBase(socio.id)).fechaNacimiento).toEqual(otra);

      const segundo = await envio(g, { rut: socio.rut, fechaNacimiento: nacimiento });
      await aprobado(g, segundo.id, { socioId: socio.id, cambiar: ['fechaNacimiento'] });
      expect((await socioEnBase(socio.id)).fechaNacimiento).toEqual(nacimiento);
    });

    it('la misma no cuenta como un cambio', async () => {
      const g = await gimnasio();
      const socio = await ficha(g, { fechaNacimiento: nacimiento });
      const enviado = await envio(g, { rut: socio.rut, fechaNacimiento: nacimiento });
      await aprobado(g, enviado.id, { socioId: socio.id });
      const [campos] = await camposAprobados(g);
      expect(campos).not.toContain('fechaNacimiento');
    });

    it('un envío anterior, sin fecha, se aprueba y no borra la de la ficha', async () => {
      const g = await gimnasio();
      const socio = await ficha(g, { fechaNacimiento: otra });
      const enviado = await envio(g, { rut: socio.rut });

      const detalle = await aprobado(g, enviado.id, {
        socioId: socio.id,
        cambiar: ['fechaNacimiento'],
      });

      expect(detalle.fechaNacimiento).toBe('1990-01-31');
    });
  });

  it('lo distinto queda igual hasta que se elige', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, {
      nombre: 'Berta',
      apellido: 'Prueba',
      telefono: '+56933334444',
      email: 'vieja@ejemplo.cl',
    });
    const primero = await envio(g, { rut: socio.rut });
    await aprobado(g, primero.id, { socioId: socio.id });
    expect(await socioEnBase(socio.id)).toMatchObject({
      nombre: 'Berta',
      apellido: 'Prueba',
      telefono: '+56933334444',
      email: 'vieja@ejemplo.cl',
    });

    const segundo = await envio(g, { rut: socio.rut });
    await aprobado(g, segundo.id, { socioId: socio.id, cambiar: ['nombre', 'telefono'] });
    expect(await socioEnBase(socio.id)).toMatchObject({
      nombre: 'Ana',
      apellido: 'Prueba',
      telefono: '+56911112222',
      email: 'vieja@ejemplo.cl',
    });
  });

  it('las tildes y mayúsculas de la ficha no se tocan, ni al pedirlo', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, { nombre: 'ÁNA', apellido: 'EJEMPLO' });
    const enviado = await envio(g, { rut: socio.rut });
    await aprobado(g, enviado.id, { socioId: socio.id, cambiar: ['nombre', 'apellido'] });
    expect(await socioEnBase(socio.id)).toMatchObject({ nombre: 'ÁNA', apellido: 'EJEMPLO' });
  });

  it('cambia el RUT si recepción lo elige', async () => {
    const g = await gimnasio();
    const socio = await ficha(g);
    const enviado = await envio(g);
    await aprobado(g, enviado.id, { socioId: socio.id, cambiar: ['rut'] });
    expect((await socioEnBase(socio.id)).rut).toBe(enviado.rut);
  });

  it('a un inactivo lo completa y sigue inactivo', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g, { activo: false });
    const enviado = await envio(g);
    expect((await aprobado(g, enviado.id, { socioId: socio.id })).activo).toBe(false);
  });

  it.each([
    ['activo', true, 'Berta Prueba'],
    ['inactivo', false, 'Berta Prueba (inactivo)'],
  ])('no aprueba si el RUT es de otra ficha (%s)', async (_estado, activo, nombrada) => {
    const g = await gimnasio();
    const otra = await ficha(g, { nombre: 'Berta', apellido: 'Prueba', activo });
    const socio = await fichaSinRut(g);
    const enviado = await envio(g, { rut: otra.rut });

    // Aunque 'rut' no se pida cambiar, y tampoco en una ficha que ya tiene otro.
    for (const destino of [socio, await ficha(g)]) {
      const respuesta = await aprobar(g, enviado.id, { socioId: destino.id });
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(`Ese RUT ya es de ${nombrada}. Revisa esa ficha.`);
    }
    expect((await socioEnBase(socio.id)).email).toBeNull();
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('si el RUT se ocupa justo antes de guardar, dice que ya existe y no guarda nada', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const enviado = await envio(g);

    let pedido: ReturnType<typeof aprobar> | undefined;
    await migrador.prisma.$transaction(async (tx) => {
      // Sin confirmar todavía: la revisión previa no la ve, y la unicidad sí.
      await tx.socio.create({
        data: { gimnasioId: g.id, rut: enviado.rut, nombre: 'Berta', apellido: 'Prueba' },
      });
      pedido = aprobar(g, enviado.id, { socioId: socio.id });
      void pedido.then(() => undefined);
      await esperarBloqueadas(1);
    });

    const respuesta = await pedido;
    expect(respuesta?.statusCode).toBe(409);
    expect(respuesta && mensajeDe(respuesta)).toBe(
      'Ya existe un socio con ese RUT en este gimnasio.',
    );
    expect((await socioEnBase(socio.id)).rutPendiente).toBe(true);
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('si el socio reenvió mientras tanto, no guarda nada', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const enviado = await envio(g, { veces: 2 });
    const respuesta = await aprobar(g, enviado.id, { socioId: socio.id });
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(CAMBIO);
    expect((await socioEnBase(socio.id)).email).toBeNull();
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('responde 404 con una ficha eliminada, inexistente o de otro gimnasio', async () => {
    const g = await gimnasio();
    const ajeno = await gimnasio();
    const eliminada = await ficha(g, { eliminadoEn: ANTES });
    const deOtro = await fichaSinRut(ajeno);
    const enviado = await envio(g);
    for (const socioId of [eliminada.id, deOtro.id, g.id]) {
      const respuesta = await aprobar(g, enviado.id, { socioId });
      expect(respuesta.statusCode).toBe(404);
      expect(mensajeDe(respuesta)).toBe(SIN_SOCIO);
    }
    expect((await socioEnBase(deOtro.id)).rutPendiente).toBe(true);
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('dos a la vez: se aplica una sola', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const enviado = await envio(g);
    const cuerpo = {
      socioId: socio.id,
      membresia: { planId: g.plan.id, vencimiento: '2027-01-15' },
    };

    const respuestas = await Promise.all([
      aprobar(g, enviado.id, cuerpo),
      aprobar(g, enviado.id, cuerpo),
    ]);
    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    const segunda = respuestas.find((r) => r.statusCode === 404);
    expect(segunda && mensajeDe(segunda)).toBe(REVISADO);
    expect(await membresiasDe(socio.id)).toHaveLength(1);
    expect(await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR)).toHaveLength(1);
  });
});

describe('permisos de contacto al aprobar', () => {
  const marcado = { aceptaWhatsapp: true, aceptaCorreo: true };

  it('se anotan con la fecha del envío', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const enviado = await envio(g, marcado);
    await aprobado(g, enviado.id, { socioId: socio.id });
    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ENVIADO,
      aceptaCorreo: true,
      aceptaCorreoEn: ENVIADO,
    });
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    expect(evento?.datos).toMatchObject({ permisos: ['whatsapp', 'correo'] });
  });

  it('no se anotan si la ficha conserva otro número y otro correo', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, { telefono: '+56933334444', email: 'vieja@ejemplo.cl' });
    const enviado = await envio(g, { rut: socio.rut, ...marcado });
    await aprobado(g, enviado.id, { socioId: socio.id });
    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: false,
      aceptaWhatsappEn: null,
      aceptaCorreo: false,
      aceptaCorreoEn: null,
    });
  });

  const conPermisos = (g: Gimnasio) =>
    ficha(g, {
      telefono: '+56911112222',
      email: 'ana@ejemplo.cl',
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ANTES,
      aceptaCorreo: true,
      aceptaCorreoEn: ANTES,
    });

  const datosDeAprobacion = async (g: Gimnasio) => {
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    return evento?.datos;
  };

  it.each([
    ['sin marcar', { aceptaWhatsapp: false, aceptaCorreo: false }, ANTES],
    ['marcando lo mismo', marcado, ENVIADO],
  ])(
    'un permiso ya dado, %s: WhatsApp se renueva solo si se marca y el correo conserva su fecha',
    async (_caso, casillas, whatsappEn) => {
      const g = await gimnasio();
      const socio = await conPermisos(g);
      const enviado = await envio(g, { rut: socio.rut, ...casillas });
      await aprobado(g, enviado.id, { socioId: socio.id });
      expect(await socioEnBase(socio.id)).toMatchObject({
        aceptaWhatsapp: true,
        aceptaWhatsappEn: whatsappEn,
        aceptaCorreo: true,
        aceptaCorreoEn: ANTES,
      });
      const datos = await datosDeAprobacion(g);
      expect(datos).toMatchObject({ permisos: [] });
      if (casillas.aceptaWhatsapp) expect(datos).toMatchObject({ whatsappRenovado: true });
      else expect(datos).not.toHaveProperty('whatsappRenovado');
    },
  );

  it.each([
    ['posterior a la del envío', new Date('2026-07-01T16:00:00Z')],
    ['igual a la del envío', ENVIADO],
  ])('no retrocede ni audita renovación si la fecha de la ficha es %s', async (_caso, en) => {
    const g = await gimnasio();
    const socio = await ficha(g, {
      telefono: '+56911112222',
      aceptaWhatsapp: true,
      aceptaWhatsappEn: en,
    });
    const enviado = await envio(g, { rut: socio.rut, aceptaWhatsapp: true });
    await aprobado(g, enviado.id, { socioId: socio.id });
    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: en,
    });
    expect(await datosDeAprobacion(g)).not.toHaveProperty('whatsappRenovado');
  });

  it.each([
    ['un permiso nuevo', { telefono: '+56911112222' }],
    ['un número distinto', { telefono: '+56933334444' }],
  ])('con %s no se audita como renovación', async (caso, datos) => {
    const g = await gimnasio();
    const antes =
      caso === 'un número distinto' ? { aceptaWhatsapp: true, aceptaWhatsappEn: ANTES } : {};
    const socio = await ficha(g, { ...datos, ...antes });
    const enviado = await envio(g, { rut: socio.rut, aceptaWhatsapp: true });
    await aprobado(g, enviado.id, { socioId: socio.id, cambiar: ['telefono'] });
    expect(await socioEnBase(socio.id)).toMatchObject({ aceptaWhatsappEn: ENVIADO });
    expect(await datosDeAprobacion(g)).not.toHaveProperty('whatsappRenovado');
  });

  it('con permiso antiguo no hay botón en rescate, y al aprobar el envío aparece', async () => {
    const g = await gimnasio();
    await migrador.prisma.gimnasio.update({ where: { id: g.id }, data: { listaRescate: true } });
    const socio = await ficha(g, {
      telefono: '+56911112222',
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ANTES,
    });
    await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: socio.id,
        planId: g.plan.id,
        creadoPorId: g.adminId,
        inicio: fechaADate(sumarDias(hoyEnChile(), -100)),
        vencimiento: fechaADate(sumarDias(hoyEnChile(), 30)),
      },
    });
    // Vino hace 10 días; otro vino hoy, para que la lista sea confiable.
    const otro = await ficha(g);
    for (const [socioId, hace] of [
      [socio.id, 10],
      [otro.id, 0],
    ] as const) {
      await migrador.prisma.asistencia.create({
        data: {
          gimnasioId: g.id,
          socioId,
          registradoEn: new Date(Date.now() - hace * 24 * HORA),
          fecha: fechaADate(sumarDias(hoyEnChile(), -hace)),
          origen: 'recepcion',
          registradoPorId: g.adminId,
          estadoCobranza: 'al_dia',
        },
      });
    }
    const enRescate = async () => {
      const respuesta = await prueba.app.inject({
        method: 'GET',
        url: '/v1/rescate',
        remoteAddress: ipNueva(),
        headers: conToken(g.token),
      });
      return respuesta.json<ListaRescate>().porContactar;
    };
    expect(await enRescate()).toMatchObject([
      { socioId: socio.id, telefono: null, permisoAntiguo: true },
    ]);

    const enviado = await envio(g, {
      rut: socio.rut,
      aceptaWhatsapp: true,
      enviadoEn: new Date(PERMISO_RESCATE_DESDE),
    });
    await aprobado(g, enviado.id, { socioId: socio.id });
    expect(await enRescate()).toMatchObject([
      { socioId: socio.id, telefono: '+56911112222', permisoAntiguo: false },
    ]);
  });

  it('con un número nuevo marcado, la fecha es la del envío', async () => {
    const g = await gimnasio();
    const socio = await conPermisos(g);
    const enviado = await envio(g, { rut: socio.rut, telefono: '+56955556666', ...marcado });
    await aprobado(g, enviado.id, { socioId: socio.id, cambiar: ['telefono'] });
    expect(await socioEnBase(socio.id)).toMatchObject({
      telefono: '+56955556666',
      aceptaWhatsappEn: ENVIADO,
      aceptaCorreoEn: ANTES,
    });
  });

  const HORA = 3_600_000;
  const conBaja = async (g: Gimnasio, baja: Date) => {
    const socio = await ficha(g, { telefono: '+56911112222' });
    return migrador.prisma.socio.update({
      where: { id: socio.id },
      data: { whatsappBajaEn: baja },
    });
  };

  it.each([
    ['anterior a la BAJA', HORA],
    ['del mismo instante que la BAJA', 0],
  ])('un envío %s no vuelve a activar WhatsApp', async (_caso, despues) => {
    const g = await gimnasio();
    const baja = new Date(ENVIADO.getTime() + despues);
    const socio = await conBaja(g, baja);
    const enviado = await envio(g, { rut: socio.rut, aceptaWhatsapp: true });
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: false,
      aceptaWhatsappEn: null,
      whatsappBajaEn: baja,
    });
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    expect(evento?.datos).toMatchObject({ permisos: [] });
    expect(evento?.datos).not.toHaveProperty('avisosRepuestos');
  });

  it('un envío posterior a la BAJA sí lo activa y la borra', async () => {
    const g = await gimnasio();
    const socio = await conBaja(g, new Date(ENVIADO.getTime() - HORA));
    const enviado = await envio(g, { rut: socio.rut, aceptaWhatsapp: true });
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: ENVIADO,
      whatsappBajaEn: null,
    });
  });

  /** Otra ficha del gimnasio con el celular del envío responde BAJA en ese instante. */
  const bajaEnOtraFicha = async (g: Gimnasio, cuando: Date) => {
    await ficha(g, { telefono: '+56911112222' });
    await darDeBaja(prueba.prisma, g.id, {
      telefono: '+56911112222',
      momento: cuando.getTime() / 1000,
      ahora: new Date(),
    });
  };

  it.each([
    ['sin baja propia', null],
    ['con una baja propia más antigua', ANTES],
  ])(
    'al completar el teléfono de una ficha %s, la BAJA posterior de ese número no deja anotarlo',
    async (_caso, propia) => {
      const g = await gimnasio();
      const socio = await fichaSinRut(g);
      await migrador.prisma.socio.update({
        where: { id: socio.id },
        data: { whatsappBajaEn: propia },
      });
      const enviado = await envio(g, { aceptaWhatsapp: true });
      const baja = new Date(ENVIADO.getTime() + HORA);
      await bajaEnOtraFicha(g, baja);
      await aprobado(g, enviado.id, { socioId: socio.id });

      expect(await socioEnBase(socio.id)).toMatchObject({
        telefono: '+56911112222',
        aceptaWhatsapp: false,
        aceptaWhatsappEn: null,
        whatsappBajaEn: baja,
      });
      const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
      expect(evento?.datos).toMatchObject({ permisos: [] });
    },
  );

  it('si la ficha conserva otro número, la BAJA del número del envío no se le anota', async () => {
    const g = await gimnasio();
    const socio = await ficha(g, { telefono: '+56933334444' });
    const enviado = await envio(g, { rut: socio.rut, aceptaWhatsapp: true });
    await bajaEnOtraFicha(g, new Date(ENVIADO.getTime() + HORA));
    await aprobado(g, enviado.id, { socioId: socio.id });
    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaWhatsapp: false,
      whatsappBajaEn: null,
    });
  });

  const conBajaDeCorreo = async (g: Gimnasio, baja: Date) => {
    const socio = await ficha(g, { email: 'ana@ejemplo.cl' });
    return migrador.prisma.socio.update({
      where: { id: socio.id },
      data: { correoBajaEn: baja },
    });
  };

  it.each([
    ['anterior a la baja de correo', HORA],
    ['del mismo instante que la baja de correo', 0],
  ])('un envío %s no vuelve a activar el correo', async (_caso, despues) => {
    const g = await gimnasio();
    const baja = new Date(ENVIADO.getTime() + despues);
    const socio = await conBajaDeCorreo(g, baja);
    const enviado = await envio(g, { rut: socio.rut, aceptaCorreo: true });
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaCorreo: false,
      aceptaCorreoEn: null,
      correoBajaEn: baja,
    });
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    expect(evento?.datos).toMatchObject({ permisos: [] });
  });

  it('un envío posterior a la baja de correo sí lo activa y la borra', async () => {
    const g = await gimnasio();
    const socio = await conBajaDeCorreo(g, new Date(ENVIADO.getTime() - HORA));
    const enviado = await envio(g, { rut: socio.rut, aceptaCorreo: true });
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(await socioEnBase(socio.id)).toMatchObject({
      aceptaCorreo: true,
      aceptaCorreoEn: ENVIADO,
      correoBajaEn: null,
    });
  });

  it('un canal nuevo repone el aviso que se omitió', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const membresia = await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: socio.id,
        planId: g.plan.id,
        creadoPorId: g.adminId,
        inicio: fecha('2026-05-01'),
        vencimiento: fecha('2026-05-31'),
      },
    });
    const omitido = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.id,
        membresiaId: membresia.id,
        tipo: 'vencido',
        cicloVencimiento: fecha('2026-05-31'),
        fechaObjetivo: fecha('2026-06-01'),
        numero: 1,
        claveIdempotencia: `prueba-${membresia.id}`,
        estado: 'omitido',
        motivoOmision: 'sin canal autorizado',
      },
    });
    const enviado = await envio(g, marcado);
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(
      await migrador.prisma.recordatorio.findUniqueOrThrow({ where: { id: omitido.id } }),
    ).toMatchObject({ estado: 'pendiente' });
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    expect(evento?.datos).toMatchObject({ avisosRepuestos: 1 });
  });

  it('aceptar solo WhatsApp no repone el aviso que se omitió', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    const membresia = await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: socio.id,
        planId: g.plan.id,
        creadoPorId: g.adminId,
        inicio: fecha('2026-05-01'),
        vencimiento: fecha('2026-05-31'),
      },
    });
    const omitido = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.id,
        membresiaId: membresia.id,
        tipo: 'vencido',
        cicloVencimiento: fecha('2026-05-31'),
        fechaObjetivo: fecha('2026-06-01'),
        numero: 1,
        claveIdempotencia: `prueba-${membresia.id}`,
        estado: 'omitido',
        motivoOmision: 'sin canal autorizado',
      },
    });
    const enviado = await envio(g, { aceptaWhatsapp: true, aceptaCorreo: false });
    await aprobado(g, enviado.id, { socioId: socio.id });

    expect(
      await migrador.prisma.recordatorio.findUniqueOrThrow({ where: { id: omitido.id } }),
    ).toMatchObject({ estado: 'omitido' });
    const [evento] = await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR);
    expect(evento?.datos).toMatchObject({ permisos: ['whatsapp'] });
    expect(evento?.datos).not.toHaveProperty('avisosRepuestos');
  });
});

describe('plan al aprobar', () => {
  const VENCE = '2027-01-15';

  it('da el plan sin crear pagos ni avisos, y lo audita', async () => {
    const g = await gimnasio();
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { duracionMeses: 1 } });
    const socio = await fichaSinRut(g);
    const enviado = await envio(g);
    const detalle = await aprobado(g, enviado.id, {
      socioId: socio.id,
      membresia: { planId: g.plan.id, vencimiento: VENCE },
    });

    expect(detalle.membresia).toMatchObject({
      inicio: '2026-12-15',
      vencimiento: VENCE,
      diaPago: 15,
      tienePagos: false,
    });
    const [membresia] = await membresiasDe(socio.id);
    expect(membresia && dateAFecha(membresia.vencimiento)).toBe(VENCE);
    expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.id } })).toBe(0);
    expect(await migrador.prisma.recordatorio.count({ where: { gimnasioId: g.id } })).toBe(0);
    expect(await auditoriaDe(g, ACCIONES_AUDITORIA.MEMBRESIA_CREAR)).toMatchObject([
      {
        entidad: 'membresia',
        entidadId: membresia?.id,
        datos: { socioId: socio.id, planId: g.plan.id, inicio: '2026-12-15', vencimiento: VENCE },
      },
    ]);
  });

  it('a quien ya tiene plan no le da otro, y no guarda nada', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g);
    await migrador.prisma.membresia.create({
      data: {
        gimnasioId: g.id,
        socioId: socio.id,
        planId: g.plan.id,
        creadoPorId: g.adminId,
        inicio: fecha('2026-05-01'),
        vencimiento: fecha('2026-05-31'),
      },
    });
    const enviado = await envio(g);
    const respuesta = await aprobar(g, enviado.id, {
      socioId: socio.id,
      membresia: { planId: g.plan.id, vencimiento: VENCE },
    });
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(CON_PLAN);
    expect((await socioEnBase(socio.id)).rutPendiente).toBe(true);
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it.each(['inactivo', 'inexistente', 'de otro gimnasio'])(
    'rechaza un plan %s y no guarda nada',
    async (caso) => {
      const g = await gimnasio();
      const socio = await fichaSinRut(g);
      const enviado = await envio(g);
      let planId = g.id;
      if (caso === 'de otro gimnasio') planId = (await gimnasio()).plan.id;
      if (caso === 'inactivo') {
        planId = g.plan.id;
        await migrador.prisma.plan.update({ where: { id: planId }, data: { activo: false } });
      }
      const respuesta = await aprobar(g, enviado.id, {
        socioId: socio.id,
        membresia: { planId, vencimiento: VENCE },
      });
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json()).toMatchObject({
        error: { detalles: [{ campo: 'membresia.planId', mensaje: 'Elige un plan activo.' }] },
      });
      expect((await socioEnBase(socio.id)).rutPendiente).toBe(true);
      expect(await envioEnBase(enviado.id)).not.toBeNull();
      expect(await membresiasDe(socio.id)).toHaveLength(0);
    },
  );
});

describe('descartar', () => {
  it('borra el envío, lo audita sin datos y la segunda vez ya no está', async () => {
    const g = await gimnasio();
    const enviado = await envio(g);
    expect((await descartar(g, enviado.id)).statusCode).toBe(204);
    expect(await envioEnBase(enviado.id)).toBeNull();
    const otra = await descartar(g, enviado.id);
    expect(otra.statusCode).toBe(404);
    expect(mensajeDe(otra)).toBe(REVISADO);
    expect(await auditoriaDe(g, ACCIONES_AUDITORIA.DATOS_SOCIO_DESCARTAR)).toMatchObject([
      { usuarioId: g.adminId, entidad: 'envio_datos', entidadId: enviado.id, datos: {} },
    ]);
  });

  it('no bota un envío que cambió', async () => {
    const g = await gimnasio();
    const enviado = await envio(g, { veces: 3 });
    const respuesta = await descartar(g, enviado.id, 2);
    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(CAMBIO);
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('pide las veces y un identificador válido', async () => {
    const g = await gimnasio();
    const enviado = await envio(g);
    expect((await pedir(g.token, 'DELETE', `/${enviado.id}`)).statusCode).toBe(400);
    expect((await pedir(g.token, 'DELETE', '/no-es-uuid?veces=1')).statusCode).toBe(400);
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });
});

describe('acceso', () => {
  it('administrador, staff y entrenador revisan', async () => {
    const g = await gimnasio();
    for (const token of [g.token, await tokenDe(g, 'staff'), await tokenDe(g, 'entrenador')]) {
      const socio = await fichaSinRut(g);
      const [uno, dos] = [await envio(g), await envio(g)];
      expect((await listar(g, token)).statusCode).toBe(200);
      expect((await cantidad(g, token)).json()).toEqual({ porAprobar: 2 });
      expect((await aprobar(g, uno.id, { socioId: socio.id }, token)).statusCode).toBe(200);
      expect((await descartar(g, dos.id, 1, token)).statusCode).toBe(204);
    }
  });

  it('apagada responde 403 en las cuatro rutas', async () => {
    const g = await gimnasio(false);
    const socio = await fichaSinRut(g);
    const enviado = await envio(g);
    for (const respuesta of [
      await listar(g),
      await cantidad(g),
      await aprobar(g, enviado.id, { socioId: socio.id }),
      await descartar(g, enviado.id),
    ]) {
      expect(respuesta.statusCode).toBe(403);
      expect(mensajeDe(respuesta)).toBe(APAGADA);
    }
    expect(await envioEnBase(enviado.id)).not.toBeNull();
  });

  it('un gimnasio no ve, aprueba ni descarta lo de otro', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const socio = await fichaSinRut(g);
    const propio = await fichaSinRut(otro);
    const enviado = await envio(g);

    const vista = await lista(otro);
    expect(vista.envios).toEqual([]);
    expect(vista).toMatchObject({ activos: 1, incompletas: 1 });
    for (const respuesta of [
      await aprobar(otro, enviado.id, { socioId: propio.id }),
      await aprobar(otro, enviado.id, { socioId: socio.id }),
      await descartar(otro, enviado.id),
    ]) {
      expect(respuesta.statusCode).toBe(404);
      expect(mensajeDe(respuesta)).toBe(REVISADO);
    }
    expect(await envioEnBase(enviado.id)).not.toBeNull();
    expect((await socioEnBase(socio.id)).rutPendiente).toBe(true);
  });

  it('la cantidad cuenta solo lo del propio gimnasio y no lleva datos', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    await Promise.all([envio(g), envio(g), envio(otro)]);

    expect((await cantidad(g)).json()).toEqual({ porAprobar: 2 });
    expect((await cantidad(otro)).json()).toEqual({ porAprobar: 1 });
  });

  it('ni la auditoría ni los registros llevan los datos', async () => {
    const g = await gimnasio();
    const socio = await fichaSinRut(g, { nombre: 'Zutana', apellido: 'Reservada' });
    const datos = {
      nombre: 'Zutana',
      apellido: 'Reservada',
      telefono: '+56977778888',
      email: 'zutana.reservada@ejemplo.cl',
    };
    const uno = await envio(g, { ...datos, aceptaWhatsapp: true });
    const dos = await envio(g, datos);
    const desde = prueba.lineasLog.length;
    await listar(g);
    await aprobado(g, uno.id, {
      socioId: socio.id,
      membresia: { planId: g.plan.id, vencimiento: '2027-01-15' },
    });
    await aprobar(g, dos.id, { socioId: g.id });
    await descartar(g, dos.id);

    const escrito = JSON.stringify([
      prueba.lineasLog.slice(desde),
      await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id } }),
    ]);
    for (const dato of [uno.rut, dos.rut, datos.nombre, datos.apellido, '77778888', datos.email]) {
      expect(escrito).not.toContain(dato);
    }
  });
});

describe('cruces con otras acciones', () => {
  it('aprobar y reenviar a la vez nunca falla', async () => {
    const g = await gimnasio();
    const codigo = randomBytes(16).toString('base64url');
    await migrador.prisma.codigoDatos.create({
      data: { gimnasioId: g.id, codigo, creadoPorId: g.adminId },
    });
    const [origen] = prueba.config.CORS_ORIGINS;

    for (let vuelta = 0; vuelta < 3; vuelta += 1) {
      const socio = await fichaSinRut(g);
      const enviado = await envio(g);
      const [revision, reenvio] = await Promise.all([
        aprobar(g, enviado.id, { socioId: socio.id }),
        prueba.app.inject({
          method: 'POST',
          url: `/v1/mis-datos/${codigo}`,
          remoteAddress: ipNueva(),
          headers: { origin: origen },
          payload: {
            rut: enviado.rut,
            nombre: 'Ana',
            apellido: 'Ejemplo',
            fechaNacimiento: '2001-02-03',
            telefono: '+56911112222',
            email: 'ana@ejemplo.cl',
            aceptaWhatsapp: false,
            aceptaCorreo: true,
            confirmaEdad: true,
          },
        }),
      ]);
      expect(reenvio.statusCode).toBe(200);
      expect([200, 409]).toContain(revision.statusCode);
    }
  });

  it('aprobar y eliminar los datos a la vez no se traban', async () => {
    const g = await gimnasio();
    const socio = await ficha(g);
    const enviado = await envio(g, { rut: socio.rut });
    const aprobacion = () => aprobar(g, enviado.id, { socioId: socio.id });
    const eliminacion = () =>
      prueba.app.inject({
        method: 'POST',
        url: `/v1/socios/${socio.id}/eliminar-datos`,
        remoteAddress: ipNueva(),
        headers: conToken(g.token),
        payload: { rut: socio.rut },
      });

    let pedidos: Promise<{ statusCode: number }>[] = [];
    // Con el envío tomado desde fuera se fuerza el cruce: primero llega la aprobación y después
    // la eliminación, y las dos quedan esperando.
    await migrador.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM envios_datos WHERE id = ${enviado.id}::uuid FOR UPDATE`;
      const primero = aprobacion().then((r) => r);
      await esperarBloqueadas(1);
      const segundo = eliminacion().then((r) => r);
      await esperarBloqueadas(2);
      pedidos = [primero, segundo];
    });

    const [revision, eliminado] = await Promise.all(pedidos);
    expect([revision?.statusCode, eliminado?.statusCode]).toEqual([200, 200]);
    expect(await envioEnBase(enviado.id)).toBeNull();
    // Sin pagos ni ingresos, la ficha se borra del todo.
    expect(await migrador.prisma.socio.findUnique({ where: { id: socio.id } })).toBeNull();
  });
});
