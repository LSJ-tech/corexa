import { CODIGOS_ERROR } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { construirAppBase } from '../../src/app.js';
import { cargarConfig } from '../../src/config/env.js';
import { ErrorApp } from '../../src/lib/errores.js';
import { CONFIG_MINIMA } from '../apoyo/config.js';

let app: FastifyInstance | undefined;
const lineasLog: string[] = [];

async function crearApp(nodeEnv: 'test' | 'production' = 'test'): Promise<FastifyInstance> {
  lineasLog.length = 0;
  app = await construirAppBase({
    config: cargarConfig({ ...CONFIG_MINIMA, NODE_ENV: nodeEnv, LOG_LEVEL: 'info' }),
    destinoLogs: { write: (linea) => lineasLog.push(linea) },
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /salud', () => {
  it('responde 200 sin autenticación', async () => {
    const respuesta = await (await crearApp()).inject({ method: 'GET', url: '/salud' });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ estado: 'ok' });
  });
});

describe('manejo de errores', () => {
  it('responde 404 con la forma estándar para rutas inexistentes', async () => {
    const respuesta = await (await crearApp()).inject({ method: 'GET', url: '/no-existe' });

    expect(respuesta.statusCode).toBe(404);
    expect(respuesta.json()).toEqual({
      error: { codigo: CODIGOS_ERROR.NO_ENCONTRADO, mensaje: expect.any(String) as string },
    });
  });

  it('responde los ErrorApp con su estado, código y mensaje', async () => {
    const servidor = await crearApp();
    servidor.get('/prueba/conflicto', () => {
      throw new ErrorApp(409, CODIGOS_ERROR.CONFLICTO, 'Ya existe un socio con ese RUT.');
    });

    const respuesta = await servidor.inject({ method: 'GET', url: '/prueba/conflicto' });

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json()).toEqual({
      error: { codigo: CODIGOS_ERROR.CONFLICTO, mensaje: 'Ya existe un socio con ese RUT.' },
    });
  });

  it('no expone el mensaje ni el stack de un error inesperado, pero sí lo registra', async () => {
    const servidor = await crearApp('production');
    servidor.get('/prueba/falla', () => {
      throw new Error('detalle interno: conexión a 10.0.0.5 rechazada');
    });

    const respuesta = await servidor.inject({ method: 'GET', url: '/prueba/falla' });

    expect(respuesta.statusCode).toBe(500);
    expect(respuesta.json()).toEqual({
      error: { codigo: CODIGOS_ERROR.ERROR_INTERNO, mensaje: expect.any(String) as string },
    });
    expect(respuesta.body).not.toContain('detalle interno');
    expect(respuesta.body).not.toContain('at ');
    expect(lineasLog.join('')).toContain('detalle interno');
  });

  it('responde 400 con la forma estándar si el JSON viene mal formado', async () => {
    const servidor = await crearApp();
    servidor.post('/prueba/eco', (request, reply) => reply.send(request.body));

    const respuesta = await servidor.inject({
      method: 'POST',
      url: '/prueba/eco',
      headers: { 'content-type': 'application/json' },
      payload: '{"nombre": ',
    });

    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toEqual({
      error: { codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA, mensaje: expect.any(String) as string },
    });
  });
});

describe('logs', () => {
  it('no registran el header Authorization ni las cookies', async () => {
    const servidor = await crearApp();

    await servidor.inject({
      method: 'GET',
      url: '/salud',
      headers: {
        authorization: 'Bearer token-secreto-de-prueba',
        cookie: 'corexa_rt=refresh-secreto-de-prueba',
      },
    });

    const logs = lineasLog.join('');
    expect(logs).toContain('/salud');
    expect(logs).not.toContain('token-secreto-de-prueba');
    expect(logs).not.toContain('refresh-secreto-de-prueba');
  });
});

describe('aviso de mensajería al arrancar', () => {
  const REAL = {
    CORREO_MODO: 'real',
    RESEND_API_KEY: 're_clave_de_prueba',
    CORREO_REMITENTE: 'COREXA Gym <avisos@example.com>',
  };

  async function avisosDe(env: Record<string, string>): Promise<string[]> {
    lineasLog.length = 0;
    app = await construirAppBase({
      config: cargarConfig({ ...CONFIG_MINIMA, LOG_LEVEL: 'warn', ...env }),
      destinoLogs: { write: (linea) => lineasLog.push(linea) },
    });
    return lineasLog.map((linea) => (JSON.parse(linea) as { msg: string }).msg);
  }

  it('en producción con el correo simulado avisa que no sale nada', async () => {
    const avisos = await avisosDe({ NODE_ENV: 'production', CORREO_MODO: '' });

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain('CORREO_MODO=fake');
  });

  it('en producción con correo real y sin CORREO_SOLO_A avisa que no hay protección', async () => {
    const avisos = await avisosDe({ NODE_ENV: 'production', ...REAL });

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain('CORREO_SOLO_A');
  });

  it('con CORREO_SOLO_A no avisa, y ninguna dirección llega a los logs', async () => {
    const avisos = await avisosDe({
      NODE_ENV: 'production',
      ...REAL,
      CORREO_SOLO_A: 'duenio@example.com',
    });

    expect(avisos).toEqual([]);
    expect(lineasLog.join('')).not.toContain('@example.com');
  });

  it('fuera de producción el correo simulado no se advierte', async () => {
    await expect(avisosDe({ NODE_ENV: 'development' })).resolves.toEqual([]);
  });
});
