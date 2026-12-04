import { CODIGOS_ERROR, esquemaRut, esquemaTelefono } from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { enContexto } from '../../../src/lib/db/index.js';
import { noAutenticado } from '../../../src/lib/errores.js';
import { contextoDe, identidadDe } from '../../../src/plugins/autenticacion.js';
import { requierePermiso } from '../../../src/plugins/permisos.js';
import type { ProveedorZod } from '../../../src/plugins/zod.js';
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
import { crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Rutas de prueba que existen solo en este archivo y usan los plugins reales
 * (autenticación, contexto de gimnasio, permisos). Demuestran que el gimnasio sale
 * siempre del token, nunca del body, la URL ni la query, y que los roles se respetan.
 * En el Sprint 1B estos mismos casos se repiten sobre los endpoints reales.
 */
function registrarRutasDePrueba(
  base: FastifyInstance,
  prisma: Parameters<typeof enContexto>[0],
): void {
  const app = base.withTypeProvider<ProveedorZod>();

  app.post(
    '/v1/prueba/socios',
    {
      preHandler: requierePermiso('socios.gestionar'),
      schema: {
        body: z.strictObject({
          rut: esquemaRut,
          nombre: z.string().min(1),
          apellido: z.string().min(1),
          telefono: esquemaTelefono,
        }),
      },
    },
    async (request, reply) => {
      const identidad = identidadDe(request);
      const gimnasioId = identidad.gimnasioId;
      if (gimnasioId === null) throw noAutenticado();
      const socio = await enContexto(prisma, contextoDe(identidad), (tx) =>
        tx.socio.create({ data: { ...request.body, gimnasioId } }),
      );
      return reply.status(201).send({ id: socio.id, gimnasioId: socio.gimnasioId });
    },
  );

  app.get(
    '/v1/prueba/socios',
    {
      preHandler: requierePermiso('socios.gestionar'),
      schema: { querystring: z.strictObject({}) },
    },
    async (request) => {
      const socios = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
        tx.socio.findMany({ select: { gimnasioId: true } }),
      );
      return { gimnasios: [...new Set(socios.map((s) => s.gimnasioId))] };
    },
  );

  app.get(
    '/v1/prueba/socios/:id',
    {
      preHandler: requierePermiso('socios.gestionar'),
      schema: { params: z.strictObject({ id: z.uuid() }) },
    },
    async (request, reply) => {
      const socio = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
        tx.socio.findUnique({ where: { id: request.params.id } }),
      );
      if (socio === null) {
        return reply.status(404).send({
          error: { codigo: CODIGOS_ERROR.NO_ENCONTRADO, mensaje: 'No encontramos lo que buscas.' },
        });
      }
      return { id: socio.id };
    },
  );

  app.get('/v1/prueba/planes/gestion', { preHandler: requierePermiso('planes.gestionar') }, () => ({
    ok: true,
  }));
  app.get('/v1/prueba/planes', { preHandler: requierePermiso('planes.ver') }, () => ({ ok: true }));
  app.get('/v1/prueba/gimnasios', { preHandler: requierePermiso('gimnasios.gestionar') }, () => ({
    ok: true,
  }));
}

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let tokenA: string;
let gimnasioA: string;
let gimnasioB: string;
let socioB: string;
let tokenStaff: string;
let tokenSuperadmin: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba((app) => {
    registrarRutasDePrueba(app, bdApp.prisma);
  });

  const a = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const b = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  gimnasioA = a.gimnasio.id;
  gimnasioB = b.gimnasio.id;
  socioB = (await crearSocio(migrador.prisma, gimnasioB)).id;
  await crearSocio(migrador.prisma, gimnasioA);
  tokenA = accessTokenDe(await login(prueba.app, a.usuario.email));

  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasioA, rol: 'entrenador' });
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  const hash = await hashearPassword(PASSWORD_DE_PRUEBA);
  await migrador.prisma.usuario.updateMany({
    where: { id: { in: [staff.id, superadmin.id] } },
    data: { passwordHash: hash },
  });
  tokenStaff = accessTokenDe(await login(prueba.app, staff.email));
  tokenSuperadmin = accessTokenDe(await login(prueba.app, superadmin.email));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

const datosSocio = () => ({
  rut: rutFicticio(),
  nombre: 'Socia',
  apellido: 'De Prueba',
  telefono: '9 1234 5678',
});

describe('el gimnasio sale del token, nunca de la solicitud', () => {
  it('un socio creado sin indicar gimnasio queda en el gimnasio del token', async () => {
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/prueba/socios',
      headers: conToken(tokenA),
      payload: datosSocio(),
    });
    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json()).toMatchObject({ gimnasioId: gimnasioA });
  });

  it('enviar el gimnasio de otro en el body se rechaza y no crea nada', async () => {
    const antes = await migrador.prisma.socio.count({ where: { gimnasioId: gimnasioB } });
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/prueba/socios',
      headers: conToken(tokenA),
      payload: { ...datosSocio(), gimnasioId: gimnasioB },
    });
    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.VALIDACION } });
    expect(await migrador.prisma.socio.count({ where: { gimnasioId: gimnasioB } })).toBe(antes);
  });

  it('enviar el gimnasio de otro en la query se rechaza', async () => {
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/prueba/socios?gimnasioId=${gimnasioB}`,
      headers: conToken(tokenA),
    });
    expect(respuesta.statusCode).toBe(400);
  });

  it('el listado solo trae datos del gimnasio del token', async () => {
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: '/v1/prueba/socios',
      headers: conToken(tokenA),
    });
    expect(respuesta.json()).toEqual({ gimnasios: [gimnasioA] });
  });

  it('pedir por URL un socio de otro gimnasio responde 404', async () => {
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: `/v1/prueba/socios/${socioB}`,
      headers: conToken(tokenA),
    });
    expect(respuesta.statusCode).toBe(404);
  });
});

describe('permisos por rol (CLAUDE.md, sección 7)', () => {
  const pedir = (url: string, token: string) =>
    prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

  it('entrenador puede ver planes pero no gestionarlos', async () => {
    expect((await pedir('/v1/prueba/planes', tokenStaff)).statusCode).toBe(200);
    const gestion = await pedir('/v1/prueba/planes/gestion', tokenStaff);
    expect(gestion.statusCode).toBe(403);
    expect(gestion.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.PROHIBIDO } });
  });

  it('admin gestiona planes pero no gimnasios', async () => {
    expect((await pedir('/v1/prueba/planes/gestion', tokenA)).statusCode).toBe(200);
    expect((await pedir('/v1/prueba/gimnasios', tokenA)).statusCode).toBe(403);
  });

  it('el superadmin gestiona gimnasios, pero no opera datos de un gimnasio sin contexto explícito', async () => {
    expect((await pedir('/v1/prueba/gimnasios', tokenSuperadmin)).statusCode).toBe(200);
    expect((await pedir('/v1/prueba/socios', tokenSuperadmin)).statusCode).toBe(403);
  });

  it('sin token, las rutas protegidas responden 401 antes de evaluar permisos', async () => {
    const respuesta = await prueba.app.inject({ method: 'GET', url: '/v1/prueba/planes' });
    expect(respuesta.statusCode).toBe(401);
  });
});
