import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { construirAppBase } from '../../src/app.js';
import { cargarConfig } from '../../src/config/env.js';
import { crearLimiteDeRut } from '../../src/modules/asistencia/limite-cartel.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';

let app: FastifyInstance | undefined;

async function crearApp(extra: Record<string, string> = {}) {
  app = await construirAppBase({
    config: cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: 'test', LOG_LEVEL: 'silent', ...extra }),
  });
  app.get('/una-vez', { config: { rateLimit: { max: 1, timeWindow: '1 minute' } } }, () => 'ok');
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const pedir = (servidor: FastifyInstance, ip: string, cliente?: string) =>
  servidor.inject({
    method: 'GET',
    url: '/una-vez',
    remoteAddress: ip,
    ...(cliente === undefined ? {} : { headers: { 'cf-connecting-ip': cliente } }),
  });

describe('a quién se le cuentan los límites', () => {
  it('con la cabecera configurada, a la IP del cliente y no a la del intermediario', async () => {
    const servidor = await crearApp({ IP_CLIENTE_CABECERA: 'cf-connecting-ip' });

    expect((await pedir(servidor, '10.0.0.1', '200.0.0.1')).statusCode).toBe(200);
    // Mismo cliente por otro intermediario: ya gastó su cupo.
    expect((await pedir(servidor, '10.0.0.2', '200.0.0.1')).statusCode).toBe(429);
    // Otro cliente por el mismo intermediario: tiene el suyo.
    expect((await pedir(servidor, '10.0.0.1', '200.0.0.2')).statusCode).toBe(200);
    // Sin la cabecera se usa la IP de la conexión.
    expect((await pedir(servidor, '10.0.0.3')).statusCode).toBe(200);
  });

  it('sin configurarla, la cabecera no sirve para saltarse el límite', async () => {
    const servidor = await crearApp();

    expect((await pedir(servidor, '10.0.0.1', '200.0.0.1')).statusCode).toBe(200);
    expect((await pedir(servidor, '10.0.0.1', '200.0.0.2')).statusCode).toBe(429);
  });
});

describe('límite de RUT del cartel', () => {
  const MINUTO = 60_000;

  it('cuenta RUT distintos por IP: repetir el mismo no gasta cupo', () => {
    const permitir = crearLimiteDeRut(2);

    expect(permitir('a', '1', 0)).toBe(true);
    expect(permitir('a', '1', 1)).toBe(true);
    expect(permitir('a', '2', 2)).toBe(true);
    expect(permitir('a', '3', 3)).toBe(false);
    expect(permitir('a', '2', 4)).toBe(true);
    expect(permitir('b', '3', 5)).toBe(true);
  });

  it('el cupo vuelve a los 15 minutos', () => {
    const permitir = crearLimiteDeRut(1);

    expect(permitir('a', '1', 0)).toBe(true);
    expect(permitir('a', '2', 15 * MINUTO - 1)).toBe(false);
    expect(permitir('a', '2', 15 * MINUTO)).toBe(true);
  });
});
