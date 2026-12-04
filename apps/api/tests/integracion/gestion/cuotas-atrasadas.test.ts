import {
  ACCIONES_AUDITORIA,
  calcularNuevoVencimiento,
  diaDe,
  fechaADate,
  hoyEnChile,
  periodosAdeudados,
  sumarDias,
  type FechaISO,
  type Plan,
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
import { rutFicticio } from '../../apoyo/fabricas.js';

/** Meses atrasados que se cobran (docs/superpowers/specs/2026-12-04-cuotas-atrasadas.md). */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = () => hoyEnChile();
const PRECIO = 25_000;
const ESPECIAL = 20_000;

async function gimnasio() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const token = accessTokenDe(await login(prueba.app, usuario.email));
  const pedir = (method: 'GET' | 'POST', url: string, payload?: object) =>
    prueba.app.inject({
      method,
      url: `/v1${url}`,
      headers: conToken(token),
      ...(payload === undefined ? {} : { payload }),
    });
  return { id: gimnasio.id, pedir };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

let numero = 0;
async function crearPlanMensual(g: Gimnasio): Promise<Plan> {
  numero += 1;
  const respuesta = await g.pedir('POST', '/planes', {
    nombre: `Mensual ${numero}`,
    precio: PRECIO,
    duracionDias: 999,
    duracionMeses: 1,
  });
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ plan: Plan }>().plan;
}

/** Un socio con un plan mensual cuyo vencimiento fue hace `diasAtras` días. */
async function socioAtrasado(g: Gimnasio, diasAtras: number, conEspecial = false) {
  const plan = await crearPlanMensual(g);
  const inscripcion = await g.pedir('POST', '/socios', {
    rut: rutFicticio(),
    nombre: 'Camila',
    apellido: 'Rojas',
    telefono: '+56912345678',
    email: null,
    fechaNacimiento: null,
    aceptaWhatsapp: false,
    aceptaCorreo: false,
    membresia: { planId: plan.id, inicio: hoy() },
  });
  expect(inscripcion.statusCode).toBe(201);
  const socioId = inscripcion.json<{ socio: SocioDetalle }>().socio.id;
  const membresia = await migrador.prisma.membresia.findFirstOrThrow({
    where: { socioId, estado: { not: 'terminada' } },
  });
  const vencimiento = sumarDias(hoy(), -diasAtras);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
      diaPago: diaDe(vencimiento),
      ...(conEspecial ? { precioEspecial: ESPECIAL, motivoPrecioEspecial: 'Convenio' } : {}),
    },
  });
  return { socioId, membresiaId: membresia.id, vencimiento, plan };
}

/** Los meses que debe hoy y el vencimiento que quedaría pagándolos. */
function cuentas(vencimiento: FechaISO, plan: Plan, periodos?: number) {
  const diaPago = diaDe(vencimiento);
  const adeudados = periodosAdeudados({ vencimiento, hoy: hoy(), plan, diaPago });
  const nuevo = calcularNuevoVencimiento({
    vencimiento,
    fechaPago: hoy(),
    plan,
    diaPago,
    periodos: periodos ?? adeudados,
  });
  return { adeudados, nuevo };
}

const pagar = (g: Gimnasio, socioId: string, extra: object) =>
  g.pedir('POST', `/socios/${socioId}/pagos`, {
    monto: PRECIO,
    medio: 'efectivo',
    fechaPago: hoy(),
    referencia: null,
    confirmarPagoRepetido: true,
    ...extra,
  });

const ficha = async (g: Gimnasio, socioId: string) =>
  (await g.pedir('GET', `/socios/${socioId}`)).json<{ socio: SocioDetalle }>().socio;

const guardado = (membresiaId: string) =>
  migrador.prisma.membresia.findUniqueOrThrow({ where: { id: membresiaId } });

describe('un moroso con meses atrasados', () => {
  it('ve cuántos meses debe y el total a precio normal, sin su precio especial', async () => {
    const g = await gimnasio();
    const { socioId, vencimiento, plan } = await socioAtrasado(g, 100, true);
    const { adeudados } = cuentas(vencimiento, plan);
    expect(adeudados).toBeGreaterThanOrEqual(3);

    const socio = await ficha(g, socioId);

    expect(socio.estadoCobranza).toBe('moroso');
    expect(socio.mesesAdeudados).toBe(adeudados);
    expect(socio.precioRenovacion).toBe(adeudados * PRECIO);
    expect(socio.membresia?.deuda).toEqual({
      periodos: adeudados,
      precioPorPeriodo: PRECIO,
      total: adeudados * PRECIO,
    });
  });

  it('paga todos los meses en un pago: queda al día y pierde el precio especial', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 100, true);
    const { adeudados, nuevo } = cuentas(vencimiento, plan);

    const respuesta = await pagar(g, socioId, {
      monto: adeudados * PRECIO,
      periodos: adeudados,
      vencimientoEsperado: nuevo,
    });

    expect(respuesta.statusCode).toBe(201);
    const pago = respuesta.json<{ pago: { id: string; vencimientoNuevo: string } }>().pago;
    expect(pago.vencimientoNuevo).toBe(nuevo);
    const despues = await guardado(membresiaId);
    expect(despues.vencimiento.toISOString().slice(0, 10)).toBe(nuevo);
    expect(despues.precioEspecial).toBeNull();
    expect(despues.motivoPrecioEspecial).toBeNull();
    expect(['al_dia', 'por_vencer']).toContain((await ficha(g, socioId)).estadoCobranza);
    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { accion: ACCIONES_AUDITORIA.PAGO_REGISTRAR, entidadId: pago.id },
    });
    expect(auditoria.datos).toMatchObject({
      periodos: adeudados,
      precioEspecial: { antes: ESPECIAL, despues: null },
    });
  });

  it('un pago parcial lo deja atrasado por el resto, contando desde su vencimiento', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 100);
    const { nuevo } = cuentas(vencimiento, plan, 1);

    const respuesta = await pagar(g, socioId, { periodos: 1, vencimientoEsperado: nuevo });

    expect(respuesta.statusCode).toBe(201);
    expect((await guardado(membresiaId)).vencimiento.toISOString().slice(0, 10)).toBe(nuevo);
    const socio = await ficha(g, socioId);
    expect(['vencido', 'moroso']).toContain(socio.estadoCobranza);
    expect(socio.mesesAdeudados).toBeGreaterThanOrEqual(2);
  });

  it('no puede pagar más meses de los que debe', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 100);
    const { adeudados } = cuentas(vencimiento, plan);

    const respuesta = await pagar(g, socioId, {
      periodos: adeudados + 1,
      vencimientoEsperado: cuentas(vencimiento, plan, adeudados + 1).nuevo,
    });

    expect(respuesta.statusCode).toBe(400);
    expect(JSON.stringify(respuesta.json())).toContain('periodos');
    expect((await guardado(membresiaId)).vencimiento.toISOString().slice(0, 10)).toBe(vencimiento);
  });

  it('un panel que vio otra fecha no registra nada', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 100);
    const { adeudados } = cuentas(vencimiento, plan);

    // La regla anterior contaba desde la fecha del pago.
    const respuesta = await pagar(g, socioId, {
      periodos: adeudados,
      vencimientoEsperado: sumarDias(hoy(), 30),
    });

    expect(respuesta.statusCode).toBe(409);
    expect((await guardado(membresiaId)).vencimiento.toISOString().slice(0, 10)).toBe(vencimiento);
  });

  it('al anular un pago de varios meses vuelve al vencimiento anterior', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 100);
    const { adeudados, nuevo } = cuentas(vencimiento, plan);
    const pago = (
      await pagar(g, socioId, {
        monto: adeudados * PRECIO,
        periodos: adeudados,
        vencimientoEsperado: nuevo,
      })
    ).json<{ pago: { id: string } }>().pago;

    const anulado = await g.pedir('POST', `/pagos/${pago.id}/anular`, {
      motivo: 'Error de prueba',
    });

    expect(anulado.statusCode).toBe(200);
    expect((await guardado(membresiaId)).vencimiento.toISOString().slice(0, 10)).toBe(vencimiento);
  });
});

describe('quien todavía no es moroso', () => {
  it('un vencido que paga conserva su precio especial y paga un solo periodo', async () => {
    const g = await gimnasio();
    const { socioId, membresiaId, vencimiento, plan } = await socioAtrasado(g, 1, true);
    const { adeudados, nuevo } = cuentas(vencimiento, plan);
    expect(adeudados).toBe(1);

    const socio = await ficha(g, socioId);
    expect(socio.estadoCobranza).toBe('vencido');
    expect(socio.membresia?.deuda).toEqual({
      periodos: 1,
      precioPorPeriodo: ESPECIAL,
      total: ESPECIAL,
    });
    const respuesta = await pagar(g, socioId, {
      monto: ESPECIAL,
      periodos: 1,
      vencimientoEsperado: nuevo,
    });

    expect(respuesta.statusCode).toBe(201);
    expect((await guardado(membresiaId)).precioEspecial).toBe(ESPECIAL);
  });

  it('uno que está al día solo puede pagar un periodo', async () => {
    const g = await gimnasio();
    const { socioId } = await socioAtrasado(g, -10);

    const respuesta = await pagar(g, socioId, { periodos: 2 });

    expect(respuesta.statusCode).toBe(400);
  });
});

describe('Morosos', () => {
  it('muestra los meses y el monto que debe cada uno, y los suma por tramo', async () => {
    const g = await gimnasio();
    const { vencimiento, plan } = await socioAtrasado(g, 100, true);
    const { adeudados } = cuentas(vencimiento, plan);

    const respuesta = await g.pedir('GET', '/morosos');

    expect(respuesta.statusCode).toBe(200);
    const lista = respuesta.json<{
      morosos: { mesesAdeudados: number; montoAdeudado: number }[];
      resumen: { todos: { socios: number; monto: number }; mas30: { monto: number } };
    }>();
    expect(lista.morosos).toHaveLength(1);
    expect(lista.morosos[0]).toMatchObject({
      mesesAdeudados: adeudados,
      montoAdeudado: adeudados * PRECIO,
    });
    expect(lista.resumen.todos).toEqual({ socios: 1, monto: adeudados * PRECIO });
    expect(lista.resumen.mas30.monto).toBe(adeudados * PRECIO);
  });
});
