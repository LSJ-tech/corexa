import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, contenidoQr, hoyEnChile, type CodigoSocio } from '@corexa/shared';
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
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearPlan, crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function gimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    id: gimnasio.id,
    nombre: gimnasio.nombre,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function socio(g: Gimnasio, cambios: { aceptaCorreo?: boolean; activo?: boolean } = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  return migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      email: `socio.${randomUUID()}@example.com`,
      aceptaCorreo: cambios.aceptaCorreo ?? true,
      aceptaCorreoEn: (cambios.aceptaCorreo ?? true) ? new Date() : null,
      activo: cambios.activo ?? true,
    },
  });
}

const pedir = (metodo: 'GET' | 'POST', url: string, token: string) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(token) });

const correosA = (email: string | null) =>
  prueba.canales.correo.correos.filter((c) => c.destino === email);

const enviadoEn = async (id: string) =>
  (await migrador.prisma.socio.findUniqueOrThrow({ where: { id } })).codigoAccesoEnviadoEn;

describe('código QR de un socio', () => {
  it('lo ven admin y entrenador; regenerarlo invalida el anterior y queda auditado sin el código', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const url = `/v1/socios/${s.id}/codigo`;

    const antes = (await pedir('GET', url, g.tokenStaff)).json<CodigoSocio>();
    expect(antes).toMatchObject({
      contenido: contenidoQr(s.codigoAcceso),
      gimnasio: g.nombre,
      enviadoEn: null,
    });
    const despues = (await pedir('POST', `${url}/regenerar`, g.tokenStaff)).json<CodigoSocio>();
    expect(despues.contenido).not.toBe(antes.contenido);

    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_REGENERAR_CODIGO },
    });
    expect(auditoria?.entidadId).toBe(s.id);
    expect(JSON.stringify(auditoria)).not.toContain(despues.contenido.slice(5));
  });

  it('el código de un socio de otro gimnasio no existe', async () => {
    const g = await gimnasio();
    const ajeno = await socio(await gimnasio());
    const url = `/v1/socios/${ajeno.id}/codigo`;
    expect((await pedir('GET', url, g.token)).statusCode).toBe(404);
    expect((await pedir('POST', `${url}/regenerar`, g.token)).statusCode).toBe(404);
    expect((await pedir('POST', `${url}/enviar`, g.token)).statusCode).toBe(404);
  });

  it('se envía por correo con el QR incrustado, también más de una vez', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const enviar = () => pedir('POST', `/v1/socios/${s.id}/codigo/enviar`, g.tokenStaff);

    const respuesta = await enviar();
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ correo: 'simulado' });
    await enviar();

    const correos = correosA(s.email);
    expect(correos).toHaveLength(2);
    expect(correos[0]?.claveIdempotencia).not.toBe(correos[1]?.claveIdempotencia);
    expect(correos[0]?.html).toContain('src="cid:codigo-qr"');
    const { codigoAvisos } = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: s.id } });
    expect(correos[0]?.baja?.pagina).toBe(`${prueba.config.APP_URL}/avisos-correo/${codigoAvisos}`);
    expect(prueba.lineasLog.join('')).not.toContain(codigoAvisos);
    const [adjunto] = correos[0]?.adjuntos ?? [];
    expect(adjunto).toMatchObject({ tipo: 'image/png', idContenido: 'codigo-qr' });
    expect(
      Buffer.from(adjunto?.contenidoBase64 ?? '', 'base64')
        .subarray(1, 4)
        .toString(),
    ).toBe('PNG');
    expect(await enviadoEn(s.id)).not.toBeNull();
    expect(prueba.lineasLog.join('')).not.toContain(s.codigoAcceso);
  });

  it('sin consentimiento o inactivo no se envía', async () => {
    const g = await gimnasio();
    for (const s of [await socio(g, { aceptaCorreo: false }), await socio(g, { activo: false })]) {
      const respuesta = await pedir('POST', `/v1/socios/${s.id}/codigo/enviar`, g.token);
      expect(respuesta.statusCode).toBe(409);
      expect(correosA(s.email)).toHaveLength(0);
    }
  });

  it('el envío a todos llega solo a quien falta, y es solo del admin', async () => {
    const g = await gimnasio();
    const falta = await socio(g);
    const yaLoTiene = await socio(g);
    const sinPermiso = await socio(g, { aceptaCorreo: false });
    const inactivo = await socio(g, { activo: false });
    await migrador.prisma.socio.update({
      where: { id: yaLoTiene.id },
      data: { codigoAccesoEnviadoEn: new Date() },
    });
    const url = '/v1/asistencia/enviar-codigos';

    expect((await pedir('POST', url, g.tokenStaff)).statusCode).toBe(403);
    const respuesta = await pedir('POST', url, g.token);
    expect(respuesta.json()).toEqual({ encolados: 1 });
    await prueba.esperarSegundoPlano();

    expect(correosA(falta.email)).toHaveLength(1);
    for (const s of [yaLoTiene, sinPermiso, inactivo]) expect(correosA(s.email)).toHaveLength(0);
    expect(await enviadoEn(falta.id)).not.toBeNull();
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_ENVIO_MASIVO },
    });
    expect(auditoria?.datos).toEqual({ encolados: 1, enviados: 1, fallidos: 0 });
  });

  it('un envío que falla no queda marcado como enviado', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });

    await pedir('POST', '/v1/asistencia/enviar-codigos', g.token);
    await prueba.esperarSegundoPlano();

    expect(await enviadoEn(s.id)).toBeNull();
  });

  it('el correo de bienvenida lleva el QR', async () => {
    const g = await gimnasio();
    const plan = await crearPlan(migrador.prisma, g.id);
    const email = `nuevo.${randomUUID()}@example.com`;
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/socios',
      headers: conToken(g.token),
      payload: {
        rut: rutFicticio(),
        nombre: 'Camila',
        apellido: 'Rojas',
        telefono: '+56912345678',
        email,
        fechaNacimiento: null,
        aceptaWhatsapp: false,
        aceptaCorreo: true,
        membresia: { planId: plan.id, inicio: hoyEnChile() },
      },
    });
    expect(respuesta.statusCode).toBe(201);
    await prueba.esperarSegundoPlano();

    expect(correosA(email)[0]?.adjuntos).toHaveLength(1);
    expect(correosA(email)[0]?.html).toContain('cid:codigo-qr');
    expect(await enviadoEn(respuesta.json<{ socio: { id: string } }>().socio.id)).not.toBeNull();
  });
});
