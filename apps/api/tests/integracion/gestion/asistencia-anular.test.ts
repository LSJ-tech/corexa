import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type HistorialAsistencia,
  type IngresosDeHoy,
  type ReporteAsistencia,
  type ResumenDashboard,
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
import { crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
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

async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const ingreso = (dias = 0) =>
    migrador.prisma.asistencia.create({
      data: {
        gimnasioId: gimnasio.id,
        socioId: socio.id,
        registradoEn: new Date(Date.now() + dias * 86_400_000),
        fecha: fechaADate(sumarDias(hoyEnChile(), dias)),
        origen: 'recepcion',
        registradoPorId: admin.id,
        estadoCobranza: 'moroso',
        alerta: 'con_deuda',
      },
    });
  return {
    gimnasio,
    socio,
    ingreso,
    token: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

const anular = (id: string, token: string, motivo = 'Marcó otra persona') =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/asistencias/${id}/anular`,
    headers: conToken(token),
    payload: { motivo },
  });

const ver = async <T>(url: string, token: string) =>
  (await prueba.app.inject({ method: 'GET', url, headers: conToken(token) })).json<T>();

describe('anular un ingreso', () => {
  it('no se borra, queda auditado y deja de contar', async () => {
    const e = await escenario();
    const { id } = await e.ingreso();

    const respuesta = await anular(id, e.token);

    expect(respuesta.statusCode).toBe(200);
    expect(await migrador.prisma.asistencia.findUnique({ where: { id } })).toMatchObject({
      motivoAnulacion: 'Marcó otra persona',
    });
    expect((await ver<IngresosDeHoy>('/v1/asistencia/hoy', e.token)).ingresos).toEqual([]);
    const reporte = await ver<ReporteAsistencia>('/v1/asistencia/reportes', e.token);
    expect(reporte.porDia.reduce((suma, d) => suma + d.ingresos, 0)).toBe(0);
    expect(reporte.frecuencia.socios).toEqual([]);
    expect(reporte.conAlerta).toEqual([]);
    const panel = await ver<ResumenDashboard>('/v1/dashboard', e.token);
    expect(panel.asistencia).toEqual({ hoy: null, conDeudaHoy: 0 });
    const historial = await ver<HistorialAsistencia>(
      `/v1/socios/${e.socio.id}/asistencias`,
      e.token,
    );
    expect(historial).toMatchObject({ esteMes: 0, ultimos: [{ id, anulada: true }] });
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: e.gimnasio.id, accion: ACCIONES_AUDITORIA.ASISTENCIA_ANULAR },
    });
    expect(auditoria?.entidadId).toBe(id);
  });

  it('anulado el ingreso, el socio puede volver a marcar de inmediato', async () => {
    const e = await escenario();
    const registrar = () =>
      prueba.app.inject({
        method: 'POST',
        url: `/v1/socios/${e.socio.id}/asistencias`,
        headers: conToken(e.token),
        payload: {},
      });
    const primero = await registrar();
    await anular(primero.json<{ asistencia: { id: string } }>().asistencia.id, e.token);
    expect((await registrar()).statusCode).toBe(201);
  });

  it('recepción solo los de hoy; el admin cualquiera', async () => {
    const e = await escenario();
    const ayer = await e.ingreso(-1);
    expect((await anular(ayer.id, e.tokenStaff)).statusCode).toBe(403);
    expect((await anular(ayer.id, e.token)).statusCode).toBe(200);
    const deHoy = await e.ingreso();
    expect((await anular(deHoy.id, e.tokenStaff)).statusCode).toBe(200);
  });

  it('una sola vez, con motivo y solo en su gimnasio', async () => {
    const e = await escenario();
    const otro = await escenario();
    const { id } = await e.ingreso();
    expect((await anular(id, e.token, '  ')).statusCode).toBe(400);
    expect((await anular(id, otro.token)).statusCode).toBe(404);
    expect((await anular(randomUUID(), e.token)).statusCode).toBe(404);
    expect((await anular(id, e.token)).statusCode).toBe(200);
    expect((await anular(id, e.token)).statusCode).toBe(409);
  });
});
