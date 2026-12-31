import {
  calcularDigitoVerificador,
  ACCIONES_AUDITORIA,
  fechaADate,
  formatearRut,
  hoyEnChile,
  type SocioDetalle,
  type SocioResumen,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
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

/** La API de socios con RUT pendiente (diseño 2026-12-06). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

let correlativo = 0;

/**
 * Gimnasio con admin, un socio con RUT ("Con Rut") y otro pendiente ("María José Núñez"), los dos
 * con membresía, un pago y un ingreso hoy.
 */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const conRut = await crearSocio(migrador.prisma, gimnasio.id);
  correlativo += 1;
  const cuerpo = `8${String(9_000_000 + correlativo)}`;
  // Dígito incorrecto a propósito, como los que entrega la base.
  const provisorio = `${cuerpo}-${calcularDigitoVerificador(cuerpo) === '0' ? '1' : '0'}`;
  const pendiente = await migrador.prisma.socio.create({
    data: {
      gimnasioId: gimnasio.id,
      rut: provisorio,
      rutPendiente: true,
      nombre: 'María José',
      apellido: 'Núñez',
      telefono: '+56987654321',
    },
  });
  for (const socio of [conRut, pendiente]) {
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: admin.id,
    });
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: gimnasio.id,
        membresiaId: membresia.id,
        monto: 25_000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: admin.id,
        vencimientoAnterior: membresia.vencimiento,
        vencimientoNuevo: new Date(membresia.vencimiento.getTime() + 30 * 86_400_000),
      },
    });
    await migrador.prisma.asistencia.create({
      data: {
        gimnasioId: gimnasio.id,
        socioId: socio.id,
        membresiaId: membresia.id,
        registradoEn: new Date(),
        fecha: fechaADate(hoyEnChile()),
        origen: 'recepcion',
        registradoPorId: admin.id,
        estadoCobranza: 'al_dia',
      },
    });
  }
  return {
    gimnasio,
    admin,
    conRut,
    pendiente,
    provisorio,
    token: accessTokenDe(await login(prueba.app, admin.email)),
  };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;
type Metodo = 'GET' | 'PUT' | 'POST';

const pedir = (method: Metodo, url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method,
    url,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });

const lista = async (e: Escenario, consulta = '') =>
  (await pedir('GET', `/v1/socios${consulta}`, e.token)).json<{
    socios: SocioResumen[];
    total: number;
  }>();

const completar = (e: Escenario, rut: string, socioId = e.pendiente.id, token = e.token) =>
  pedir('PUT', `/v1/socios/${socioId}/rut`, token, { rut });

const guardado = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });

const auditoriaDe = (e: Escenario) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: e.gimnasio.id } });

const edicion = (cambios: object = {}) => ({
  nombre: 'María José',
  apellido: 'Núñez',
  telefono: '+56911110000',
  aceptaWhatsapp: false,
  aceptaCorreo: false,
  activo: true,
  ...cambios,
});

const mensajeDe = (cuerpo: string) =>
  (JSON.parse(cuerpo) as { error: { mensaje: string; detalles?: { campo: string }[] } }).error;

describe('lista y ficha', () => {
  it('el pendiente sale con rut nulo y la marca; el provisorio no aparece', async () => {
    const e = await escenario();

    const respuesta = await pedir('GET', '/v1/socios', e.token);
    const ficha = await pedir('GET', `/v1/socios/${e.pendiente.id}`, e.token);

    const porId = new Map(
      respuesta.json<{ socios: SocioResumen[] }>().socios.map((s) => [s.id, s]),
    );
    expect(porId.get(e.pendiente.id)).toMatchObject({ rut: null, rutPendiente: true });
    expect(porId.get(e.conRut.id)).toMatchObject({ rut: e.conRut.rut, rutPendiente: false });
    expect(ficha.json<{ socio: SocioDetalle }>().socio).toMatchObject({
      rut: null,
      rutPendiente: true,
    });
    expect(respuesta.body + ficha.body).not.toContain(e.provisorio);
  });

  it('el filtro Sin RUT lista solo los pendientes', async () => {
    const e = await escenario();

    const { socios, total } = await lista(e, '?rutPendiente=si');

    expect(socios.map((s) => s.id)).toEqual([e.pendiente.id]);
    expect(total).toBe(1);
  });

  it('buscar el provisorio no encuentra nada; por nombre sí', async () => {
    const e = await escenario();
    const sinGuion = e.provisorio.replace('-', '');

    for (const texto of [e.provisorio, sinGuion, sinGuion.slice(0, 6)]) {
      expect((await lista(e, `?q=${texto}`)).socios).toEqual([]);
    }
    expect((await lista(e, '?q=Mar%C3%ADa')).socios.map((s) => s.id)).toEqual([e.pendiente.id]);
  });
});

describe('exportaciones', () => {
  const celdasRut = (filas: unknown[][]) => {
    const columna = filas[0]?.indexOf('RUT') ?? -1;
    return filas.slice(1).map((f) => f[columna] ?? null);
  };

  it('dejan en blanco el RUT del pendiente en socios, pagos y asistencia', async () => {
    const e = await escenario();
    const hoy = hoyEnChile();

    const libro = await pedir('GET', '/v1/exportaciones/socios', e.token);
    const asistencia = await pedir(
      'GET',
      `/v1/exportaciones/asistencia?desde=${hoy}&hasta=${hoy}`,
      e.token,
    );

    const hojas = [
      ...(await readXlsxFile(libro.rawPayload)),
      ...(await readXlsxFile(asistencia.rawPayload)),
    ];
    expect(hojas).toHaveLength(3);
    for (const hoja of hojas) {
      const celdas = celdasRut(hoja.data);
      expect(celdas).toHaveLength(2);
      expect(celdas).toEqual(expect.arrayContaining([null, formatearRut(e.conRut.rut)]));
    }
    expect(JSON.stringify(hojas)).not.toContain(e.provisorio.slice(-6));
  });
});

describe('PUT /v1/socios/:id/rut', () => {
  it('completa el RUT, apaga la marca y lo audita sin el RUT', async () => {
    const e = await escenario();
    const real = rutFicticio();

    const respuesta = await completar(e, formatearRut(real));

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio).toMatchObject({
      rut: real,
      rutPendiente: false,
    });
    expect(await guardado(e.pendiente.id)).toMatchObject({ rut: real, rutPendiente: false });
    const filas = await auditoriaDe(e);
    const registro = filas.find((f) => f.accion === ACCIONES_AUDITORIA.SOCIO_RUT_COMPLETAR);
    expect(registro).toMatchObject({ usuarioId: e.admin.id, entidadId: e.pendiente.id });
    expect(registro?.datos).toEqual({ socioId: e.pendiente.id });
  });

  it('completa un RUT de 9 cifras', async () => {
    const e = await escenario();

    const respuesta = await completar(e, '100.123.456-7');

    expect(respuesta.statusCode).toBe(200);
    expect(await guardado(e.pendiente.id)).toMatchObject({
      rut: '100123456-7',
      rutPendiente: false,
    });
  });

  it('rechaza un RUT que ya tiene otro socio', async () => {
    const e = await escenario();

    const respuesta = await completar(e, e.conRut.rut);

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta.body).mensaje).toBe(
      'Ya existe un socio con ese RUT en este gimnasio.',
    );
    expect(await guardado(e.pendiente.id)).toMatchObject({ rutPendiente: true });
  });

  it('no cambia el RUT de un socio que ya lo tiene', async () => {
    const e = await escenario();

    const respuesta = await completar(e, rutFicticio(), e.conRut.id);

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta.body).mensaje).toBe('Este socio ya tiene su RUT.');
    expect(await guardado(e.conRut.id)).toMatchObject({ rut: e.conRut.rut });
  });

  it('no toca a un socio de otro gimnasio ni a uno eliminado', async () => {
    const a = await escenario();
    const b = await escenario();

    expect((await completar(a, rutFicticio(), b.pendiente.id)).statusCode).toBe(404);
    expect(await guardado(b.pendiente.id)).toMatchObject({ rutPendiente: true });

    await migrador.prisma.socio.update({
      where: { id: a.pendiente.id },
      data: { eliminadoEn: new Date() },
    });
    expect((await completar(a, rutFicticio())).statusCode).toBe(404);
  });

  /** Un usuario más, con contraseña, y su token. */
  async function tokenDe(rol: 'superadmin' | 'entrenador', gimnasioId: string | null) {
    const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    return accessTokenDe(await login(prueba.app, usuario.email));
  }

  it('exige el permiso de gestionar socios', async () => {
    const e = await escenario();
    // Todos los roles del gimnasio lo tienen; el superadmin, sin entrar como soporte, no.
    const token = await tokenDe('superadmin', null);

    expect((await completar(e, rutFicticio(), e.pendiente.id, token)).statusCode).toBe(403);
  });

  it('el entrenador puede completarlo', async () => {
    const e = await escenario();
    const token = await tokenDe('entrenador', e.gimnasio.id);

    expect((await completar(e, rutFicticio(), e.pendiente.id, token)).statusCode).toBe(200);
  });

  it('de dos pedidos simultáneos con RUT distintos gana uno solo', async () => {
    const e = await escenario();

    const respuestas = await Promise.all([
      completar(e, rutFicticio()),
      completar(e, rutFicticio()),
    ]);

    expect(respuestas.map((r) => r.statusCode).sort((a, b) => a - b)).toEqual([200, 409]);
  });
});

describe('editar un socio', () => {
  it('uno pendiente se edita sin RUT y sigue pendiente, sin el provisorio en la auditoría', async () => {
    const e = await escenario();

    const respuesta = await pedir('PUT', `/v1/socios/${e.pendiente.id}`, e.token, edicion());

    expect(respuesta.statusCode).toBe(200);
    expect(await guardado(e.pendiente.id)).toMatchObject({
      rut: e.provisorio,
      rutPendiente: true,
      telefono: '+56911110000',
    });
    expect(respuesta.body + JSON.stringify(await auditoriaDe(e))).not.toContain(e.provisorio);
  });

  it('uno pendiente no recibe el RUT por la edición', async () => {
    const e = await escenario();

    const respuesta = await pedir(
      'PUT',
      `/v1/socios/${e.pendiente.id}`,
      e.token,
      edicion({ rut: rutFicticio() }),
    );

    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta.body).detalles).toEqual([
      { campo: 'rut', mensaje: 'Completa el RUT con el botón Completar RUT.' },
    ]);
  });

  it('uno con RUT no puede quedarse sin él', async () => {
    const e = await escenario();

    const respuesta = await pedir('PUT', `/v1/socios/${e.conRut.id}`, e.token, edicion());

    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta.body).detalles).toEqual([
      { campo: 'rut', mensaje: 'El RUT es obligatorio.' },
    ]);
  });
});

describe('eliminar los datos', () => {
  const eliminar = (e: Escenario, socioId: string, cuerpo: object) =>
    pedir('POST', `/v1/socios/${socioId}/eliminar-datos`, e.token, cuerpo);

  it('un pendiente se confirma con su nombre completo', async () => {
    const e = await escenario();

    const respuesta = await eliminar(e, e.pendiente.id, { nombreCompleto: 'maria  jose NUNEZ' });

    expect(respuesta.statusCode).toBe(200);
    expect(await guardado(e.pendiente.id)).toMatchObject({ rutPendiente: false });
  });

  it.each([
    ['otro nombre', { nombreCompleto: 'María José' }],
    ['un RUT', { rut: rutFicticio() }],
  ])('un pendiente rechaza %s', async (_caso, cuerpo) => {
    const e = await escenario();

    const respuesta = await eliminar(e, e.pendiente.id, cuerpo);

    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta.body).detalles?.[0]?.campo).toBe('nombreCompleto');
    expect((await guardado(e.pendiente.id)).eliminadoEn).toBeNull();
  });

  it('uno con RUT no se puede confirmar con el nombre', async () => {
    const e = await escenario();

    const respuesta = await eliminar(e, e.conRut.id, {
      nombreCompleto: `${e.conRut.nombre} ${e.conRut.apellido}`,
    });

    expect(respuesta.statusCode).toBe(400);
    expect(mensajeDe(respuesta.body).detalles?.[0]?.campo).toBe('rut');
  });
});

describe('Nuevo socio', () => {
  it('sigue exigiendo el RUT', async () => {
    const e = await escenario();
    const plan = await crearPlan(migrador.prisma, e.gimnasio.id);

    const respuesta = await pedir('POST', '/v1/socios', e.token, {
      nombre: 'Sin',
      apellido: 'Rut',
      telefono: '+56911112222',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      membresia: { planId: plan.id, inicio: hoyEnChile() },
    });

    expect(respuesta.statusCode).toBe(400);
  });
});
