import {
  hoyEnChile,
  mismoDiaDelMesAnterior,
  primerDiaDelMes,
  sumarDias,
  sumarMeses,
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
import { crearGimnasio, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { fechaADate } from '@corexa/shared';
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

async function tokenDe(email: string) {
  return accessTokenDe(await login(prueba.app, email));
}

async function resumen(token: string): Promise<ResumenDashboard> {
  const respuesta = await prueba.app.inject({
    method: 'GET',
    url: '/v1/dashboard',
    headers: conToken(token),
  });
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<ResumenDashboard>();
}

/** Gimnasio con admin, staff y un plan de $20.000. */
async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma);
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  await migrador.prisma.plan.update({ where: { id: plan.id }, data: { precio: 20_000 } });
  return { gimnasio, admin, staff, plan };
}

async function socioConVencimiento(
  gimnasioId: string,
  planId: string,
  creadoPorId: string,
  diasParaVencer: number,
) {
  const socio = await crearSocio(migrador.prisma, gimnasioId);
  const vencimiento = sumarDias(hoyEnChile(), diasParaVencer);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId,
      socioId: socio.id,
      planId,
      creadoPorId,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
    },
  });
  return { socio, membresia };
}

async function pago(
  gimnasioId: string,
  membresiaId: string,
  registradoPorId: string,
  datos: { monto: number; fecha: string; medio?: 'efectivo' | 'tarjeta'; anulado?: boolean },
) {
  await migrador.prisma.pago.create({
    data: {
      gimnasioId,
      membresiaId,
      registradoPorId,
      monto: datos.monto,
      medio: datos.medio ?? 'efectivo',
      fechaPago: fechaADate(datos.fecha as ReturnType<typeof hoyEnChile>),
      vencimientoAnterior: fechaADate(hoyEnChile()),
      vencimientoNuevo: fechaADate(sumarDias(hoyEnChile(), 30)),
      ...(datos.anulado === true
        ? {
            anulado: true,
            anuladoEn: new Date(),
            anuladoPorId: registradoPorId,
            motivoAnulacion: 'prueba de anulación',
          }
        : {}),
    },
  });
}

describe('dashboard ejecutivo', () => {
  it('suma ingresos del mes sin anulados y compara con el mismo período anterior', async () => {
    const { gimnasio, admin, plan } = await escenario();
    const { membresia } = await socioConVencimiento(gimnasio.id, plan.id, admin.id, 20);
    const hoy = hoyEnChile();
    const anterior = mismoDiaDelMesAnterior(hoy);
    const crear = (datos: Parameters<typeof pago>[3]) =>
      pago(gimnasio.id, membresia.id, admin.id, datos);

    await crear({ monto: 20_000, fecha: hoy });
    await crear({ monto: 5_000, fecha: primerDiaDelMes(hoy), medio: 'tarjeta' });
    await crear({ monto: 99_000, fecha: hoy, anulado: true });
    await crear({ monto: 10_000, fecha: primerDiaDelMes(anterior) });
    // Del mes anterior pero después del mismo día: no entra en la comparación.
    const despues = sumarDias(anterior, 1);
    const entraAlMes = despues < primerDiaDelMes(hoy);
    if (entraAlMes) await crear({ monto: 7_000, fecha: despues });
    await crear({ monto: 3_000, fecha: sumarMeses(hoy, -5) });
    await crear({ monto: 1_000, fecha: sumarDias(sumarMeses(hoy, -5), -1) });

    const { finanzas } = await resumen(await tokenDe(admin.email));

    expect(finanzas?.ingresosMes).toBe(25_000);
    expect(finanzas?.ingresosMismoPeriodoAnterior).toBe(10_000);
    expect(finanzas?.variacion).toBe(150);
    expect(finanzas?.porMedio).toEqual({
      efectivo: 20_000,
      tarjeta: 5_000,
      transferencia: 0,
      link: 0,
    });
    expect(finanzas?.meses.map((m) => m.mes)).toEqual(
      [-5, -4, -3, -2, -1, 0].map((n) => sumarMeses(hoy, n)),
    );
    expect(finanzas?.meses[0]?.monto).toBe(3_000);
    expect(finanzas?.meses[4]?.monto).toBe(10_000 + (entraAlMes ? 7_000 : 0));
    expect(finanzas?.meses[5]?.monto).toBe(25_000);
  });

  it('cuenta renovaciones pendientes, próximos vencimientos, nuevos y morosos antiguos', async () => {
    const { gimnasio, admin, plan } = await escenario();
    const crear = (dias: number) => socioConVencimiento(gimnasio.id, plan.id, admin.id, dias);
    await crear(0);
    await crear(7);
    await crear(8);
    await crear(-2); // vencido
    await crear(-40); // moroso antiguo
    const inactivo = await crear(-40);
    await migrador.prisma.socio.update({
      where: { id: inactivo.socio.id },
      data: { activo: false },
    });

    // Solo cuenta quien ingresó al gimnasio este mes, no quien se registró en el sistema.
    await migrador.prisma.socio.update({
      where: { id: inactivo.socio.id },
      data: { fechaIngreso: fechaADate(hoyEnChile()) },
    });

    const datos = await resumen(await tokenDe(admin.email));

    expect(datos.renovacionesPendientes).toEqual({ socios: 2, monto: 40_000 });
    expect(datos.vencenEnSieteDias.socios).toBe(2);
    expect(datos.vencenEnSieteDias.monto).toBe(40_000);
    expect(datos.vencenEnSieteDias.proximos.map((p) => p.vencimiento)).toEqual([
      hoyEnChile(),
      sumarDias(hoyEnChile(), 7),
    ]);
    expect(datos.alertas.morososAntiguos).toBe(1);
    expect(datos.sociosNuevosMes).toBe(1);
    expect(datos.sociosInactivos).toBe(1);
  });

  it('el entrenador no ve el dinero, y un gimnasio no ve lo de otro', async () => {
    const { gimnasio, admin, staff, plan } = await escenario();
    const { membresia } = await socioConVencimiento(gimnasio.id, plan.id, admin.id, 3);
    await pago(gimnasio.id, membresia.id, admin.id, { monto: 20_000, fecha: hoyEnChile() });

    const deStaff = await resumen(await tokenDe(staff.email));
    expect(deStaff.finanzas).toBeNull();
    expect(deStaff.vencenEnSieteDias.socios).toBe(1);

    const otro = await escenario();
    await crearGimnasio(migrador.prisma);
    const deOtro = await resumen(await tokenDe(otro.admin.email));
    expect(deOtro.finanzas?.ingresosMes).toBe(0);
    expect(deOtro.finanzas?.variacion).toBeNull();
    expect(deOtro.sociosActivos).toBe(0);
    expect(deOtro.vencenEnSieteDias.proximos).toEqual([]);
  });
});
