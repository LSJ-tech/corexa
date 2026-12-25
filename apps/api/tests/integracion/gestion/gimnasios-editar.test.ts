import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

interface Alta {
  gimnasio: { id: string };
  admin: { id: string };
  passwordTemporal: string;
}
interface Edicion {
  gimnasio: {
    nombre: string;
    telefono: string;
    rut: string | null;
    listaRescate: boolean;
    actualizarDatos: boolean;
    carnetSocio: boolean;
  };
  admin: { nombre: string; email: string };
  passwordTemporal: string | null;
  correo: string | null;
}

const nuevoEmail = () => `admin.${randomUUID()}@example.com`;

async function crear() {
  const email = nuevoEmail();
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/gimnasios',
    headers: conToken(token),
    payload: {
      nombre: 'Gimnasio Original',
      telefono: '+56221234567',
      admin: { nombre: 'Ana Admin', email },
    },
  });
  expect(respuesta.statusCode).toBe(201);
  return { email, ...respuesta.json<Alta>() };
}

const datos = (email: string) => ({
  nombre: 'Gimnasio Corregido',
  telefono: '+56229876543',
  rut: null,
  admin: { nombre: 'Ana Corregida', email },
});

const editar = (id: string, payload: object, conUnToken = token) =>
  prueba.app.inject({
    method: 'PATCH',
    url: `/v1/gimnasios/${id}`,
    headers: conToken(conUnToken),
    payload,
  });

const ingresar = (email: string, password: string) => login(prueba.app, email, password, ipNueva());

describe('editar un gimnasio y su administrador', () => {
  it('muestra los datos actuales con su administrador', async () => {
    const alta = await crear();
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/gimnasios/${alta.gimnasio.id}`,
      headers: conToken(token),
    });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toMatchObject({
      gimnasio: { nombre: 'Gimnasio Original' },
      admin: { email: alta.email, nombre: 'Ana Admin' },
    });
  });

  it('cambia nombres y teléfono sin tocar la contraseña, y queda auditado', async () => {
    const alta = await crear();
    const respuesta = await editar(alta.gimnasio.id, datos(alta.email));

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<Edicion>()).toMatchObject({
      gimnasio: { nombre: 'Gimnasio Corregido', telefono: '+56229876543' },
      admin: { nombre: 'Ana Corregida' },
      passwordTemporal: null,
      correo: null,
    });
    expect((await ingresar(alta.email, alta.passwordTemporal)).statusCode).toBe(200);
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: alta.gimnasio.id, accion: ACCIONES_AUDITORIA.GIMNASIO_EDITAR },
    });
    expect(auditoria?.datos).toMatchObject({
      nombre: { antes: 'Gimnasio Original', despues: 'Gimnasio Corregido' },
    });
  });

  it('al cambiar el correo, la contraseña y las sesiones anteriores dejan de servir', async () => {
    const alta = await crear();
    const sesion = accessTokenDe(await ingresar(alta.email, alta.passwordTemporal));
    const email = nuevoEmail();

    const respuesta = await editar(alta.gimnasio.id, datos(email));

    expect(respuesta.statusCode).toBe(200);
    const { passwordTemporal, correo } = respuesta.json<Edicion>();
    expect(correo).toBe('simulado');
    expect(passwordTemporal).not.toBeNull();
    expect((await ingresar(alta.email, alta.passwordTemporal)).statusCode).toBe(401);
    expect((await ingresar(email, alta.passwordTemporal)).statusCode).toBe(401);
    expect((await ingresar(email, passwordTemporal ?? '')).statusCode).toBe(200);
    const conSesionVieja = await prueba.app.inject({
      method: 'GET',
      url: '/v1/dashboard',
      headers: conToken(sesion),
    });
    expect(conSesionVieja.statusCode).toBe(401);
    const enviado = prueba.canales.correo.correos.find((c) => c.destino === email);
    expect(enviado?.texto).toContain('/restablecer#token=');
    expect(enviado?.texto).not.toContain(passwordTemporal);
    expect(prueba.lineasLog.join('')).not.toContain(passwordTemporal);
  });

  it('un correo de otra cuenta responde 409 y no cambia nada', async () => {
    const otro = await crear();
    const alta = await crear();

    const respuesta = await editar(alta.gimnasio.id, datos(otro.email));

    expect(respuesta.statusCode).toBe(409);
    const gimnasio = await migrador.prisma.gimnasio.findUnique({
      where: { id: alta.gimnasio.id },
    });
    expect(gimnasio?.nombre).toBe('Gimnasio Original');
    expect((await ingresar(alta.email, alta.passwordTemporal)).statusCode).toBe(200);
  });

  it('solo el superadmin puede editar, y un gimnasio inexistente da 404', async () => {
    const alta = await crear();
    await migrador.prisma.usuario.update({
      where: { id: alta.admin.id },
      data: { debeCambiarPassword: false },
    });
    const admin = accessTokenDe(await ingresar(alta.email, alta.passwordTemporal));
    expect((await editar(alta.gimnasio.id, datos(alta.email), admin)).statusCode).toBe(403);
    expect((await editar(randomUUID(), datos(nuevoEmail()))).statusCode).toBe(404);
  });
});

describe.each([
  { campo: 'listaRescate', funcion: 'la lista de rescate' },
  { campo: 'actualizarDatos', funcion: '"Actualiza tus datos"' },
  { campo: 'carnetSocio', funcion: 'Mi carnet' },
] as const)('interruptor de $funcion', ({ campo }) => {
  const enBase = async (id: string) =>
    (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id } }))[campo];
  const auditado = async (gimnasioId: string) => {
    const filas = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId, accion: ACCIONES_AUDITORIA.GIMNASIO_EDITAR },
      orderBy: { id: 'asc' },
    });
    return filas.map((f) => f.datos as Record<string, unknown>);
  };

  it('nace apagada, se enciende y se apaga, y queda auditado con antes y después', async () => {
    const alta = await crear();
    const { id } = alta.gimnasio;
    expect(await enBase(id)).toBe(false);

    const encendida = await editar(id, { ...datos(alta.email), [campo]: true });
    expect(encendida.statusCode).toBe(200);
    expect(encendida.json<Edicion>().gimnasio[campo]).toBe(true);
    expect(await enBase(id)).toBe(true);

    const apagada = await editar(id, { ...datos(alta.email), [campo]: false });
    expect(apagada.json<Edicion>().gimnasio[campo]).toBe(false);
    expect(await enBase(id)).toBe(false);

    expect((await auditado(id)).map((d) => d[campo])).toEqual([
      { antes: false, despues: true },
      { antes: true, despues: false },
    ]);
  });

  it('sin el campo (un panel anterior) no cambia ni se audita', async () => {
    const alta = await crear();
    const { id } = alta.gimnasio;
    await migrador.prisma.gimnasio.update({ where: { id }, data: { [campo]: true } });

    const respuesta = await editar(id, datos(alta.email));

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<Edicion>().gimnasio[campo]).toBe(true);
    expect(await enBase(id)).toBe(true);
    expect((await auditado(id))[0]).not.toHaveProperty(campo);
  });

  it.each(['admin', 'staff', 'entrenador'] as const)(
    'el rol %s del gimnasio no la cambia',
    async (rol) => {
      const { usuario, gimnasio } = await crearUsuarioConPassword(migrador.prisma, { rol });
      const suToken = accessTokenDe(await login(prueba.app, usuario.email));

      const respuesta = await editar(
        gimnasio.id,
        { ...datos(usuario.email), [campo]: true },
        suToken,
      );

      expect(respuesta.statusCode).toBe(403);
      expect(await enBase(gimnasio.id)).toBe(false);
    },
  );
});
