import { hoyEnChile, sumarDias, ultimoNacimientoMayor } from '@corexa/shared';
import { expect } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearUsuarioConPassword,
  ipNueva,
  login,
  type AppDePrueba,
} from './app.js';
import type { ConexionBD } from '../../src/lib/db/index.js';
import { crearPlan, rutFicticio } from './fabricas.js';

/** Un menor de 18, sea cual sea el día en que corra la prueba. */
export const NACIMIENTO_MENOR = sumarDias(ultimoNacimientoMayor(hoyEnChile()), 800);

let numero = 0;
/** Cada escenario usa su propio correo: el cupo diario es por destino. */
export function correoNuevo(): string {
  numero += 1;
  return `adulto-${String(process.pid)}-${String(numero)}@example.com`;
}

/** Lo que usan las pruebas de la autorización del adulto, sobre una app y su base. */
export function apoyoAutorizaciones(migrador: ConexionBD, prueba: () => AppDePrueba) {
  const origen = () => prueba().config.CORS_ORIGINS[0] ?? '';

  async function gimnasio(nombre?: string) {
    const { gimnasio: creado, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
      rol: 'admin',
    });
    const actual = await migrador.prisma.gimnasio.update({
      where: { id: creado.id },
      data: { actualizarDatos: true, ...(nombre === undefined ? {} : { nombre }) },
    });
    const token = accessTokenDe(await login(prueba().app, admin.email));
    const respuesta = await prueba().app.inject({
      method: 'POST',
      url: '/v1/datos-socio/codigo',
      headers: conToken(token),
    });
    return {
      id: creado.id,
      nombre: actual.nombre,
      adminId: admin.id,
      token,
      codigo: respuesta.json<{ codigo: { codigo: string } }>().codigo.codigo,
      plan: await crearPlan(migrador.prisma, creado.id),
    };
  }
  type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

  /** Lo que manda el formulario de un menor. */
  function datosDeMenor(cambios: Record<string, unknown> = {}) {
    return {
      rut: rutFicticio(),
      nombre: 'juanito',
      apellido: 'zamorano',
      fechaNacimiento: NACIMIENTO_MENOR,
      telefono: '+56911112222',
      adulto: { nombre: 'rosalinda quiroga', relacion: 'mama', correo: correoNuevo() },
      ...cambios,
    };
  }

  function enviar(g: Gimnasio, cuerpo: Record<string, unknown>) {
    return prueba().app.inject({
      method: 'POST',
      url: `/v1/mis-datos/${g.codigo}`,
      remoteAddress: ipNueva(),
      headers: { origin: origen() },
      payload: cuerpo,
    });
  }

  const envioDe = (g: Gimnasio, rut: string) =>
    migrador.prisma.envioDatos.findUnique({
      where: { gimnasioId_rut: { gimnasioId: g.id, rut } },
    });

  /** Envía los datos de un menor, espera el correo y devuelve lo que quedó guardado. */
  async function pedido(g: Gimnasio, cambios: Record<string, unknown> = {}) {
    const cuerpo = datosDeMenor(cambios);
    const respuesta = await enviar(g, cuerpo);
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    await prueba().esperarSegundoPlano();
    const envio = await envioDe(g, cuerpo.rut);
    if (envio === null) throw new Error('No se guardó el envío.');
    const peticion = await migrador.prisma.autorizacion.findUnique({
      where: { envioId: envio.id },
    });
    if (peticion === null) throw new Error('No se guardó la petición.');
    return { cuerpo, envio, peticion };
  }

  function firmar(
    ruta: string,
    cuerpo?: Record<string, unknown>,
    ip = ipNueva(),
    desde = origen(),
  ) {
    return prueba().app.inject({
      method: cuerpo === undefined ? 'GET' : 'POST',
      url: `/v1/firmar/${ruta}`,
      remoteAddress: ip,
      headers: { origin: desde },
      ...(cuerpo === undefined ? {} : { payload: cuerpo }),
    });
  }

  const autorizacionDe = (rut: string, cambios: Record<string, unknown> = {}) => ({
    rut,
    decision: 'autorizar',
    nombre: 'rosalinda quiroga',
    rutAdulto: '11.111.111-1',
    relacion: 'mama',
    mayorDeEdad: true,
    aceptaCorreo: true,
    aceptaWhatsapp: true,
    ...cambios,
  });

  /** El adulto autoriza con su enlace. */
  async function autorizado(
    p: { envio: { rut: string }; peticion: { codigo: string } },
    cambios: Record<string, unknown> = {},
  ) {
    const respuesta = await firmar(
      `${p.peticion.codigo}/responder`,
      autorizacionDe(p.envio.rut, cambios),
    );
    expect(respuesta.json(), respuesta.body).toMatchObject({ tipo: 'autorizada' });
    await prueba().esperarSegundoPlano();
  }

  function panel(g: Gimnasio, method: 'GET' | 'POST' | 'DELETE', url: string, cuerpo?: object) {
    return prueba().app.inject({
      method,
      url,
      remoteAddress: ipNueva(),
      headers: conToken(g.token),
      ...(cuerpo === undefined ? {} : { payload: cuerpo }),
    });
  }

  return {
    gimnasio,
    datosDeMenor,
    enviar,
    envioDe,
    pedido,
    firmar,
    autorizacionDe,
    autorizado,
    panel,
    origen,
  };
}
