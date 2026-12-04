import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type ListaMorosos,
  type ResumenDashboard,
  type SocioDetalle,
} from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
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

/** Gimnasio con plan de $25.000 y un socio moroso. */
async function escenario(diasAtraso = 30) {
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
  const vence = sumarDias(hoyEnChile(), -diasAtraso);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: { inicio: fechaADate(sumarDias(vence, -30)), vencimiento: fechaADate(vence) },
  });
  return {
    gimnasio,
    socio,
    membresia,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

const pedir = (
  metodo: 'GET' | 'PUT' | 'DELETE' | 'POST',
  url: string,
  token: string,
  payload?: object,
) =>
  prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload ? { payload } : {}),
  });

const url = (socioId: string) => `/v1/socios/${socioId}/precio-especial`;
const convenio = { monto: 20_000, motivo: 'Convenio municipalidad' };

describe('precio especial de un socio', () => {
  it('reemplaza al precio del plan en la ficha, morosos, dashboard, lista y Excel', async () => {
    // Vencido (todavía en los días de gracia): un moroso ya no conserva el precio especial.
    const e = await escenario(3);

    const respuesta = await pedir('PUT', url(e.socio.id), e.token, convenio);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio).toMatchObject({
      precioRenovacion: 20_000,
      membresia: { precioEspecial: convenio, plan: { precio: 25_000 } },
    });
    const panel = (await pedir('GET', '/v1/dashboard', e.token)).json<ResumenDashboard>();
    expect(panel.renovacionesPendientes).toEqual({ socios: 1, monto: 20_000 });
    const lista = await pedir('GET', '/v1/socios', e.tokenStaff);
    expect(lista.json()).toMatchObject({ socios: [{ precioRenovacion: 20_000 }] });
    const excel = await pedir('GET', '/v1/exportaciones/socios', e.token);
    const [socios] = await readXlsxFile(excel.rawPayload);
    expect(socios?.data[1]).toEqual(expect.arrayContaining([20_000, 'Convenio municipalidad']));

    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.PRECIO_ESPECIAL },
    });
    expect(auditoria?.datos).toEqual({ antes: null, despues: convenio });
  });

  it('un moroso debe el precio del plan, no su precio especial', async () => {
    const e = await escenario(30);
    await pedir('PUT', url(e.socio.id), e.token, convenio);

    const ficha = await pedir('GET', `/v1/socios/${e.socio.id}`, e.token);
    const morosos = (await pedir('GET', '/v1/morosos', e.tokenStaff)).json<ListaMorosos>();

    expect(ficha.json()).toMatchObject({ socio: { precioRenovacion: 25_000 } });
    expect(morosos.morosos[0]).toMatchObject({ mesesAdeudados: 1, montoAdeudado: 25_000 });
  });

  it('se mantiene al registrar un pago y se puede quitar', async () => {
    const e = await escenario(3);
    await pedir('PUT', url(e.socio.id), e.token, convenio);
    const pago = await pedir('POST', `/v1/socios/${e.socio.id}/pagos`, e.tokenStaff, {
      monto: 20_000,
      medio: 'efectivo',
      fechaPago: hoyEnChile(),
    });
    expect(pago.json()).toMatchObject({ socio: { precioRenovacion: 20_000 } });

    const quitado = await pedir('DELETE', url(e.socio.id), e.token);
    expect(quitado.statusCode).toBe(200);
    expect(quitado.json<{ socio: SocioDetalle }>().socio).toMatchObject({
      precioRenovacion: 25_000,
      membresia: { precioEspecial: null },
    });
  });

  it('si el plan sube de precio, el especial no cambia', async () => {
    const e = await escenario(3);
    await pedir('PUT', url(e.socio.id), e.token, convenio);
    await migrador.prisma.plan.update({
      where: { id: e.membresia.planId },
      data: { precio: 30_000 },
    });
    const ficha = await pedir('GET', `/v1/socios/${e.socio.id}`, e.token);
    expect(ficha.json()).toMatchObject({ socio: { precioRenovacion: 20_000 } });
  });

  it('solo el admin lo cambia, solo en su gimnasio y con datos válidos', async () => {
    const e = await escenario();
    const otro = await escenario();
    expect((await pedir('PUT', url(e.socio.id), e.tokenStaff, convenio)).statusCode).toBe(403);
    expect((await pedir('DELETE', url(e.socio.id), e.tokenStaff)).statusCode).toBe(403);
    expect((await pedir('PUT', url(otro.socio.id), e.token, convenio)).statusCode).toBe(404);
    for (const malo of [
      { monto: 0, motivo: 'x' },
      { monto: 20_000, motivo: '  ' },
    ]) {
      expect((await pedir('PUT', url(e.socio.id), e.token, malo)).statusCode).toBe(400);
    }
    const sinPlan = await crearSocio(migrador.prisma, e.gimnasio.id);
    expect((await pedir('PUT', url(sinPlan.id), e.token, convenio)).statusCode).toBe(409);
  });
});
