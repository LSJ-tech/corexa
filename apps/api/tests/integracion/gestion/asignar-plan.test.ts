import { ACCIONES_AUDITORIA, hoyEnChile, sumarDias, type SocioDetalle } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearPlan, crearSocio } from '../../apoyo/fabricas.js';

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
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  return {
    gimnasio,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    token: accessTokenDe(await login(prueba.app, usuario.email)),
  };
}

const asignar = (socioId: string, token: string, planId: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/membresia`,
    headers: conToken(token),
    payload: { planId, inicio: hoyEnChile() },
  });

describe('asignar plan a un socio sin plan', () => {
  it('crea la membresía con su vencimiento y audita', async () => {
    const e = await escenario();
    const socio = await crearSocio(migrador.prisma, e.gimnasio.id);

    const respuesta = await asignar(socio.id, e.token, e.plan.id);

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.membresia).toMatchObject({
      vencimiento: sumarDias(hoyEnChile(), 30),
      plan: { id: e.plan.id },
    });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.MEMBRESIA_CREAR },
    });
    expect(auditoria).not.toBeNull();
  });

  it('no a quien ya tiene plan, ni con un plan o un socio de otro gimnasio', async () => {
    const e = await escenario();
    const otro = await escenario();
    const socio = await crearSocio(migrador.prisma, e.gimnasio.id);
    expect((await asignar(socio.id, e.token, otro.plan.id)).statusCode).toBe(400);
    expect((await asignar(socio.id, otro.token, otro.plan.id)).statusCode).toBe(404);
    await asignar(socio.id, e.token, e.plan.id);
    expect((await asignar(socio.id, e.token, e.plan.id)).statusCode).toBe(409);
    expect(await migrador.prisma.membresia.count({ where: { socioId: socio.id } })).toBe(1);
  });
});
