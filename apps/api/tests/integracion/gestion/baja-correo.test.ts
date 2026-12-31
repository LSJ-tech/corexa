import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ACCIONES_AUDITORIA, type SocioDetalle } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio } from '../../apoyo/fabricas.js';

/**
 * Dejar de recibir correos (diseño 2026-12-28, §2): las rutas públicas del enlace, lo que hace la
 * ficha con la baja y la baja inicial de quienes ya habían retirado su permiso.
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

const CORREO = 'ana@example.com';
/** 23:30 del 4 de mayo en Chile (UTC-4), aunque en UTC ya sea el 5. */
const BAJA = new Date('2026-05-05T03:30:00Z');
/** Con la forma correcta y sin dueño. */
const SIN_DUENO = 'AAAAAAAAAAAAAAAAAAAAAA';

async function escenario(datos: { baja?: Date; acepta?: boolean } = {}) {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const creado = await crearSocio(migrador.prisma, gimnasio.id);
  const acepta = datos.acepta ?? datos.baja === undefined;
  const socio = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      email: CORREO,
      aceptaCorreo: acepta,
      aceptaCorreoEn: acepta ? new Date() : null,
      correoBajaEn: datos.baja ?? null,
    },
  });
  return { gimnasio, usuario, socio };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const enBase = ({ socio }: Escenario) =>
  migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } });
const bajas = ({ socio }: Escenario) =>
  migrador.prisma.auditoria.findMany({
    where: { entidadId: socio.id, accion: ACCIONES_AUDITORIA.SOCIO_BAJA_CORREO },
  });

const ver = (codigo: string, cabeceras: Record<string, string> = { origin: origen }) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/avisos-correo/${codigo}`,
    headers: cabeceras,
    remoteAddress: ipNueva(),
  });

/** Como lo llama el botón de Gmail: sin Origin ni sesión, con cuerpo de formulario. */
const darBaja = (
  codigo: string,
  contentType = 'application/x-www-form-urlencoded',
  cuerpo = 'List-Unsubscribe=One-Click',
) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/avisos-correo/${codigo}/baja`,
    headers: { 'content-type': contentType },
    payload: cuerpo,
    remoteAddress: ipNueva(),
  });

describe('las rutas del enlace', () => {
  it('abrir el enlace no da de baja a nadie', async () => {
    const e = await escenario();

    const respuesta = await ver(e.socio.codigoAvisos);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers['cache-control']).toBe('no-store');
    expect(respuesta.json()).toEqual({ gimnasio: e.gimnasio.nombre });
    expect(await enBase(e)).toMatchObject({ aceptaCorreo: true, correoBajaEn: null });
    expect(await bajas(e)).toEqual([]);
  });

  it('ver la página exige el origen del panel', async () => {
    const e = await escenario();

    expect((await ver(e.socio.codigoAvisos, {})).statusCode).toBe(403);
  });

  it('el botón da de baja y lo audita sin datos personales', async () => {
    const e = await escenario();

    const respuesta = await darBaja(e.socio.codigoAvisos);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers['cache-control']).toBe('no-store');
    expect(respuesta.json()).toEqual({ listo: true });
    const socio = await enBase(e);
    expect(socio).toMatchObject({ aceptaCorreo: false, aceptaCorreoEn: null });
    expect(socio.correoBajaEn).not.toBeNull();
    const eventos = await bajas(e);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      gimnasioId: e.gimnasio.id,
      usuarioId: null,
      entidad: 'socio',
      datos: {},
    });
  });

  it('repetirla no cambia la fecha ni audita dos veces', async () => {
    const e = await escenario();
    await darBaja(e.socio.codigoAvisos);
    const { correoBajaEn } = await enBase(e);

    const respuesta = await darBaja(e.socio.codigoAvisos);

    expect(respuesta.statusCode).toBe(200);
    expect((await enBase(e)).correoBajaEn).toEqual(correoBajaEn);
    expect(await bajas(e)).toHaveLength(1);
  });

  it.each([
    ['application/x-www-form-urlencoded', 'List-Unsubscribe=One-Click'],
    [
      'multipart/form-data; boundary=limite',
      '--limite\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--limite--\r\n',
    ],
  ])('acepta el clic de Gmail como %s', async (contentType, cuerpo) => {
    const e = await escenario();

    const respuesta = await darBaja(e.socio.codigoAvisos, contentType, cuerpo);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers.location).toBeUndefined();
    expect((await enBase(e)).correoBajaEn).not.toBeNull();
  });

  it('abrir la dirección del clic lleva a la página y no da de baja', async () => {
    const e = await escenario();

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/avisos-correo/${e.socio.codigoAvisos}/baja`,
      remoteAddress: ipNueva(),
    });

    expect(respuesta.statusCode).toBe(302);
    expect(respuesta.headers.location).toBe(
      `${prueba.config.APP_URL}/avisos-correo/${e.socio.codigoAvisos}`,
    );
    expect((await enBase(e)).correoBajaEn).toBeNull();
  });

  it.each([
    ['inexistente', SIN_DUENO],
    ['con forma inválida', 'no-es-un-codigo'],
    ['con un byte nulo', '%00'],
  ])('un código %s responde igual', async (_caso, codigo) => {
    const baja = await darBaja(codigo);
    const vista = await ver(codigo);

    expect([baja.statusCode, baja.json()]).toEqual([200, { listo: true }]);
    expect([vista.statusCode, vista.json()]).toEqual([200, { gimnasio: null }]);
  });

  it('vale con el gimnasio inactivo', async () => {
    const e = await escenario();
    await migrador.prisma.gimnasio.update({
      where: { id: e.gimnasio.id },
      data: { activo: false },
    });

    expect((await ver(e.socio.codigoAvisos)).json()).toEqual({ gimnasio: e.gimnasio.nombre });
    await darBaja(e.socio.codigoAvisos);

    expect((await enBase(e)).correoBajaEn).not.toBeNull();
  });

  it('un socio eliminado no se encuentra', async () => {
    const e = await escenario();
    await migrador.prisma.socio.update({
      where: { id: e.socio.id },
      data: { eliminadoEn: new Date() },
    });

    expect((await ver(e.socio.codigoAvisos)).json()).toEqual({ gimnasio: null });
    await darBaja(e.socio.codigoAvisos);

    expect((await enBase(e)).correoBajaEn).toBeNull();
    expect(await bajas(e)).toEqual([]);
  });

  it('no toca al socio de otro gimnasio con el mismo correo', async () => {
    const e = await escenario();
    const otro = await escenario();

    await darBaja(e.socio.codigoAvisos);

    expect(await enBase(otro)).toMatchObject({ aceptaCorreo: true, correoBajaEn: null });
  });

  it('el código no queda en los registros ni en la ficha', async () => {
    const e = await escenario();
    await ver(e.socio.codigoAvisos);
    await darBaja(e.socio.codigoAvisos);

    expect(prueba.lineasLog.join('')).not.toContain(e.socio.codigoAvisos);
    const token = accessTokenDe(await login(prueba.app, e.usuario.email));
    const ficha = await prueba.app.inject({
      method: 'GET',
      url: `/v1/socios/${e.socio.id}`,
      headers: conToken(token),
      remoteAddress: ipNueva(),
    });
    expect(ficha.body).not.toContain(e.socio.codigoAvisos);
  });
});

async function editar(e: Escenario, extra: object) {
  const token = accessTokenDe(await login(prueba.app, e.usuario.email));
  return prueba.app.inject({
    method: 'PUT',
    url: `/v1/socios/${e.socio.id}`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
    payload: {
      rut: e.socio.rut,
      nombre: e.socio.nombre,
      apellido: e.socio.apellido,
      telefono: e.socio.telefono,
      email: CORREO,
      aceptaWhatsapp: false,
      aceptaCorreo: true,
      activo: true,
      ...extra,
    },
  });
}
const ediciones = ({ socio }: Escenario) =>
  migrador.prisma.auditoria.findMany({
    where: { entidadId: socio.id, accion: ACCIONES_AUDITORIA.SOCIO_EDITAR },
  });

describe('PUT /v1/socios/:id y la baja de correo', () => {
  it('reactivar sin confirmar responde 409 con la fecha de Chile y no guarda nada', async () => {
    const e = await escenario({ baja: BAJA });

    const respuesta = await editar(e, {});

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json()).toMatchObject({
      error: {
        codigo: 'SOCIO_PIDIO_BAJA_CORREO',
        mensaje:
          'El socio pidió no recibir correos el 04-05-2026. Vuelve a marcar el correo solo si te lo pidió.',
      },
    });
    expect(await enBase(e)).toMatchObject({ aceptaCorreo: false, correoBajaEn: BAJA });
    expect(await ediciones(e)).toEqual([]);
  });

  it('confirmando guarda, limpia la baja y queda en la auditoría', async () => {
    const e = await escenario({ baja: BAJA });

    const respuesta = await editar(e, { confirmarPermisoCorreo: true });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.correoBajaEn).toBeNull();
    expect(await enBase(e)).toMatchObject({ aceptaCorreo: true, correoBajaEn: null });
    const [evento] = await ediciones(e);
    expect(evento?.datos).toMatchObject({ permisoCorreoConfirmado: true });
  });

  it('sin marcar el correo guarda lo demás y conserva la baja', async () => {
    const e = await escenario({ baja: BAJA });

    const respuesta = await editar(e, { aceptaCorreo: false });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.correoBajaEn).toBe(BAJA.toISOString());
  });

  it('sin baja no pide nada ni anota la confirmación', async () => {
    const e = await escenario({ acepta: false });

    const respuesta = await editar(e, { confirmarPermisoCorreo: true });

    expect(respuesta.statusCode).toBe(200);
    const [evento] = await ediciones(e);
    expect(evento?.datos).not.toHaveProperty('permisoCorreoConfirmado');
  });

  it('desmarcar el permiso dejando el correo anota la baja', async () => {
    const e = await escenario();

    const respuesta = await editar(e, { aceptaCorreo: false });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.correoBajaEn).not.toBeNull();
    expect((await enBase(e)).correoBajaEn).not.toBeNull();
  });

  it('desmarcarlo y borrar el correo en la misma edición no deja baja', async () => {
    const e = await escenario();

    const respuesta = await editar(e, { aceptaCorreo: false, email: null });

    expect(respuesta.statusCode).toBe(200);
    expect((await enBase(e)).correoBajaEn).toBeNull();
  });

  it('quien nunca lo dio no queda con baja al guardar su ficha', async () => {
    const e = await escenario({ acepta: false });

    await editar(e, { aceptaCorreo: false });

    expect((await enBase(e)).correoBajaEn).toBeNull();
  });
});

/** La misma consulta de la migración, leída del archivo. */
function bajaInicial(): string {
  const sql = readFileSync(
    new URL(
      '../../../prisma/migrations/20270101000000_baja_de_correo/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  const consulta = /-- baja inicial\r?\n([^;]+);/.exec(sql)?.[1];
  if (consulta === undefined) throw new Error('No está la baja inicial en la migración.');
  return consulta;
}

describe('la baja inicial de la migración', () => {
  it('anota solo a quien retiró su permiso y todavía tiene correo', async () => {
    const retirado = await escenario();
    const nuncaLoDio = await escenario({ acepta: false });
    const loVolvioADar = await escenario();
    const sinCorreo = await escenario();
    // Ediciones de verdad, por la API: así queda la auditoría que mira la consulta.
    await editar(retirado, { aceptaCorreo: false });
    await editar(nuncaLoDio, { aceptaCorreo: false });
    await editar(loVolvioADar, { aceptaCorreo: false });
    await editar(loVolvioADar, { confirmarPermisoCorreo: true });
    await editar(sinCorreo, { aceptaCorreo: false });
    const ids = [retirado, nuncaLoDio, loVolvioADar, sinCorreo].map((e) => e.socio.id);
    // Como antes de publicar: nadie tenía la fecha.
    await migrador.prisma.socio.updateMany({
      where: { id: { in: ids } },
      data: { correoBajaEn: null },
    });
    await migrador.prisma.socio.update({
      where: { id: sinCorreo.socio.id },
      data: { email: null },
    });

    await migrador.prisma.$executeRawUnsafe(bajaInicial());

    const [edicion] = await ediciones(retirado);
    expect((await enBase(retirado)).correoBajaEn).toEqual(edicion?.creadoEn);
    expect((await enBase(nuncaLoDio)).correoBajaEn).toBeNull();
    expect((await enBase(loVolvioADar)).correoBajaEn).toBeNull();
    expect((await enBase(sinCorreo)).correoBajaEn).toBeNull();
  });

  it('no anota la baja si en el último retiro se borró el correo', async () => {
    const borrado = await escenario();
    const borradoDespues = await escenario();
    const otro = { aceptaCorreo: false, email: 'otra@example.com' };
    // Se borra el correo y después se anota otro, sin permiso.
    await editar(borrado, { aceptaCorreo: false, email: null });
    await editar(borrado, otro);
    // Retira, lo vuelve a dar, se borra el correo y se anota otro.
    await editar(borradoDespues, { aceptaCorreo: false });
    await editar(borradoDespues, { confirmarPermisoCorreo: true });
    await editar(borradoDespues, { aceptaCorreo: false, email: null });
    await editar(borradoDespues, otro);
    const ids = [borrado, borradoDespues].map((e) => e.socio.id);
    await migrador.prisma.socio.updateMany({
      where: { id: { in: ids } },
      data: { correoBajaEn: null },
    });

    await migrador.prisma.$executeRawUnsafe(bajaInicial());

    expect((await enBase(borrado)).correoBajaEn).toBeNull();
    expect((await enBase(borradoDespues)).correoBajaEn).toBeNull();
  });
});

describe('la base', () => {
  it('no deja tener el permiso y la baja a la vez', async () => {
    const e = await escenario();

    await expect(
      migrador.prisma.socio.update({ where: { id: e.socio.id }, data: { correoBajaEn: BAJA } }),
    ).rejects.toThrow('socios_correo_baja_check');
  });

  it('el código tiene la forma fijada', async () => {
    const e = await escenario();

    await expect(
      migrador.prisma.socio.update({
        where: { id: e.socio.id },
        data: { codigoAvisos: randomBytes(3).toString('hex') },
      }),
    ).rejects.toThrow('socios_codigo_avisos_check');
  });
});
