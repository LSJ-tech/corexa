import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construirAppBase } from '../../src/app.js';
import { cargarConfig } from '../../src/config/env.js';
import { urlParaRegistro } from '../../src/lib/logger.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';

const UUID = '0190f4a1-1111-7222-8333-944455556666';
const CODIGO = 'codigo-secreto-de-prueba';

let app: FastifyInstance;
const lineasLog: string[] = [];

beforeEach(async () => {
  lineasLog.length = 0;
  app = await construirAppBase({
    config: cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'test', LOG_LEVEL: 'info' }),
    destinoLogs: { write: (linea) => lineasLog.push(linea) },
  });
  const responder = () => ({ ok: true });
  app.get('/prueba/buscar', responder);
  app.get('/prueba/pagar/:codigo', responder);
  app.get('/prueba/socios/:id', responder);
  app.get('/prueba/socios/:id/enlaces/:codigo', responder);
  await app.register(
    (instancia, _opciones, listo) => {
      instancia.get('/cartel/:codigo', responder);
      listo();
    },
    { prefix: '/v1/asistencia' },
  );
  await app.register(
    (instancia, _opciones, listo) => {
      instancia.get('/:codigo', responder);
      listo();
    },
    { prefix: '/v1/carnet' },
  );
});

afterEach(async () => {
  await app.close();
});

/** La dirección que quedó registrada al entrar la solicitud. */
async function urlRegistrada(url: string): Promise<string | undefined> {
  await app.inject({ method: 'GET', url });
  return lineasLog
    .map((linea) => JSON.parse(linea) as { msg: string; req?: { url?: string } })
    .find((linea) => linea.msg === 'incoming request')?.req?.url;
}

describe('la dirección en los registros', () => {
  it('no lleva el texto buscado', async () => {
    await expect(urlRegistrada('/prueba/buscar?q=Ana+Perez%2012.345.678-5')).resolves.toBe(
      '/prueba/buscar',
    );
    // El RUT completo: "345" solo puede salir por azar en la hora o en la duración.
    expect(lineasLog.join('')).not.toMatch(/Ana|Perez|12\.345\.678|q=/);
  });

  it('muestra el nombre del parámetro en vez del código', async () => {
    await expect(urlRegistrada(`/prueba/pagar/${CODIGO}`)).resolves.toBe('/prueba/pagar/:codigo');
    expect(lineasLog.join('')).not.toContain(CODIGO);
  });

  it('conserva un UUID, que sirve para diagnosticar', async () => {
    await expect(urlRegistrada(`/prueba/socios/${UUID}`)).resolves.toBe(`/prueba/socios/${UUID}`);
  });

  it('mezcla UUID y código, sin la consulta', async () => {
    await expect(
      urlRegistrada(`/prueba/socios/${UUID}/enlaces/${CODIGO}?q=texto-buscado`),
    ).resolves.toBe(`/prueba/socios/${UUID}/enlaces/:codigo`);
    expect(lineasLog.join('')).not.toMatch(/codigo-secreto|texto-buscado/);
  });

  it('funciona con las rutas registradas con prefijo', async () => {
    await expect(urlRegistrada(`/v1/asistencia/cartel/${CODIGO}`)).resolves.toBe(
      '/v1/asistencia/cartel/:codigo',
    );
    expect(lineasLog.join('')).not.toContain(CODIGO);
  });

  it('el código del carnet no queda registrado', async () => {
    await expect(urlRegistrada(`/v1/carnet/${CODIGO}`)).resolves.toBe('/v1/carnet/:codigo');
    expect(lineasLog.join('')).not.toContain(CODIGO);
  });

  it('una dirección sin ruta conocida no se registra', async () => {
    await expect(urlRegistrada(`/prueba/pagr/${CODIGO}?q=texto-buscado`)).resolves.toBe(
      'desconocida',
    );
    expect(lineasLog.join('')).not.toMatch(/codigo-secreto|texto-buscado|pagr/);
  });

  it('no falla con una solicitud incompleta', () => {
    expect(urlParaRegistro({})).toBe('desconocida');
    expect(urlParaRegistro({ routeOptions: { url: undefined } })).toBe('desconocida');
    expect(urlParaRegistro({ routeOptions: { url: '/pagar/:codigo' } })).toBe('/pagar/:codigo');
    expect(urlParaRegistro({ routeOptions: { url: '/pagar/:codigo' }, params: null })).toBe(
      '/pagar/:codigo',
    );
  });
});
