import { randomUUID } from 'node:crypto';
import {
  diaDe,
  fechaADate,
  formatearFecha,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type SocioDetalle,
} from '@corexa/shared';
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
import { crearPlan, rutFicticio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;
let gimnasioId: string;
let planPorDias: { id: string; nombre: string; duracionDias: number };
let planPorMes: { id: string };

const PRIMER_PAGO = { monto: 25_000, medio: 'efectivo', referencia: null };

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const admin = await crearUsuarioConPassword(migrador.prisma);
  gimnasioId = admin.gimnasio.id;
  planPorDias = await crearPlan(migrador.prisma, gimnasioId);
  planPorMes = await migrador.prisma.plan.create({
    data: {
      gimnasioId,
      nombre: 'Mensual',
      precio: 25_000,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  token = accessTokenDe(await login(prueba.app, admin.usuario.email));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function inscribir(
  membresia: { planId: string; inicio: string; primerPago?: object },
  cambios: { rut?: string; email?: string | null } = {},
) {
  const email = cambios.email === undefined ? null : cambios.email;
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/socios',
    headers: conToken(token),
    payload: {
      rut: cambios.rut ?? rutFicticio(),
      nombre: 'Claudio',
      apellido: 'Bahamondes',
      telefono: '+56912345678',
      email,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: email !== null,
      membresia,
    },
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
}

const pagosDe = (socioId: string) =>
  migrador.prisma.pago.findMany({ where: { membresia: { socioId } } });

describe('alta de un socio con su primer pago', () => {
  it('en un plan por días registra el pago y deja un solo periodo', async () => {
    const hoy = hoyEnChile();
    const respuesta = await inscribir({
      planId: planPorDias.id,
      inicio: hoy,
      primerPago: PRIMER_PAGO,
    });

    expect(respuesta.statusCode).toBe(201);
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();
    const vence = sumarDias(hoy, planPorDias.duracionDias);
    expect(socio.membresia?.vencimiento).toBe(vence);
    const pagos = await pagosDe(socio.id);
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({
      monto: 25_000,
      medio: 'efectivo',
      referencia: null,
      anulado: false,
    });
    expect(pagos[0]?.fechaPago).toEqual(fechaADate(hoy));
    expect(pagos[0]?.vencimientoAnterior).toEqual(fechaADate(hoy));
    expect(pagos[0]?.vencimientoNuevo).toEqual(fechaADate(vence));
  });

  it('en un plan por meses vence a un mes de la fecha de inicio, no a dos', async () => {
    const hoy = hoyEnChile();
    const respuesta = await inscribir({
      planId: planPorMes.id,
      inicio: hoy,
      primerPago: PRIMER_PAGO,
    });

    expect(respuesta.statusCode).toBe(201);
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();
    const vence = sumarMesesConDia(hoy, 1, diaDe(hoy));
    expect(socio.membresia).toMatchObject({ vencimiento: vence, diaPago: diaDe(hoy) });
    expect(await pagosDe(socio.id)).toHaveLength(1);
  });

  it('anota el pago en la auditoría y deja el aviso de pago recibido', async () => {
    const respuesta = await inscribir({
      planId: planPorDias.id,
      inicio: hoyEnChile(),
      primerPago: PRIMER_PAGO,
    });
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();

    const [pago] = await pagosDe(socio.id);
    const auditoria = await migrador.prisma.auditoria.count({
      where: { gimnasioId, accion: 'pago.registrar', entidadId: pago?.id },
    });
    expect(auditoria).toBe(1);
    const avisos = await migrador.prisma.recordatorio.count({
      where: { gimnasioId, tipo: 'pago_recibido', membresia: { socioId: socio.id } },
    });
    expect(avisos).toBe(1);
  });

  it('el ingreso se refleja en el Dashboard y en el historial de pagos del socio', async () => {
    const ingresosDelMes = async () => {
      const respuesta = await prueba.app.inject({
        method: 'GET',
        url: '/v1/dashboard',
        headers: conToken(token),
      });
      return respuesta.json<{ finanzas: { ingresosMes: number } }>().finanzas.ingresosMes;
    };
    const antes = await ingresosDelMes();

    const respuesta = await inscribir({
      planId: planPorDias.id,
      inicio: hoyEnChile(),
      primerPago: PRIMER_PAGO,
    });
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();

    expect(await ingresosDelMes()).toBe(antes + PRIMER_PAGO.monto);
    const historial = await prueba.app.inject({
      method: 'GET',
      url: `/v1/socios/${socio.id}/pagos`,
      headers: conToken(token),
    });
    const { pagos, idAnulable } = historial.json<{
      pagos: { monto: number; medio: string; anulado: boolean }[];
      idAnulable: string | null;
    }>();
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({ monto: 25_000, medio: 'efectivo', anulado: false });
    // Es un pago como cualquier otro: se puede anular si se registró por error.
    expect(idAnulable).not.toBeNull();
  });

  it('sin primer pago el periodo se da por pagado y no se anota ningún pago', async () => {
    const hoy = hoyEnChile();
    const respuesta = await inscribir({ planId: planPorDias.id, inicio: hoy });

    expect(respuesta.statusCode).toBe(201);
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();
    expect(socio.membresia?.vencimiento).toBe(sumarDias(hoy, planPorDias.duracionDias));
    expect(await pagosDe(socio.id)).toHaveLength(0);
  });

  it('la bienvenida muestra el vencimiento después del pago', async () => {
    const email = `socio.${randomUUID()}@example.com`;
    const hoy = hoyEnChile();
    await inscribir({ planId: planPorDias.id, inicio: hoy, primerPago: PRIMER_PAGO }, { email });

    const correo = prueba.canales.correo.correos.find((c) => c.destino === email);
    expect(correo?.texto).toContain(
      `vigente hasta el ${formatearFecha(sumarDias(hoy, planPorDias.duracionDias))}`,
    );
  });

  it('un RUT repetido no deja ningún pago a medias', async () => {
    const rut = rutFicticio();
    const primero = await inscribir({ planId: planPorDias.id, inicio: hoyEnChile() }, { rut });
    expect(primero.statusCode).toBe(201);
    const antes = await migrador.prisma.pago.count({ where: { gimnasioId } });

    const repetido = await inscribir(
      { planId: planPorDias.id, inicio: hoyEnChile(), primerPago: PRIMER_PAGO },
      { rut },
    );

    expect(repetido.statusCode).toBe(409);
    expect(await migrador.prisma.pago.count({ where: { gimnasioId } })).toBe(antes);
  });
});
