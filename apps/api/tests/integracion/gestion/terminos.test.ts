import {
  ACCIONES_AUDITORIA,
  CLAVE_DATOS_PROVEEDOR,
  VERSION_TERMINOS,
  type AjustesPlataforma,
  type RespuestaSesion,
  type Terminos,
  type UsuarioSesion,
} from '@corexa/shared';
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

/**
 * Términos de uso y acuerdo de tratamiento de datos (2026-12-03). El administrador del gimnasio
 * los acepta una vez por versión; el staff, el superadmin y el soporte no quedan bloqueados ni
 * pueden aceptar por él. Sin datos del proveedor no hay texto que aceptar, y nadie se bloquea.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let tokenSuperadmin: string;

const PROVEEDOR = 'Persona de Prueba, RUT 11.111.111-1, Calle Falsa 123, contacto@ejemplo.cl';

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  tokenSuperadmin = accessTokenDe(
    await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  // Parte sin datos del proveedor, como en producción antes de completarlos.
  await migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_DATOS_PROVEEDOR } });
});

afterAll(async () => {
  // El ajuste es global: no debe quedar para los demás archivos.
  await migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_DATOS_PROVEEDOR } });
  await prueba.cerrar();
  await migrador.cerrar();
});

const pedir = (metodo: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

async function sesion(email: string): Promise<{ token: string; usuario: UsuarioSesion }> {
  const respuesta = await login(prueba.app, email, PASSWORD_DE_PRUEBA, ipNueva());
  return { token: accessTokenDe(respuesta), usuario: respuesta.json<RespuestaSesion>().usuario };
}

/** Un gimnasio con su administrador y un staff, ambos con sesión. */
async function gimnasioConSesiones() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin: await sesion(usuario.email),
    adminId: usuario.id,
    staff: await sesion(staff.email),
  };
}

const guardarProveedor = (valor = PROVEEDOR) =>
  pedir('PUT', '/v1/plataforma/ajustes', tokenSuperadmin, { datosProveedor: valor });
const quitarProveedor = () =>
  migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_DATOS_PROVEEDOR } });
const yo = async (token: string) =>
  (await pedir('GET', '/v1/auth/yo', token)).json<{ usuario: UsuarioSesion }>().usuario;

describe('sin datos del proveedor', () => {
  it('nadie queda bloqueado y no se puede aceptar un texto incompleto', async () => {
    await quitarProveedor();
    const g = await gimnasioConSesiones();

    expect(g.admin.usuario.terminosPendientes).toBe(false);
    const ver = await pedir('GET', '/v1/terminos', g.admin.token);
    expect(ver.json<Terminos>()).toEqual({
      version: VERSION_TERMINOS,
      proveedor: null,
      aceptadoEn: null,
    });
    const aceptar = await pedir('POST', '/v1/terminos/aceptar', g.admin.token, {
      version: VERSION_TERMINOS,
    });
    expect(aceptar.statusCode).toBe(409);
  });
});

describe('ajustes del superadmin', () => {
  it('guarda los datos del proveedor sin tocar los de transferencia y no deja el texto en la auditoría', async () => {
    const transferencia = await pedir('PUT', '/v1/plataforma/ajustes', tokenSuperadmin, {
      datosTransferencia: 'Banco de Prueba 123',
    });
    expect(transferencia.statusCode).toBe(200);

    const guardado = await guardarProveedor();
    expect(guardado.statusCode).toBe(200);
    expect(guardado.json<AjustesPlataforma>()).toEqual({
      datosTransferencia: 'Banco de Prueba 123',
      datosProveedor: PROVEEDOR,
      diaCobro: 25,
      avisosVencimiento: false,
      correoAlertas: null,
    });
    const filas = await migrador.prisma.auditoria.findMany({
      where: { accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR },
      orderBy: { id: 'desc' },
      take: 1,
    });
    expect(JSON.stringify(filas[0]?.datos)).not.toContain('Calle Falsa');
    expect(filas[0]?.datos).toMatchObject({
      clave: CLAVE_DATOS_PROVEEDOR,
      largo: PROVEEDOR.length,
    });
  });

  it('rechaza guardar sin ningún dato y a quien no es superadmin', async () => {
    const vacio = await pedir('PUT', '/v1/plataforma/ajustes', tokenSuperadmin, {});
    expect(vacio.statusCode).toBe(400);
    const g = await gimnasioConSesiones();
    const ajeno = await pedir('PUT', '/v1/plataforma/ajustes', g.admin.token, {
      datosProveedor: 'Otro',
    });
    expect(ajeno.statusCode).toBe(403);
    expect((await pedir('GET', '/v1/plataforma/ajustes', tokenSuperadmin)).json()).toMatchObject({
      datosProveedor: PROVEEDOR,
    });
  });
});

describe('aceptar los términos', () => {
  it('solo el administrador queda pendiente; el staff y el superadmin no', async () => {
    await guardarProveedor();
    const g = await gimnasioConSesiones();

    expect(g.admin.usuario.terminosPendientes).toBe(true);
    expect(g.staff.usuario.terminosPendientes).toBe(false);
    expect((await yo(tokenSuperadmin)).terminosPendientes).toBe(false);
    expect((await pedir('GET', '/v1/terminos', g.staff.token)).statusCode).toBe(403);
    const sinPermiso = await pedir('POST', '/v1/terminos/aceptar', g.staff.token, {
      version: VERSION_TERMINOS,
    });
    expect(sinPermiso.statusCode).toBe(403);
  });

  it('acepta una versión vigente, queda registrado y auditado, y es idempotente', async () => {
    await guardarProveedor();
    const g = await gimnasioConSesiones();

    const ver = (await pedir('GET', '/v1/terminos', g.admin.token)).json<Terminos>();
    expect(ver).toMatchObject({
      version: VERSION_TERMINOS,
      proveedor: PROVEEDOR,
      aceptadoEn: null,
    });

    const primera = await pedir('POST', '/v1/terminos/aceptar', g.admin.token, {
      version: VERSION_TERMINOS,
    });
    expect(primera.statusCode).toBe(204);
    const segunda = await pedir('POST', '/v1/terminos/aceptar', g.admin.token, {
      version: VERSION_TERMINOS,
    });
    expect(segunda.statusCode).toBe(204);

    const filas = await migrador.prisma.aceptacionTerminos.findMany({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ version: VERSION_TERMINOS, aceptadoPorId: g.adminId });
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id, accion: ACCIONES_AUDITORIA.TERMINOS_ACEPTAR },
    });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]?.usuarioId).toBe(g.adminId);

    expect((await yo(g.admin.token)).terminosPendientes).toBe(false);
    expect(
      (await pedir('GET', '/v1/terminos', g.admin.token)).json<Terminos>().aceptadoEn,
    ).not.toBeNull();
  });

  it('rechaza una versión que no es la vigente', async () => {
    await guardarProveedor();
    const g = await gimnasioConSesiones();
    const respuesta = await pedir('POST', '/v1/terminos/aceptar', g.admin.token, {
      version: '1999-01-01',
    });
    expect(respuesta.statusCode).toBe(409);
    expect(
      await migrador.prisma.aceptacionTerminos.count({ where: { gimnasioId: g.gimnasio.id } }),
    ).toBe(0);
  });

  it('lo que acepta un gimnasio no cuenta para otro', async () => {
    await guardarProveedor();
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    await pedir('POST', '/v1/terminos/aceptar', a.admin.token, { version: VERSION_TERMINOS });

    expect((await yo(b.admin.token)).terminosPendientes).toBe(true);
    expect(
      (await pedir('GET', '/v1/terminos', b.admin.token)).json<Terminos>().aceptadoEn,
    ).toBeNull();
  });

  it('el soporte del superadmin no queda bloqueado ni puede aceptar por el gimnasio', async () => {
    await guardarProveedor();
    const g = await gimnasioConSesiones();
    const entrada = await pedir('POST', `/v1/auth/soporte/${g.gimnasio.id}`, tokenSuperadmin);
    expect(entrada.statusCode).toBe(200);
    const soporte = entrada.json<RespuestaSesion>();

    expect(soporte.usuario).toMatchObject({ soporte: true, terminosPendientes: false });
    const aceptar = await pedir('POST', '/v1/terminos/aceptar', soporte.accessToken, {
      version: VERSION_TERMINOS,
    });
    expect(aceptar.statusCode).toBe(403);
    expect(
      await migrador.prisma.aceptacionTerminos.count({ where: { gimnasioId: g.gimnasio.id } }),
    ).toBe(0);
  });

  it('cambiar la versión vuelve a pedir la aceptación (la fila de otra versión no vale)', async () => {
    await guardarProveedor();
    const g = await gimnasioConSesiones();
    await migrador.prisma.aceptacionTerminos.create({
      data: { gimnasioId: g.gimnasio.id, version: '1999-01-01', aceptadoPorId: g.adminId },
    });
    expect((await yo(g.admin.token)).terminosPendientes).toBe(true);
  });
});
