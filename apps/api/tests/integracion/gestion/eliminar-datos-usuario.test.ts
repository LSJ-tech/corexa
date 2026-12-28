import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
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
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { hastaQueEspere } from '../../apoyo/bloqueos.js';
import { buscarTexto } from '../../apoyo/buscar-texto.js';
import {
  crearGimnasio,
  crearMembresia,
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';
import { purgarCuentasVencidas } from '../../../src/lib/db/sin-contexto.js';
import { hashearPassword } from '../../../src/lib/password.js';

/** Eliminar a pedido los datos de una cuenta del panel (solo el superadmin). */

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let superadminId: string;
let token: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  superadminId = superadmin.id;
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

type Metodo = 'GET' | 'POST' | 'PATCH' | 'DELETE';

function pedir(metodo: Metodo, url: string, cuerpo?: object, conUnToken = token) {
  return prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(conUnToken),
    ...(cuerpo === undefined ? {} : { payload: cuerpo }),
  });
}

const eliminarDatos = (gimnasioId: string, usuarioId: string, nombre: string, conUnToken = token) =>
  pedir(
    'POST',
    `/v1/gimnasios/${gimnasioId}/usuarios/${usuarioId}/eliminar-datos`,
    { nombre },
    conUnToken,
  );

const mensajeDe = (respuesta: Awaited<ReturnType<typeof pedir>>) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

const cuenta = (id: string) => migrador.prisma.usuario.findUnique({ where: { id } });

/** Una cuenta con un nombre que no se repite, para poder buscarlo en toda la base. */
async function cuentaDe(
  gimnasioId: string,
  rol: 'admin' | 'staff' | 'entrenador' = 'staff',
  activo = false,
) {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  return migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { nombre: `Persona ${randomUUID()}`, activo },
  });
}

/** La deja como autora de una membresía: ya no se puede borrar entera. */
async function registrarActividad(gimnasioId: string, creadoPorId: string) {
  const plan = await crearPlan(migrador.prisma, gimnasioId);
  const socio = await crearSocio(migrador.prisma, gimnasioId);
  await crearMembresia(migrador.prisma, {
    gimnasioId,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId,
  });
}

/** Lo que la aplicación anota en la bitácora sobre una cuenta. */
async function anotarSobre(
  gimnasioId: string,
  usuario: { id: string; nombre: string; email: string },
) {
  const base = { gimnasioId, usuarioId: usuario.id };
  await migrador.prisma.auditoria.createMany({
    data: [
      {
        ...base,
        accion: ACCIONES_AUDITORIA.USUARIO_CREAR,
        entidad: 'usuario',
        entidadId: usuario.id,
        datos: { nombre: usuario.nombre, email: usuario.email },
      },
      {
        ...base,
        accion: ACCIONES_AUDITORIA.RESTABLECER_PASSWORD,
        entidad: 'usuario',
        entidadId: usuario.id,
        datos: { ip: '203.0.113.7' },
      },
      {
        ...base,
        accion: ACCIONES_AUDITORIA.REUSO_REFRESH,
        entidad: 'sesion',
        entidadId: randomUUID(),
        datos: { ip: '203.0.113.7' },
      },
    ],
  });
}

/** Registros de la bitácora sobre la cuenta que aún guardan su IP. */
const registrosConIp = (usuarioId: string) =>
  migrador.prisma.auditoria.count({
    where: { usuarioId, datos: { path: ['ip'], equals: '203.0.113.7' } },
  });

type Transaccion = Parameters<Parameters<typeof migrador.prisma.$transaction>[0]>[0];

/**
 * Hace la petición mientras otra transacción tiene un cambio sin confirmar, y lo confirma
 * cuando la petición queda esperando (o si termina sin esperar).
 */
async function mientrasSeCambia(
  cambiar: (tx: Transaccion) => Promise<unknown>,
  peticion: () => ReturnType<typeof pedir>,
) {
  let terminada = false;
  let respuesta: Promise<Awaited<ReturnType<typeof pedir>>> | undefined;
  await migrador.prisma.$transaction(async (tx) => {
    await cambiar(tx);
    respuesta = (async () => await peticion())().finally(() => {
      terminada = true;
    });
    await hastaQueEspere(migrador.prisma, 1, () => terminada);
  });
  if (respuesta === undefined) throw new Error('No se hizo la petición.');
  return respuesta;
}

const datosDeLaCuenta = (id: string) =>
  migrador.prisma.auditoria.findMany({
    where: { accion: ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS, entidadId: id },
  });

describe('eliminar los datos de una cuenta', () => {
  it('sin actividad la borra entera, sin dejar su correo ni su nombre', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    await anotarSobre(gimnasio.id, persona);

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ resultado: 'borrada' });
    expect(await cuenta(persona.id)).toBeNull();
    expect(await buscarTexto(migrador.prisma, persona.email)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, persona.nombre)).toEqual([]);
    expect(await registrosConIp(persona.id)).toBe(0);
    const [registro] = await datosDeLaCuenta(persona.id);
    expect(registro).toMatchObject({
      gimnasioId: gimnasio.id,
      usuarioId: superadminId,
      datos: {},
    });
  });

  it('con actividad deja solo el nombre, y el correo queda libre', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    await registrarActividad(gimnasio.id, persona.id);
    await anotarSobre(gimnasio.id, persona);

    // Sin distinguir mayúsculas ni los espacios de los extremos.
    const respuesta = await eliminarDatos(
      gimnasio.id,
      persona.id,
      `  ${persona.nombre.toUpperCase()}  `,
    );

    expect(respuesta.json()).toEqual({ resultado: 'solo_nombre' });
    expect((await cuenta(persona.id))?.nombre).toBe(persona.nombre);
    expect(await buscarTexto(migrador.prisma, persona.email)).toEqual([]);
    expect(await registrosConIp(persona.id)).toBe(0);

    const lista = await pedir('GET', `/v1/gimnasios/${gimnasio.id}/usuarios`);
    expect(lista.json<{ usuarios: object[] }>().usuarios).toContainEqual(
      expect.objectContaining({ id: persona.id, email: '', datosEliminados: true }),
    );
    expect(lista.body).not.toContain('eliminado.invalid');

    const nueva = await pedir('POST', `/v1/gimnasios/${gimnasio.id}/usuarios`, {
      nombre: 'Vuelve a trabajar',
      email: persona.email,
    });
    expect(nueva.statusCode).toBe(201);
    expect(nueva.json()).toMatchObject({ usuario: { datosEliminados: false } });
  });

  it('una cuenta activa de un gimnasio cerrado se puede eliminar', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, 'staff', true);
    await migrador.prisma.gimnasio.update({ where: { id: gimnasio.id }, data: { activo: false } });

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    expect(respuesta.json()).toEqual({ resultado: 'borrada' });
  });

  it('si el nombre no coincide no se borra nada', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    await anotarSobre(gimnasio.id, persona);
    const conActividad = await cuentaDe(gimnasio.id);
    await registrarActividad(gimnasio.id, conActividad.id);

    for (const { id } of [persona, conActividad]) {
      const antes = await cuenta(id);
      const respuesta = await eliminarDatos(gimnasio.id, id, 'Otro nombre');
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe('Escribe el nombre tal como aparece.');
      expect(await cuenta(id)).toEqual(antes);
      expect(await datosDeLaCuenta(id)).toEqual([]);
    }
    expect(await buscarTexto(migrador.prisma, persona.email)).not.toEqual([]);
  });

  it('si a la vez le cambian el nombre, espera y no borra a quien no se nombró', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, 'admin');

    // Como "Editar datos": primero el gimnasio y después la cuenta.
    const respuesta = await mientrasSeCambia(
      async (tx) => {
        await tx.gimnasio.update({ where: { id: gimnasio.id }, data: { nombre: gimnasio.nombre } });
        await tx.usuario.update({ where: { id: persona.id }, data: { nombre: 'Otra persona' } });
      },
      () => eliminarDatos(gimnasio.id, persona.id, persona.nombre),
    );

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Escribe el nombre tal como aparece.');
    expect((await cuenta(persona.id))?.email).toBe(persona.email);
    expect(await datosDeLaCuenta(persona.id)).toEqual([]);
  });

  it('reenviar el acceso espera a quien cambia la cuenta y no anota su correo', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, 'staff', true);
    await migrador.prisma.usuario.update({
      where: { id: persona.id },
      data: { debeCambiarPassword: true },
    });

    const respuesta = await mientrasSeCambia(
      (tx) => tx.usuario.update({ where: { id: persona.id }, data: { activo: false } }),
      () => pedir('POST', `/v1/gimnasios/${gimnasio.id}/usuarios/${persona.id}/reenviar-acceso`),
    );

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Ese usuario está desactivado.');
    expect(await buscarTexto(migrador.prisma, persona.email)).toEqual(['usuarios.email']);
  });

  it('una cuenta activa responde su error, aunque el nombre no coincida', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, 'staff', true);

    for (const nombre of [persona.nombre, 'Otro nombre']) {
      const respuesta = await eliminarDatos(gimnasio.id, persona.id, nombre);
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe('Desactiva la cuenta antes de eliminar sus datos.');
    }
    expect((await cuenta(persona.id))?.email).toBe(persona.email);
  });

  it('una cuenta ya eliminada no se elimina otra vez', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    await registrarActividad(gimnasio.id, persona.id);
    await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, 'Otro nombre');

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Los datos de esta cuenta ya se eliminaron.');
    expect(await datosDeLaCuenta(persona.id)).toHaveLength(1);
  });

  it('el acceso de soporte no se elimina', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, 'admin');
    await migrador.prisma.usuario.update({
      where: { id: persona.id },
      data: { soporteDeId: superadminId },
    });

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Esta cuenta no se puede eliminar.');
    expect((await cuenta(persona.id))?.email).toBe(persona.email);
  });

  it('una cuenta que no existe o de otro gimnasio responde 404 y no cambia nada', async () => {
    const a = await crearGimnasio(migrador.prisma);
    const b = await crearGimnasio(migrador.prisma);
    const deB = await cuentaDe(b.id);
    const antes = await cuenta(deB.id);

    expect((await eliminarDatos(a.id, deB.id, deB.nombre)).statusCode).toBe(404);
    expect((await eliminarDatos(a.id, randomUUID(), 'Nadie')).statusCode).toBe(404);
    expect(await cuenta(deB.id)).toEqual(antes);
  });

  it('el administrador, el staff y el soporte reciben 403', async () => {
    const soporte = await crearGimnasio(migrador.prisma);
    const entrada = await pedir('POST', `/v1/auth/soporte/${soporte.id}`);
    const tokens = [accessTokenDe(entrada)];
    for (const rol of ['admin', 'staff'] as const) {
      const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol });
      tokens.push(accessTokenDe(await login(prueba.app, usuario.email)));
    }
    const persona = await cuentaDe(soporte.id);

    for (const otro of tokens) {
      const respuesta = await eliminarDatos(soporte.id, persona.id, persona.nombre, otro);
      expect(respuesta.statusCode).toBe(403);
    }
    expect((await cuenta(persona.id))?.email).toBe(persona.email);
  });

  it('la función se niega sin contexto de superadmin', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);

    await expect(
      bdApp.prisma.$queryRaw`SELECT eliminar_datos_usuario(${persona.id}::uuid)`,
    ).rejects.toThrow(/superadmin/);
    expect((await cuenta(persona.id))?.email).toBe(persona.email);
  });
});

describe('una cuenta eliminada no se vuelve a usar', () => {
  const MENSAJE = 'Los datos de esta cuenta se eliminaron y no se puede volver a usar.';

  async function eliminada() {
    const { gimnasio, usuario: duenio } = await crearUsuarioConPassword(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    await registrarActividad(gimnasio.id, persona.id);
    await eliminarDatos(gimnasio.id, persona.id, persona.nombre);
    const tokenAdmin = accessTokenDe(await login(prueba.app, duenio.email));
    return { gimnasio, persona, tokenAdmin };
  }

  it('el administrador la ve sin correo y no puede editarla ni reactivarla', async () => {
    const { persona, tokenAdmin } = await eliminada();
    const antes = await cuenta(persona.id);

    const lista = await pedir('GET', '/v1/usuarios', undefined, tokenAdmin);
    expect(lista.json<{ usuarios: object[] }>().usuarios).toContainEqual(
      expect.objectContaining({ id: persona.id, email: '', datosEliminados: true }),
    );
    expect(lista.body).not.toContain('eliminado.invalid');

    for (const cambio of [{ activo: true }, { nombre: 'Otro' }, { email: 'a@example.com' }]) {
      const respuesta = await pedir('PATCH', `/v1/usuarios/${persona.id}`, cambio, tokenAdmin);
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(MENSAJE);
    }
    const reenvio = await pedir(
      'POST',
      `/v1/usuarios/${persona.id}/reenviar-acceso`,
      undefined,
      tokenAdmin,
    );
    expect(reenvio.statusCode).toBe(409);
    expect(reenvio.body).not.toContain('eliminado.invalid');
    expect(await cuenta(persona.id)).toEqual(antes);
  });

  it('el superadmin no le cambia el rol', async () => {
    const { gimnasio, persona } = await eliminada();

    const respuesta = await pedir(
      'PATCH',
      `/v1/gimnasios/${gimnasio.id}/usuarios/${persona.id}/rol`,
      { rol: 'admin' },
    );

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe(MENSAJE);
    expect((await cuenta(persona.id))?.rol).toBe('staff');
  });

  it('"Eliminar" no la borra: lo que hizo quedaría sin su nombre', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    // Solo la bitácora la nombra, y no tiene una llave que impida borrarla.
    await migrador.prisma.auditoria.create({
      data: {
        gimnasioId: gimnasio.id,
        usuarioId: persona.id,
        accion: ACCIONES_AUDITORIA.PLAN_EDITAR,
        entidad: 'plan',
        entidadId: randomUUID(),
      },
    });
    const eliminacion = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);
    expect(eliminacion.json()).toEqual({ resultado: 'solo_nombre' });

    const respuesta = await pedir('DELETE', `/v1/gimnasios/${gimnasio.id}/usuarios/${persona.id}`);

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Los datos de esta cuenta ya se eliminaron.');
    expect((await cuenta(persona.id))?.nombre).toBe(persona.nombre);
  });

  it('"Eliminar" espera a quien está eliminando los datos de la misma cuenta', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    // Solo la bitácora la nombra: sin esperar, "Eliminar" la borraría entera.
    await migrador.prisma.auditoria.create({
      data: {
        gimnasioId: gimnasio.id,
        usuarioId: persona.id,
        accion: ACCIONES_AUDITORIA.PLAN_EDITAR,
        entidad: 'plan',
        entidadId: randomUUID(),
      },
    });

    // Como queda una cuenta de la que solo se guarda el nombre.
    const respuesta = await mientrasSeCambia(
      (tx) =>
        tx.usuario.update({
          where: { id: persona.id },
          data: { email: `${persona.id}@eliminado.invalid`, activo: false },
        }),
      () => pedir('DELETE', `/v1/gimnasios/${gimnasio.id}/usuarios/${persona.id}`),
    );

    expect(respuesta.statusCode).toBe(409);
    expect(mensajeDe(respuesta)).toBe('Los datos de esta cuenta ya se eliminaron.');
    expect((await cuenta(persona.id))?.nombre).toBe(persona.nombre);
  });

  it('nadie puede registrarse con el dominio de las cuentas eliminadas', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id);
    const email = `${randomUUID()}@Eliminado.invalid`;

    const respuestas = [
      await pedir('POST', `/v1/gimnasios/${gimnasio.id}/usuarios`, { nombre: 'Falsa', email }),
      await pedir('POST', '/v1/gimnasios', {
        nombre: 'Gimnasio falso',
        telefono: '+56221234567',
        admin: { nombre: 'Falsa', email },
      }),
    ];
    const { usuario: duenio } = await crearUsuarioConPassword(migrador.prisma);
    const tokenAdmin = accessTokenDe(await login(prueba.app, duenio.email));
    respuestas.push(await pedir('PATCH', `/v1/usuarios/${persona.id}`, { email }, tokenAdmin));

    for (const respuesta of respuestas) expect(respuesta.statusCode).toBe(400);
  });
});

async function expectSinDatosDeAdministrador(gimnasioId: string) {
  const registro = await migrador.prisma.auditoria.findFirstOrThrow({
    where: { gimnasioId, accion: ACCIONES_AUDITORIA.GIMNASIO_EDITAR },
  });
  expect(registro.datos).toHaveProperty('nombre');
  expect(registro.datos).not.toHaveProperty('adminNombre');
  expect(registro.datos).not.toHaveProperty('adminEmail');
  expect(registro.datos).not.toHaveProperty('adminId');
}

describe('un gimnasio sin administrador', () => {
  it('la ficha no lo muestra, editar pide crear otro y con él se puede', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await cuentaDe(gimnasio.id, 'admin');
    await registrarActividad(gimnasio.id, admin.id);
    const editar = (email: string) =>
      pedir('PATCH', `/v1/gimnasios/${gimnasio.id}`, {
        nombre: 'Gimnasio corregido',
        telefono: '+56221234567',
        rut: null,
        admin: { nombre: 'Persona de reemplazo', email },
      });
    await eliminarDatos(gimnasio.id, admin.id, admin.nombre);
    const antes = await cuenta(admin.id);

    const ficha = await pedir('GET', `/v1/gimnasios/${gimnasio.id}`);
    expect(ficha.statusCode).toBe(200);
    expect(ficha.json()).toMatchObject({ admin: null });
    const comercial = await pedir('GET', `/v1/plataforma/gimnasios/${gimnasio.id}`);
    expect(comercial.statusCode).toBe(200);
    expect(comercial.json()).toMatchObject({ administrador: { nombre: '', email: '' } });
    expect(comercial.body).not.toContain('eliminado.invalid');

    const sinAdmin = await editar(`${randomUUID()}@example.com`);
    expect(sinAdmin.statusCode).toBe(409);
    expect(mensajeDe(sinAdmin)).toBe('Este gimnasio no tiene administrador. Crea uno en Usuarios.');
    expect(await cuenta(admin.id)).toEqual(antes);
    const sinCambios = await migrador.prisma.gimnasio.findUniqueOrThrow({
      where: { id: gimnasio.id },
    });
    expect(sinCambios.nombre).toBe(gimnasio.nombre);

    const nuevo = await pedir('POST', `/v1/gimnasios/${gimnasio.id}/usuarios`, {
      nombre: 'Administradora nueva',
      email: `${randomUUID()}@example.com`,
      rol: 'admin',
    });
    expect(nuevo.statusCode).toBe(201);
    const { email } = nuevo.json<{ usuario: { email: string } }>().usuario;
    expect((await editar(email)).statusCode).toBe(200);
    expect(await cuenta(admin.id)).toEqual(antes);
  });

  it('cerrado, sus datos se corrigen sin mandar administrador', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await cuentaDe(gimnasio.id, 'admin');
    await registrarActividad(gimnasio.id, admin.id);
    await pedir('PATCH', `/v1/gimnasios/${gimnasio.id}/estado`, { activo: false });
    await eliminarDatos(gimnasio.id, admin.id, admin.nombre);

    const respuesta = await pedir('PATCH', `/v1/gimnasios/${gimnasio.id}`, {
      nombre: 'Gimnasio cerrado corregido',
      telefono: '+56221234567',
      rut: null,
    });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toMatchObject({
      gimnasio: { nombre: 'Gimnasio cerrado corregido', telefono: '+56221234567' },
      admin: null,
      passwordTemporal: null,
      correo: null,
    });
    await expectSinDatosDeAdministrador(gimnasio.id);
  });

  it('sin mandar administrador, el que existe no cambia', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await cuentaDe(gimnasio.id, 'admin', true);
    const antes = await cuenta(admin.id);

    const respuesta = await pedir('PATCH', `/v1/gimnasios/${gimnasio.id}`, {
      nombre: 'Solo el gimnasio',
      telefono: '+56221234567',
      rut: null,
    });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toMatchObject({
      admin: { id: admin.id, email: admin.email },
      passwordTemporal: null,
      correo: null,
    });
    expect(await cuenta(admin.id)).toEqual(antes);
    await expectSinDatosDeAdministrador(gimnasio.id);
  });

  it('el administrador nuevo que entra cuenta en la puesta en marcha', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const anterior = await cuentaDe(gimnasio.id, 'admin');
    await registrarActividad(gimnasio.id, anterior.id);
    await eliminarDatos(gimnasio.id, anterior.id, anterior.nombre);
    const nuevo = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.usuario.update({
      where: { id: nuevo.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    expect((await login(prueba.app, nuevo.email)).statusCode).toBe(200);

    const comercial = await pedir('GET', `/v1/plataforma/gimnasios/${gimnasio.id}`);

    const { administrador, fila } = comercial.json<{
      administrador: { nombre: string; email: string };
      fila: { uso: { adminUltimoLogin: string | null }; pasos: object[] };
    }>();
    expect(administrador).toMatchObject({ nombre: nuevo.nombre, email: nuevo.email });
    expect(fila.uso.adminUltimoLogin).not.toBeNull();
    expect(fila.pasos).toContainEqual(expect.objectContaining({ clave: 'admin', cumplido: true }));
  });

  it('un gimnasio que no existe sigue respondiendo 404', async () => {
    const respuesta = await pedir('PATCH', `/v1/gimnasios/${randomUUID()}`, {
      nombre: 'Nadie',
      telefono: '+56221234567',
      rut: null,
      admin: { nombre: 'Nadie', email: `${randomUUID()}@example.com` },
    });
    expect(respuesta.statusCode).toBe(404);
  });

  it('al borrar entero al administrador no queda su nombre en los datos del gimnasio', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await cuentaDe(gimnasio.id, 'admin');
    await migrador.prisma.auditoria.create({
      data: {
        gimnasioId: gimnasio.id,
        usuarioId: superadminId,
        accion: ACCIONES_AUDITORIA.GIMNASIO_EDITAR,
        entidad: 'gimnasio',
        entidadId: gimnasio.id,
        datos: {
          adminNombre: { antes: admin.nombre, despues: admin.nombre },
          adminEmail: { antes: admin.email, despues: admin.email },
        },
      },
    });

    const respuesta = await eliminarDatos(gimnasio.id, admin.id, admin.nombre);

    expect(respuesta.json()).toEqual({ resultado: 'borrada' });
    expect(await buscarTexto(migrador.prisma, admin.nombre)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, admin.email)).toEqual([]);
  });
});

describe('el plazo parte de nuevo al cerrar el acceso', () => {
  async function canceladoHace(edad: string) {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const plan = await migrador.prisma.planComercial.create({
      data: { nombre: `Plan ${randomUUID().slice(0, 8)}`, precioMensual: 30_000 },
    });
    await migrador.prisma.suscripcion.create({
      data: { gimnasioId: gimnasio.id, planId: plan.id, precioMensual: 30_000 },
    });
    await migrador.prisma.$executeRaw`
      UPDATE suscripciones
      SET cancelada_en = now() - ${edad}::interval, motivo_cancelacion = 'prueba'
      WHERE gimnasio_id = ${gimnasio.id}::uuid`;
    await migrador.prisma.gimnasio.update({ where: { id: gimnasio.id }, data: { activo: false } });
    return gimnasio;
  }

  const acceso = (id: string, activo: boolean) =>
    pedir('PATCH', `/v1/gimnasios/${id}/estado`, { activo });

  const canceladaEn = async (gimnasioId: string) => {
    const { canceladaEn: fecha } = await migrador.prisma.suscripcion.findUniqueOrThrow({
      where: { gimnasioId },
    });
    return fecha?.getTime() ?? null;
  };

  const registrosDeEstado = (gimnasioId: string) =>
    migrador.prisma.auditoria.findMany({
      where: { gimnasioId, accion: ACCIONES_AUDITORIA.GIMNASIO_CAMBIAR_ESTADO },
      orderBy: { id: 'asc' },
    });

  it('abrir no mueve la fecha; cerrar la pasa a hoy y no se pierden las cuentas', async () => {
    const gimnasio = await canceladoHace('3 years');
    const persona = await cuentaDe(gimnasio.id, 'staff', true);
    const original = await canceladaEn(gimnasio.id);

    await acceso(gimnasio.id, true);
    expect(await canceladaEn(gimnasio.id)).toBe(original);

    const antesDeCerrar = Date.now();
    expect((await acceso(gimnasio.id, false)).statusCode).toBe(200);
    const nueva = await canceladaEn(gimnasio.id);
    expect(nueva).toBeGreaterThanOrEqual(antesDeCerrar - 1000);

    await purgarCuentasVencidas(bdApp.prisma);
    expect((await cuenta(persona.id))?.email).toBe(persona.email);

    const [abrir, cerrar] = await registrosDeEstado(gimnasio.id);
    expect(abrir?.datos).not.toHaveProperty('canceladaEn');
    expect(cerrar?.datos).toMatchObject({
      canceladaEn: {
        antes: new Date(original ?? 0).toISOString(),
        despues: new Date(nueva ?? 0).toISOString(),
      },
    });

    // Cerrar uno que ya está cerrado no mueve la fecha.
    await acceso(gimnasio.id, false);
    expect(await canceladaEn(gimnasio.id)).toBe(nueva);
    expect((await registrosDeEstado(gimnasio.id))[2]?.datos).not.toHaveProperty('canceladaEn');
  });

  it('cerrar mientras se reactiva la suscripción no le pone fecha de cancelación', async () => {
    const gimnasio = await canceladoHace('1 day');
    await acceso(gimnasio.id, true);

    // Como la ruta de reactivar: anula la cancelación y después abre el acceso.
    const respuesta = await mientrasSeCambia(
      async (tx) => {
        await tx.suscripcion.update({
          where: { gimnasioId: gimnasio.id },
          data: { canceladaEn: null, motivoCancelacion: null },
        });
        await tx.gimnasio.update({ where: { id: gimnasio.id }, data: { activo: true } });
      },
      () => acceso(gimnasio.id, false),
    );

    expect(respuesta.statusCode).toBe(200);
    expect(await canceladaEn(gimnasio.id)).toBeNull();
    const [, cerrar] = await registrosDeEstado(gimnasio.id);
    expect(cerrar?.datos).not.toHaveProperty('canceladaEn');
  });

  it('sin cancelación, cerrar no anota ninguna fecha', async () => {
    const gimnasio = await canceladoHace('1 day');
    await migrador.prisma.suscripcion.update({
      where: { gimnasioId: gimnasio.id },
      data: { canceladaEn: null, motivoCancelacion: null },
    });
    await acceso(gimnasio.id, true);
    await acceso(gimnasio.id, false);

    expect(await canceladaEn(gimnasio.id)).toBeNull();
    const [, cerrar] = await registrosDeEstado(gimnasio.id);
    expect(cerrar?.datos).not.toHaveProperty('canceladaEn');
  });
});

/** El aviso de COREXA que recibió la cuenta: la nombra con una llave. */
const avisarA = (gimnasioId: string, usuarioId: string) =>
  migrador.prisma.avisoCorexa.create({
    data: { gimnasioId, usuarioId, tipo: 'por_vencer', fecha: new Date('2026-01-01') },
  });

const avisosCorexaDe = (usuarioId: string) =>
  migrador.prisma.avisoCorexa.count({ where: { usuarioId } });

describe('una cuenta que recibió un aviso de COREXA', () => {
  async function conAviso(rol: 'admin' | 'staff') {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const persona = await cuentaDe(gimnasio.id, rol);
    await avisarA(gimnasio.id, persona.id);
    return { gimnasio, persona };
  }

  it('si no hizo nada se borra entera, con sus avisos', async () => {
    const { gimnasio, persona } = await conAviso('admin');

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    expect(respuesta.json()).toEqual({ resultado: 'borrada' });
    expect(await cuenta(persona.id)).toBeNull();
    expect(await avisosCorexaDe(persona.id)).toBe(0);
  });

  it('si registró algo queda con su nombre y conserva el aviso', async () => {
    const { gimnasio, persona } = await conAviso('admin');
    await registrarActividad(gimnasio.id, persona.id);

    const respuesta = await eliminarDatos(gimnasio.id, persona.id, persona.nombre);

    expect(respuesta.json()).toEqual({ resultado: 'solo_nombre' });
    expect(await avisosCorexaDe(persona.id)).toBe(1);
  });

  it('"Eliminar" la borra si no hizo nada, y si hizo algo no toca el aviso', async () => {
    const sinNada = await conAviso('staff');
    const conActividad = await conAviso('staff');
    await registrarActividad(conActividad.gimnasio.id, conActividad.persona.id);
    const eliminar = ({ gimnasio, persona }: typeof sinNada) =>
      pedir('DELETE', `/v1/gimnasios/${gimnasio.id}/usuarios/${persona.id}`);

    expect((await eliminar(sinNada)).statusCode).toBe(204);
    expect((await eliminar(conActividad)).statusCode).toBe(409);

    expect(await avisosCorexaDe(sinNada.persona.id)).toBe(0);
    expect(await avisosCorexaDe(conActividad.persona.id)).toBe(1);
  });
});

describe('reemplazar al administrador desde los datos del gimnasio', () => {
  const datos = { nombre: 'Gimnasio del reemplazo', telefono: '+56221234567', rut: null };
  const correoUnico = () => `${randomUUID()}@example.com`;

  async function gimnasioConAdmin() {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await cuentaDe(gimnasio.id, 'admin', true);
    await anotarSobre(gimnasio.id, admin);
    const editar = (nombre: string, email: string) =>
      pedir('PATCH', `/v1/gimnasios/${gimnasio.id}`, { ...datos, admin: { nombre, email } });
    return { gimnasio, admin, editar };
  }

  const bitacora = (gimnasioId: string) =>
    migrador.prisma.auditoria.findMany({ where: { gimnasioId }, orderBy: { id: 'asc' } });

  const quienYCuando = (filas: Awaited<ReturnType<typeof bitacora>>) =>
    filas.map(({ id, usuarioId, accion, creadoEn }) => ({ id, usuarioId, accion, creadoEn }));

  const ultimaEdicion = async (gimnasioId: string) =>
    (await bitacora(gimnasioId))
      .filter((fila) => fila.accion === ACCIONES_AUDITORIA.GIMNASIO_EDITAR)
      .at(-1)?.datos;

  it('no quedan su nombre ni su correo, y la bitácora conserva quién y cuándo', async () => {
    const { gimnasio, admin, editar } = await gimnasioConAdmin();
    const antes = quienYCuando(await bitacora(gimnasio.id));
    const nuevo = correoUnico();
    expect((await editar('Persona de reemplazo', nuevo)).statusCode).toBe(200);

    expect(await buscarTexto(migrador.prisma, admin.nombre)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, admin.email)).toEqual([]);
    // Tampoco el correo nuevo se anota.
    expect(await buscarTexto(migrador.prisma, nuevo)).toEqual(['usuarios.email']);
    expect(quienYCuando(await bitacora(gimnasio.id)).slice(0, antes.length)).toEqual(antes);
    expect(await ultimaEdicion(gimnasio.id)).toEqual({
      nombre: { antes: gimnasio.nombre, despues: datos.nombre },
      telefono: { antes: datos.telefono, despues: datos.telefono },
      rut: { antes: null, despues: null },
      adminId: admin.id,
      cambioElCorreo: true,
      cambioElNombre: true,
    });
  });

  it.each([
    ['primero el correo', ['correo', 'nombre']],
    ['primero el nombre', ['nombre', 'correo']],
  ])('en dos veces, %s, tampoco queda nada de la anterior', async (_caso, pasos) => {
    const { gimnasio, admin, editar } = await gimnasioConAdmin();
    const actual = { nombre: admin.nombre, correo: admin.email };
    for (const paso of pasos) {
      if (paso === 'correo') actual.correo = correoUnico();
      else actual.nombre = 'Persona de reemplazo';
      expect((await editar(actual.nombre, actual.correo)).statusCode).toBe(200);
      expect(await ultimaEdicion(gimnasio.id)).toMatchObject({
        cambioElCorreo: paso === 'correo',
        cambioElNombre: paso === 'nombre',
      });
    }

    expect(await buscarTexto(migrador.prisma, admin.nombre)).toEqual([]);
    expect(await buscarTexto(migrador.prisma, admin.email)).toEqual([]);
  });

  it('con un correo ya usado responde 409 y la bitácora queda como estaba', async () => {
    const { gimnasio, admin, editar } = await gimnasioConAdmin();
    const otra = await cuentaDe(gimnasio.id);
    const antes = await bitacora(gimnasio.id);

    const respuesta = await editar('Persona de reemplazo', otra.email);

    expect(respuesta.statusCode).toBe(409);
    expect(await bitacora(gimnasio.id)).toEqual(antes);
    expect(await cuenta(admin.id)).toMatchObject({ nombre: admin.nombre, email: admin.email });
  });
});
