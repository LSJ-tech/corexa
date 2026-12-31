import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type SocioDetalle,
} from '@corexa/shared';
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
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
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

const dia = (dias: number) => sumarDias(hoyEnChile(), dias);

/** Gimnasio con un socio cuyo plan vence en `vence` días. */
async function escenario(vence = 20) {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: { inicio: fechaADate(dia(vence - 30)), vencimiento: fechaADate(dia(vence)) },
  });
  return {
    gimnasio,
    socio,
    membresia,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const enviar = (url: string, token: string, payload: object = {}) =>
  prueba.app.inject({ method: 'POST', url, headers: conToken(token), payload });

const congelar = (e: Escenario, datos: object = {}, token = e.token) =>
  enviar(`/v1/socios/${e.socio.id}/congelar`, token, {
    desde: hoyEnChile(),
    motivo: 'Lesión',
    ...datos,
  });
const reactivar = (e: Escenario, token = e.token) =>
  enviar(`/v1/socios/${e.socio.id}/reactivar`, token);

const guardada = (e: Escenario) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: e.membresia.id } });
const socioDe = (respuesta: Awaited<ReturnType<typeof enviar>>) =>
  respuesta.json<{ socio: SocioDetalle }>().socio;

describe('congelar y reactivar una membresía', () => {
  it('queda congelada con fecha y motivo, y audita', async () => {
    const e = await escenario();
    const respuesta = await congelar(e);

    expect(respuesta.statusCode).toBe(200);
    expect(socioDe(respuesta)).toMatchObject({
      estadoCobranza: 'congelado',
      membresia: { estado: 'congelada', congelamiento: { desde: hoyEnChile(), motivo: 'Lesión' } },
    });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.MEMBRESIA_CONGELAR },
    });
    expect(auditoria?.entidadId).toBe(e.membresia.id);
  });

  it('al reactivar, el vencimiento se corre los días congelados', async () => {
    const e = await escenario(20);
    await congelar(e, { desde: dia(-7) });
    expect((await guardada(e)).reactivadaEl).toBeNull();

    const respuesta = await reactivar(e);

    expect(respuesta.statusCode).toBe(200);
    expect(socioDe(respuesta)).toMatchObject({
      vencimiento: dia(27),
      membresia: { estado: 'activa', congelamiento: null },
    });
    expect((await guardada(e)).reactivadaEl).toEqual(fechaADate(hoyEnChile()));
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.MEMBRESIA_REACTIVAR },
    });
    expect(auditoria?.datos).toMatchObject({
      dias: 7,
      vencimiento: { antes: dia(20), despues: dia(27) },
    });
  });

  it('congelado y reactivado el mismo día no cambia nada', async () => {
    const e = await escenario(20);
    await congelar(e);
    await reactivar(e);
    expect(dateAFecha((await guardada(e)).vencimiento)).toBe(dia(20));
  });

  it('mientras está congelada no se registran pagos', async () => {
    const e = await escenario();
    await congelar(e);
    const pago = await enviar(`/v1/socios/${e.socio.id}/pagos`, e.token, {
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: hoyEnChile(),
    });
    expect(pago.statusCode).toBe(409);
    expect(await migrador.prisma.pago.count({ where: { membresiaId: e.membresia.id } })).toBe(0);
  });

  it('a un vencido no se le congela sin su vencimiento, ni desde el futuro o antes de que partiera', async () => {
    const vencido = await escenario(-2);
    expect((await congelar(vencido, {}, vencido.token)).statusCode).toBe(400);
    const e = await escenario(20);
    expect((await congelar(e, { desde: dia(1) })).statusCode).toBe(400);
    expect((await congelar(e, { desde: dia(-11) })).statusCode).toBe(400);
    expect((await congelar(e, { motivo: ' ' })).statusCode).toBe(400);
    expect((await guardada(e)).estado).toBe('activa');
  });

  it('no se congela dos veces ni se reactiva lo que no está congelado', async () => {
    const e = await escenario();
    expect((await reactivar(e)).statusCode).toBe(409);
    await congelar(e);
    expect((await congelar(e)).statusCode).toBe(409);
  });

  it('solo el admin, y solo en su gimnasio', async () => {
    const e = await escenario();
    const otro = await escenario();
    expect((await congelar(e, {}, e.tokenStaff)).statusCode).toBe(403);
    expect((await reactivar(e, e.tokenStaff)).statusCode).toBe(403);
    expect((await congelar(otro, {}, e.token)).statusCode).toBe(404);
  });
});
