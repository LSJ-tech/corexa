import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import { MENSAJE_PLAN_CON_HISTORIAL } from '../../../src/modules/planes/servicio.js';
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
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

/** Eliminar un plan que nunca tuvo membresías: DELETE /v1/planes/:id (admin y staff, no entrenador). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const passwordHash = await hashearPassword(PASSWORD_DE_PRUEBA);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: gimnasio.id,
    rol: 'entrenador',
  });
  await migrador.prisma.usuario.updateMany({
    where: { id: { in: [staff.id, entrenador.id] } },
    data: { passwordHash },
  });
  const token = async (email: string) => accessTokenDe(await login(prueba.app, email));
  return {
    gimnasio,
    admin,
    entrenador,
    tokenAdmin: await token(admin.email),
    tokenStaff: await token(staff.email),
    tokenEntrenador: await token(entrenador.email),
    planSinUso: await crearPlan(migrador.prisma, gimnasio.id),
  };
}

const eliminar = (id: string, token: string) =>
  prueba.app.inject({ method: 'DELETE', url: `/v1/planes/${id}`, headers: conToken(token) });
const existe = (id: string) => migrador.prisma.plan.count({ where: { id } });

describe('DELETE /v1/planes/:id', () => {
  it('el admin elimina un plan sin membresías: 204 y desaparece de GET /v1/planes', async () => {
    const e = await escenario();

    const r = await eliminar(e.planSinUso.id, e.tokenAdmin);

    expect(r.statusCode).toBe(204);
    expect(await existe(e.planSinUso.id)).toBe(0);
    const lista = await prueba.app.inject({
      method: 'GET',
      url: '/v1/planes',
      headers: conToken(e.tokenAdmin),
    });
    const ids = lista.json<{ planes: { id: string }[] }>().planes.map((p) => p.id);
    expect(ids).not.toContain(e.planSinUso.id);
  });

  it('el staff también puede eliminarlo: 204', async () => {
    const e = await escenario();

    const r = await eliminar(e.planSinUso.id, e.tokenStaff);

    expect(r.statusCode).toBe(204);
    expect(await existe(e.planSinUso.id)).toBe(0);
  });

  it('el entrenador recibe 403 y el plan sigue', async () => {
    const e = await escenario();

    const r = await eliminar(e.planSinUso.id, e.tokenEntrenador);

    expect(r.statusCode).toBe(403);
    expect(await existe(e.planSinUso.id)).toBe(1);
  });

  it('con una membresía responde 409 con MENSAJE_PLAN_CON_HISTORIAL y el plan sigue', async () => {
    const e = await escenario();
    const socio = await crearSocio(migrador.prisma, e.gimnasio.id);
    await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: socio.id,
      planId: e.planSinUso.id,
      creadoPorId: e.admin.id,
    });

    const r = await eliminar(e.planSinUso.id, e.tokenAdmin);

    expect(r.statusCode).toBe(409);
    expect(r.body).toContain(MENSAJE_PLAN_CON_HISTORIAL);
    expect(await existe(e.planSinUso.id)).toBe(1);
  });

  it('eliminar dos veces: la segunda da 404', async () => {
    const e = await escenario();

    const primera = await eliminar(e.planSinUso.id, e.tokenAdmin);
    const segunda = await eliminar(e.planSinUso.id, e.tokenAdmin);

    expect(primera.statusCode).toBe(204);
    expect(segunda.statusCode).toBe(404);
  });

  it('una solicitud pendiente editar_plan sobre el plan eliminado se cierra como no_aplicable al aprobarla', async () => {
    const e = await escenario();
    const pedido = await prueba.app.inject({
      method: 'POST',
      url: '/v1/solicitudes',
      headers: conToken(e.tokenEntrenador),
      payload: {
        tipo: 'editar_plan',
        planId: e.planSinUso.id,
        plan: {
          nombre: e.planSinUso.nombre,
          precio: e.planSinUso.precio + 1_000,
          duracionDias: e.planSinUso.duracionDias,
          activo: true,
        },
        motivo: 'Subió el costo',
      },
    });
    expect(pedido.statusCode).toBe(201);
    const id = pedido.json<{ solicitud: { id: string } }>().solicitud.id;
    expect((await eliminar(e.planSinUso.id, e.tokenAdmin)).statusCode).toBe(204);

    const r = await prueba.app.inject({
      method: 'POST',
      url: `/v1/solicitudes/${id}/resolver`,
      headers: conToken(e.tokenAdmin),
      payload: { decision: 'aprobar' },
    });

    expect(r.statusCode).toBe(200);
    const fila = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({ where: { id } });
    expect(fila.estado).toBe('no_aplicable');
    expect(fila.resultado).toBe('No encontramos ese plan.');
  });
});
