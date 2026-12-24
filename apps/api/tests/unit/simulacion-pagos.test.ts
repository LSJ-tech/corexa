import { hoyEnChile } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { construirApp } from '../../src/app.js';
import { cargarConfig } from '../../src/config/env.js';
import type { ClienteBD } from '../../src/lib/db/index.js';
import { ProveedorPagosFake } from '../../src/modules/cobro-en-linea/fake.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../apoyo/config.js';

/** La ruta de los E2E para que el socio "pague" en el proveedor simulado. */
const RUTA = '/v1/pruebas/pagos/aprobar';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** La app completa con un proveedor simulado. La base no se toca: la ruta no la usa. */
async function crearApp(env: Record<string, string>) {
  const proveedor = new ProveedorPagosFake();
  await proveedor.crearPreferencia('token-de-prueba', {
    referencia: 'cobro-de-prueba',
    titulo: 'Mensualidad',
    monto: 25_000,
    expiraEn: new Date(Date.now() + 60_000),
    urlAviso: 'http://localhost:4000/aviso',
    urlVuelta: 'http://localhost:3000/pagar/codigo/resultado',
  });
  app = await construirApp({
    config: cargarConfig({ ...CONFIG_MINIMA, LOG_LEVEL: 'silent', ...env }),
    prisma: {} as ClienteBD,
    proveedorPagos: proveedor,
  });
  return { app, proveedor };
}

const aprobar = (servidor: FastifyInstance, preferenciaId: string) =>
  servidor.inject({ method: 'POST', url: RUTA, payload: { preferenciaId } });

describe('ruta de simulación de pagos (solo E2E)', () => {
  it('con NODE_ENV=test y PAGOS_MODO=fake aprueba el pago de la preferencia', async () => {
    const { app: servidor, proveedor } = await crearApp({ NODE_ENV: 'test' });

    const respuesta = await aprobar(servidor, 'pref-1');

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({
      referencia: 'cobro-de-prueba',
      urlVuelta: 'http://localhost:3000/pagar/codigo/resultado',
    });
    await expect(proveedor.buscarPorReferencia('token', 'cobro-de-prueba')).resolves.toMatchObject([
      { estado: 'aprobado', monto: 25_000 },
    ]);
  });

  it('una preferencia desconocida responde 404 y no aprueba nada', async () => {
    const { app: servidor, proveedor } = await crearApp({ NODE_ENV: 'test' });

    expect((await aprobar(servidor, 'pref-999')).statusCode).toBe(404);
    await expect(proveedor.buscarPorReferencia('token', 'cobro-de-prueba')).resolves.toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ['development', { NODE_ENV: 'development' }],
    ['development con PAGOS_MODO=fake', { NODE_ENV: 'development', PAGOS_MODO: 'fake' }],
    ['test con PAGOS_MODO=apagado', { NODE_ENV: 'test', PAGOS_MODO: 'apagado' }],
    ['production apagado', { NODE_ENV: 'production' }],
    [
      'production real',
      {
        NODE_ENV: 'production',
        PAGOS_MODO: 'real',
        MP_CLIENT_ID: 'id-de-prueba',
        MP_CLIENT_SECRET: 'secreto-de-prueba',
        MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA,
        API_URL: 'https://api.example.com',
      },
    ],
  ])('en %s no existe (404)', async (_caso, env) => {
    const { app: servidor, proveedor } = await crearApp(env);

    expect((await aprobar(servidor, 'pref-1')).statusCode).toBe(404);
    await expect(proveedor.buscarPorReferencia('token', 'cobro-de-prueba')).resolves.toEqual([]);
  });
});

describe('ruta de simulación de suscripciones (solo E2E)', () => {
  const RUTA_SUSCRIPCION = '/v1/pruebas/suscripciones/autorizar';
  const autorizar = (servidor: FastifyInstance, suscripcionId: string) =>
    servidor.inject({ method: 'POST', url: RUTA_SUSCRIPCION, payload: { suscripcionId } });

  /** Una suscripción pendiente en el proveedor simulado. */
  async function conSuscripcion(env: Record<string, string>) {
    const hecho = await crearApp(env);
    const creada = await hecho.proveedor.crearSuscripcion('token-de-prueba', {
      referencia: 'corexa-sus-prueba',
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: hoyEnChile(),
      correoPagador: 'socio@ejemplo.cl',
      urlAviso: 'http://localhost:4000/aviso',
      urlVuelta: 'http://localhost:3000/pagar/codigo/automatico',
    });
    return { ...hecho, id: creada.suscripcionId };
  }

  it('con NODE_ENV=test y PAGOS_MODO=fake autoriza la suscripción y dice a dónde vuelve el socio', async () => {
    const { app: servidor, proveedor, id } = await conSuscripcion({ NODE_ENV: 'test' });

    const respuesta = await autorizar(servidor, id);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({
      urlVuelta: 'http://localhost:3000/pagar/codigo/automatico',
    });
    expect(proveedor.suscripciones.get(id)?.estado).toBe('activa');
  });

  it('una suscripción desconocida responde 404', async () => {
    const { app: servidor } = await conSuscripcion({ NODE_ENV: 'test' });
    expect((await autorizar(servidor, 'susc-999')).statusCode).toBe(404);
  });

  it('fuera de las pruebas no existe (404) y no autoriza nada', async () => {
    const { app: servidor, proveedor, id } = await conSuscripcion({ NODE_ENV: 'development' });
    expect((await autorizar(servidor, id)).statusCode).toBe(404);
    expect(proveedor.suscripciones.get(id)?.estado).toBe('pendiente');
  });
});

describe('ruta de simulación de cargos de suscripción (solo E2E)', () => {
  const RUTA_COBRAR = '/v1/pruebas/suscripciones/cobrar';
  const cobrar = (servidor: FastifyInstance, suscripcionId: string) =>
    servidor.inject({ method: 'POST', url: RUTA_COBRAR, payload: { suscripcionId } });

  async function conSuscripcion(env: Record<string, string>) {
    const hecho = await crearApp(env);
    const creada = await hecho.proveedor.crearSuscripcion('token-de-prueba', {
      referencia: 'corexa-sus-prueba',
      titulo: 'Mensualidad',
      monto: 25_000,
      periodoMeses: 1,
      inicio: hoyEnChile(),
      correoPagador: 'socio@ejemplo.cl',
      urlAviso: 'http://localhost:4000/aviso',
      urlVuelta: 'http://localhost:3000/pagar/codigo/automatico',
    });
    return { ...hecho, id: creada.suscripcionId };
  }

  it('con NODE_ENV=test y PAGOS_MODO=fake deja un cargo aprobado y devuelve su id', async () => {
    const { app: servidor, proveedor, id } = await conSuscripcion({ NODE_ENV: 'test' });

    const respuesta = await cobrar(servidor, id);

    expect(respuesta.statusCode).toBe(200);
    const { cargoId } = respuesta.json<{ cargoId: string }>();
    await expect(proveedor.consultarCargo('token', cargoId)).resolves.toMatchObject({
      estado: 'aprobado',
      monto: 25_000,
      suscripcionId: id,
    });
  });

  it('una suscripción desconocida responde 404 y no cobra nada', async () => {
    const { app: servidor, proveedor, id } = await conSuscripcion({ NODE_ENV: 'test' });

    expect((await cobrar(servidor, 'susc-999')).statusCode).toBe(404);
    await expect(proveedor.buscarCargos('token', id)).resolves.toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ['development', { NODE_ENV: 'development' }],
    ['development con PAGOS_MODO=fake', { NODE_ENV: 'development', PAGOS_MODO: 'fake' }],
    ['test con PAGOS_MODO=apagado', { NODE_ENV: 'test', PAGOS_MODO: 'apagado' }],
    ['production apagado', { NODE_ENV: 'production' }],
  ])('en %s no existe (404) y no cobra nada', async (_caso, env) => {
    const { app: servidor, proveedor, id } = await conSuscripcion(env);

    expect((await cobrar(servidor, id)).statusCode).toBe(404);
    await expect(proveedor.buscarCargos('token', id)).resolves.toEqual([]);
  });
});
