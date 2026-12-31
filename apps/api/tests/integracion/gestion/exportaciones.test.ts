import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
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

/** Gimnasio con un socio inactivo de nombre con forma de fórmula y un pago anulado. */
async function escenario() {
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
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: { nombre: '=1+1', activo: false },
  });
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
  });
  await migrador.prisma.pago.create({
    data: {
      gimnasioId: gimnasio.id,
      membresiaId: membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: admin.id,
      vencimientoAnterior: membresia.vencimiento,
      vencimientoNuevo: fechaADate(sumarDias(dateAFecha(membresia.vencimiento), 30)),
      anulado: true,
      motivoAnulacion: 'Error de digitación',
      anuladoPorId: admin.id,
      anuladoEn: new Date(),
    },
  });
  return { gimnasio, admin, staff, socio };
}

const exportar = async (email: string) =>
  prueba.app.inject({
    method: 'GET',
    url: '/v1/exportaciones/socios',
    headers: conToken(accessTokenDe(await login(prueba.app, email))),
  });

describe('exportación de socios y pagos', () => {
  it('entrega solo los datos del gimnasio, con inactivos y anulados, y queda auditada', async () => {
    const propio = await escenario();
    const ajeno = await escenario();

    const respuesta = await exportar(propio.admin.email);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers['content-type']).toContain('spreadsheetml');
    const hojas = await readXlsxFile(respuesta.rawPayload);
    expect(hojas.map((h) => h.sheet)).toEqual(['Socios', 'Pagos']);
    const [socios, pagos] = hojas.map((h) => h.data);
    expect(socios).toHaveLength(2);
    expect(socios?.[1]?.slice(0, 2)).toEqual([expect.any(String), '=1+1']);
    expect(socios?.[1]).toContain('No');
    expect(pagos).toHaveLength(2);
    expect(pagos?.[1]).toContain(25_000);
    expect(pagos?.[1]).toContain('Error de digitación');
    expect(JSON.stringify(hojas)).not.toContain(ajeno.socio.rut);

    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { gimnasioId: propio.gimnasio.id, accion: ACCIONES_AUDITORIA.EXPORTACION_SOCIOS },
    });
    expect(auditoria?.datos).toEqual({ socios: 1, pagos: 1 });
  });

  it('el Excel de pagos dice "Pago en línea" cuando nadie registró el pago', async () => {
    const e = await escenario();
    const membresia = await migrador.prisma.membresia.findFirstOrThrow({
      where: { socioId: e.socio.id },
    });
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: e.gimnasio.id,
        membresiaId: membresia.id,
        monto: 30_000,
        medio: 'link',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: null,
        vencimientoAnterior: membresia.vencimiento,
        vencimientoNuevo: fechaADate(sumarDias(dateAFecha(membresia.vencimiento), 30)),
      },
    });

    const respuesta = await exportar(e.admin.email);

    expect(respuesta.statusCode).toBe(200);
    const [, hojaPagos] = await readXlsxFile(respuesta.rawPayload);
    const columna = hojaPagos?.data[0]?.indexOf('Registrado por') ?? -1;
    expect(columna).toBeGreaterThan(-1);
    const fila = hojaPagos?.data.find((f) => f.includes(30_000));
    expect(fila?.[columna]).toBe('Pago en línea');
    // El pago anulado del escenario sigue mostrando a quien lo registró.
    const registrado = hojaPagos?.data.find((f) => f.includes(25_000));
    expect(registrado?.[columna]).toBe(e.admin.nombre);
  });

  it('el entrenador no puede exportar', async () => {
    const { staff } = await escenario();
    expect((await exportar(staff.email)).statusCode).toBe(403);
  });
});

describe('exportación de asistencia', () => {
  const URL_DICIEMBRE = '/v1/exportaciones/asistencia?desde=2026-12-01&hasta=2026-12-31';
  const pedirAsistencia = async (email: string) =>
    prueba.app.inject({
      method: 'GET',
      url: URL_DICIEMBRE,
      headers: conToken(accessTokenDe(await login(prueba.app, email))),
    });

  it('suma el plan del momento como última columna, sin mover las demás', async () => {
    const { gimnasio, admin, socio } = await escenario();
    const membresia = await migrador.prisma.membresia.findFirstOrThrow({
      where: { socioId: socio.id },
      include: { plan: true },
    });
    const anterior = await crearPlan(migrador.prisma, gimnasio.id);
    const ingreso = (dia: string, datos: { planId?: string; membresiaId?: string }) =>
      migrador.prisma.asistencia.create({
        data: {
          gimnasioId: gimnasio.id,
          socioId: socio.id,
          registradoEn: new Date(`2026-12-${dia}T15:00:00Z`),
          fecha: fechaADate(`2026-12-${dia}` as FechaISO),
          origen: 'recepcion',
          registradoPorId: admin.id,
          estadoCobranza: 'al_dia',
          ...datos,
        },
      });
    // Con otro plan guardado, con el de su membresía y sin ninguno.
    await ingreso('01', { membresiaId: membresia.id, planId: anterior.id });
    await ingreso('02', { membresiaId: membresia.id });
    await ingreso('03', {});

    const respuesta = await pedirAsistencia(admin.email);

    expect(respuesta.statusCode).toBe(200);
    const [hoja] = await readXlsxFile(respuesta.rawPayload);
    expect(hoja?.data[0]).toEqual([
      'Fecha',
      'Hora',
      'RUT',
      'Nombre',
      'Apellido',
      'Origen',
      'Estado',
      'Alerta',
      'Plan',
    ]);
    expect(hoja?.data.slice(1).map((f) => f[8])).toEqual([
      anterior.nombre,
      membresia.plan.nombre,
      null,
    ]);
  });

  it('el entrenador no puede exportar la asistencia', async () => {
    const { staff } = await escenario();
    expect((await pedirAsistencia(staff.email)).statusCode).toBe(403);
  });
});
