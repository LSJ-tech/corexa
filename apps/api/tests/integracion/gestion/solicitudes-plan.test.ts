import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type MiSuscripcion,
  type RespuestaSesion,
  type SolicitudPlan,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashearPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';

/**
 * El gimnasio ve la oferta del plan Pro en "Mi suscripción" y la pide. La API calcula el monto:
 * el cliente solo manda la fecha y la referencia de la transferencia.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let tokenSuperadmin: string;
let basicoId: string;
let proId: string;

const hoy = hoyEnChile();
const PRECIO_BASICO = 39_990;
const PRECIO_PRO = 59_990;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  tokenSuperadmin = accessTokenDe(
    await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  // Otros tests dejan planes Pro activos en la misma base: aquí el único es el de este archivo.
  await migrador.prisma.planComercial.updateMany({
    where: { funciones: { has: 'cobro_en_linea' } },
    data: { activo: false },
  });
  const sufijo = randomUUID().slice(0, 8);
  basicoId = (
    await migrador.prisma.planComercial.create({
      data: { nombre: `Básico ${sufijo}`, precioMensual: PRECIO_BASICO, funciones: [] },
    })
  ).id;
  proId = (
    await migrador.prisma.planComercial.create({
      data: {
        nombre: `Pro ${sufijo}`,
        precioMensual: PRECIO_PRO,
        funciones: ['cobro_en_linea'],
      },
    })
  ).id;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function conSesion(gimnasioId: string, rol: 'admin' | 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const token = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  return { usuario, token };
}

interface OpcionesGimnasio {
  planId?: string;
  precioMensual?: number;
  /** Días que le quedan pagados desde hoy (negativo: vencida); nulo: sin pagos. */
  diasPagados?: number | null;
  /** Días de prueba que le quedan; sin vigencia pagada. */
  diasDePrueba?: number;
  suspendida?: boolean;
  cancelada?: boolean;
}

/** Un gimnasio con sus tres roles y una suscripción al plan Básico (por defecto, con 15 días). */
async function gimnasioDePrueba(opciones: OpcionesGimnasio = {}) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const diasPagados = opciones.diasPagados === undefined ? 15 : opciones.diasPagados;
  await migrador.prisma.suscripcion.create({
    data: {
      gimnasioId: gimnasio.id,
      planId: opciones.planId ?? basicoId,
      precioMensual: opciones.precioMensual ?? PRECIO_BASICO,
      diaCobro: diaDe(hoy),
      pruebaHasta:
        opciones.diasDePrueba === undefined
          ? null
          : fechaADate(sumarDias(hoy, opciones.diasDePrueba)),
      vigenteHasta: diasPagados === null ? null : fechaADate(sumarDias(hoy, diasPagados)),
      suspendidaEn: opciones.suspendida === true ? new Date() : null,
      motivoSuspension: opciones.suspendida === true ? 'Prueba' : null,
      canceladaEn: opciones.cancelada === true ? new Date() : null,
      motivoCancelacion: opciones.cancelada === true ? 'Prueba' : null,
    },
  });
  return {
    gimnasio,
    admin: await conSesion(gimnasio.id, 'admin'),
    staff: await conSesion(gimnasio.id, 'staff'),
    entrenador: await conSesion(gimnasio.id, 'entrenador'),
  };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

const ayer = sumarDias(hoy, -1);
const datosPedido = (cambios: object = {}) => ({
  fechaPago: hoy,
  referencia: 'OP-123',
  ...cambios,
});

const verSuscripcion = (token: string, app = prueba) =>
  app.app.inject({ method: 'GET', url: '/v1/suscripcion', headers: conToken(token) });
const miSuscripcion = async (token: string, app = prueba) =>
  (await verSuscripcion(token, app)).json<MiSuscripcion>();
const pedirPro = (token: string, payload: object = datosPedido(), app = prueba) =>
  app.app.inject({
    method: 'POST',
    url: '/v1/suscripcion/solicitudes-plan',
    headers: conToken(token),
    payload,
  });
const cantidadDeSolicitudes = (gimnasioId: string) =>
  migrador.prisma.solicitudPlan.count({ where: { gimnasioId } });
const mensajeDe = (respuesta: Awaited<ReturnType<typeof pedirPro>>) =>
  respuesta.json<{ error: { mensaje: string } }>().error.mensaje;

describe('la oferta del plan Pro', () => {
  it('un gimnasio Básico al día ve la oferta con la diferencia', async () => {
    const g = await gimnasioDePrueba();
    const datos = await miSuscripcion(g.admin.token);
    expect(datos.ofertaPro).toMatchObject({
      planId: proId,
      precioMensual: PRECIO_PRO,
      cobro: { tipo: 'diferencia', monto: 10_000, meses: 0, dias: 15 },
    });
    expect(datos.solicitudPlan).toBeNull();
    // El plan Pro del ofrecido es el que dice la base, no uno armado por el cliente.
    expect(datos.ofertaPro?.nombre).toMatch(/^Pro /);
  });

  it('con un mes y medio pagado, paga la diferencia por esos 45 días', async () => {
    const g = await gimnasioDePrueba({ diasPagados: 46 });
    const cobro = (await miSuscripcion(g.admin.token)).ofertaPro?.cobro;
    expect(cobro?.tipo).toBe('diferencia');
    expect(cobro?.monto).toBeGreaterThan(20_000);
    expect(cobro?.monto).toBeLessThanOrEqual(30_000);
  });

  it('en prueba no paga nada y vencida paga una mensualidad a precio Pro', async () => {
    const enPrueba = await gimnasioDePrueba({ diasPagados: null, diasDePrueba: 10 });
    expect((await miSuscripcion(enPrueba.admin.token)).ofertaPro?.cobro).toEqual({
      tipo: 'sin_cobro',
      monto: 0,
      meses: 0,
      dias: 0,
    });

    const vencida = await gimnasioDePrueba({ diasPagados: -10 });
    expect((await miSuscripcion(vencida.admin.token)).ofertaPro?.cobro).toEqual({
      tipo: 'mensualidad',
      monto: PRECIO_PRO,
      meses: 1,
      dias: 0,
    });
  });

  it('con un precio especial mayor o igual que el Pro, el monto es 0', async () => {
    const g = await gimnasioDePrueba({ precioMensual: 65_000 });
    expect((await miSuscripcion(g.admin.token)).ofertaPro?.cobro).toMatchObject({
      tipo: 'diferencia',
      monto: 0,
    });
  });

  it('el plan trae sus funciones: vacías en Básico y con el cobro en línea en Pro', async () => {
    const basico = await gimnasioDePrueba();
    expect((await miSuscripcion(basico.admin.token)).suscripcion?.plan.funciones).toEqual([]);

    const pro = await gimnasioDePrueba({ planId: proId, precioMensual: PRECIO_PRO });
    expect((await miSuscripcion(pro.admin.token)).suscripcion?.plan.funciones).toContain(
      'cobro_en_linea',
    );
  });

  it('cada pago trae su tipo', async () => {
    const g = await gimnasioDePrueba();
    await migrador.prisma.pagoSuscripcion.create({
      data: {
        gimnasioId: g.gimnasio.id,
        monto: PRECIO_BASICO,
        meses: 1,
        fechaPago: fechaADate(ayer),
        vigenteHasta: fechaADate(sumarDias(hoy, 15)),
        registradoPorId: (
          await migrador.prisma.usuario.findFirstOrThrow({ where: { rol: 'superadmin' } })
        ).id,
      },
    });
    const datos = await miSuscripcion(g.admin.token);
    expect(datos.pagos).toHaveLength(1);
    expect(datos.pagos[0]).toMatchObject({ tipo: 'mensualidad', monto: PRECIO_BASICO });
  });

  it('no hay oferta si el gimnasio ya es Pro, está suspendido o cancelado, no hay plan Pro activo o el cobro en línea está apagado', async () => {
    const yaPro = await gimnasioDePrueba({ planId: proId, precioMensual: PRECIO_PRO });
    expect((await miSuscripcion(yaPro.admin.token)).ofertaPro).toBeNull();

    const suspendido = await gimnasioDePrueba({ suspendida: true });
    expect((await miSuscripcion(suspendido.admin.token)).ofertaPro).toBeNull();

    const cancelado = await gimnasioDePrueba({ cancelada: true });
    expect((await miSuscripcion(cancelado.admin.token)).ofertaPro).toBeNull();

    const normal = await gimnasioDePrueba();
    expect((await miSuscripcion(normal.admin.token)).ofertaPro).not.toBeNull();

    await migrador.prisma.planComercial.update({ where: { id: proId }, data: { activo: false } });
    try {
      expect((await miSuscripcion(normal.admin.token)).ofertaPro).toBeNull();
    } finally {
      await migrador.prisma.planComercial.update({ where: { id: proId }, data: { activo: true } });
    }

    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      expect((await miSuscripcion(normal.admin.token, apagada)).ofertaPro).toBeNull();
    } finally {
      await apagada.cerrar();
    }
  });

  it('se ofrece el Pro más barato cuando hay varios', async () => {
    const caro = await migrador.prisma.planComercial.create({
      data: {
        nombre: `Pro caro ${randomUUID().slice(0, 8)}`,
        precioMensual: 99_990,
        funciones: ['cobro_en_linea'],
      },
    });
    try {
      const g = await gimnasioDePrueba();
      expect((await miSuscripcion(g.admin.token)).ofertaPro?.planId).toBe(proId);
    } finally {
      await migrador.prisma.planComercial.update({
        where: { id: caro.id },
        data: { activo: false },
      });
    }
  });
});

describe('pedir el plan Pro', () => {
  it('pide el Pro y guarda el monto calculado por la API, no uno enviado', async () => {
    const g = await gimnasioDePrueba();
    const enviado = await pedirPro(g.admin.token, datosPedido({ monto: 1 }));
    expect(enviado.statusCode).toBe(400);
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
    const otroUsuario = await pedirPro(
      g.admin.token,
      datosPedido({ pedidoPorId: g.staff.usuario.id }),
    );
    expect(otroUsuario.statusCode).toBe(400);

    const respuesta = await pedirPro(g.admin.token);
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    const { solicitud } = respuesta.json<{ solicitud: SolicitudPlan }>();
    expect(solicitud).toMatchObject({
      precioMensual: PRECIO_PRO,
      tipo: 'diferencia',
      monto: 10_000,
      meses: 0,
      dias: 15,
      fechaPago: hoy,
      referencia: 'OP-123',
      estado: 'pendiente',
      motivoRechazo: null,
    });

    const guardada = await migrador.prisma.solicitudPlan.findFirstOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(guardada).toMatchObject({
      id: solicitud.id,
      planPedidoId: proId,
      planAnteriorId: basicoId,
      precioAnterior: PRECIO_BASICO,
      monto: 10_000,
      pedidoPorId: g.admin.usuario.id,
      estado: 'pendiente',
    });
    expect(guardada.vigenteHastaAlPedir?.toISOString().slice(0, 10)).toBe(sumarDias(hoy, 15));
    // No se tocó el plan ni se registró ningún pago: eso lo hace el superadmin al confirmar.
    expect(
      await migrador.prisma.pagoSuscripcion.count({ where: { gimnasioId: g.gimnasio.id } }),
    ).toBe(0);
    const suscripcion = await migrador.prisma.suscripcion.findUniqueOrThrow({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(suscripcion.planId).toBe(basicoId);
  });

  it('la solicitud aparece en Mi suscripción y la oferta sigue disponible para mostrar', async () => {
    const g = await gimnasioDePrueba();
    await pedirPro(g.admin.token);
    const datos = await miSuscripcion(g.admin.token);
    expect(datos.solicitudPlan).toMatchObject({ estado: 'pendiente', monto: 10_000 });
    expect(datos.solicitudPlan?.planNombre).toMatch(/^Pro /);
  });

  it('con monto mayor que 0 exige la fecha de la transferencia', async () => {
    const g = await gimnasioDePrueba();
    const sinFecha = await pedirPro(g.admin.token, { fechaPago: null, referencia: null });
    expect(sinFecha.statusCode).toBe(400);
    expect(
      sinFecha
        .json<{ error: { detalles: { campo: string }[] } }>()
        .error.detalles.map((d) => d.campo),
    ).toContain('fechaPago');
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
  });

  it('con fecha futura responde 400', async () => {
    const g = await gimnasioDePrueba();
    const futura = await pedirPro(g.admin.token, datosPedido({ fechaPago: sumarDias(hoy, 1) }));
    expect(futura.statusCode).toBe(400);
    expect(
      futura
        .json<{ error: { detalles: { campo: string }[] } }>()
        .error.detalles.map((d) => d.campo),
    ).toContain('fechaPago');
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
  });

  it('con monto 0 (en prueba, o precio especial de 65_000) la solicitud se guarda sin fecha', async () => {
    const enPrueba = await gimnasioDePrueba({ diasPagados: null, diasDePrueba: 10 });
    const especial = await gimnasioDePrueba({ precioMensual: 65_000 });
    for (const g of [enPrueba, especial]) {
      const respuesta = await pedirPro(g.admin.token, datosPedido({ referencia: 'ignorada' }));
      expect(respuesta.statusCode, respuesta.body).toBe(201);
      expect(respuesta.json<{ solicitud: SolicitudPlan }>().solicitud).toMatchObject({
        monto: 0,
        fechaPago: null,
        referencia: null,
      });
      const guardada = await migrador.prisma.solicitudPlan.findFirstOrThrow({
        where: { gimnasioId: g.gimnasio.id },
      });
      expect(guardada).toMatchObject({ monto: 0, fechaPago: null, referencia: null });
    }
    // También se acepta sin mandar datos de transferencia.
    const sinDatos = await gimnasioDePrueba({ diasPagados: null, diasDePrueba: 5 });
    expect(
      (await pedirPro(sinDatos.admin.token, { fechaPago: null, referencia: null })).statusCode,
    ).toBe(201);
  });

  it('vencida, la solicitud es una mensualidad a precio Pro', async () => {
    const g = await gimnasioDePrueba({ diasPagados: -10 });
    const respuesta = await pedirPro(g.admin.token);
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    expect(respuesta.json<{ solicitud: SolicitudPlan }>().solicitud).toMatchObject({
      tipo: 'mensualidad',
      monto: PRECIO_PRO,
      meses: 1,
    });
  });

  it('una segunda solicitud con otra pendiente responde 409', async () => {
    const g = await gimnasioDePrueba();
    expect((await pedirPro(g.admin.token)).statusCode).toBe(201);
    const segunda = await pedirPro(g.admin.token);
    expect(segunda.statusCode).toBe(409);
    expect(mensajeDe(segunda)).toBe('Ya pediste el plan Pro. Estamos confirmando tu pago.');
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(1);
  });

  it('dos a la vez dejan una sola', async () => {
    const g = await gimnasioDePrueba();
    const respuestas = await Promise.all([pedirPro(g.admin.token), pedirPro(g.admin.token)]);
    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(1);
  });

  it('rechazada, puede volver a pedir y ve el motivo', async () => {
    const g = await gimnasioDePrueba();
    const primera = await pedirPro(g.admin.token);
    const superadmin = await migrador.prisma.usuario.findFirstOrThrow({
      where: { rol: 'superadmin' },
    });
    await migrador.prisma.solicitudPlan.update({
      where: { id: primera.json<{ solicitud: SolicitudPlan }>().solicitud.id },
      data: {
        estado: 'rechazada',
        resueltoPorId: superadmin.id,
        resueltoEn: new Date(),
        motivoRechazo: 'No vimos la transferencia',
      },
    });
    expect((await miSuscripcion(g.admin.token)).solicitudPlan).toMatchObject({
      estado: 'rechazada',
      motivoRechazo: 'No vimos la transferencia',
    });
    expect((await pedirPro(g.admin.token)).statusCode).toBe(201);
    const ultima = (await miSuscripcion(g.admin.token)).solicitudPlan;
    expect(ultima?.estado).toBe('pendiente');
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(2);
  });

  it('staff, entrenador y el acceso de soporte no pueden pedir', async () => {
    const g: Gimnasio = await gimnasioDePrueba();
    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${g.gimnasio.id}`,
      headers: conToken(tokenSuperadmin),
    });
    expect(entrada.statusCode).toBe(200);
    const soporte = entrada.json<RespuestaSesion>().accessToken;

    for (const token of [g.staff.token, g.entrenador.token, soporte]) {
      const respuesta = await pedirPro(token);
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
        CODIGOS_ERROR.PROHIBIDO,
      );
    }
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
  });

  it('un gimnasio sin oferta (ya es Pro, suspendido) responde 409', async () => {
    const yaPro = await gimnasioDePrueba({ planId: proId, precioMensual: PRECIO_PRO });
    const suspendido = await gimnasioDePrueba({ suspendida: true });
    for (const g of [yaPro, suspendido]) {
      const respuesta = await pedirPro(g.admin.token);
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(
        'El plan Pro no está disponible para tu gimnasio en este momento.',
      );
      expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
    }
  });

  it('con el cobro apagado responde 409', async () => {
    const g = await gimnasioDePrueba();
    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const respuesta = await pedirPro(g.admin.token, datosPedido(), apagada);
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(
        'El plan Pro no está disponible para tu gimnasio en este momento.',
      );
    } finally {
      await apagada.cerrar();
    }
    expect(await cantidadDeSolicitudes(g.gimnasio.id)).toBe(0);
  });

  it('un gimnasio no ve la solicitud de otro', async () => {
    const a = await gimnasioDePrueba();
    const b = await gimnasioDePrueba();
    await pedirPro(a.admin.token);
    expect((await miSuscripcion(b.admin.token)).solicitudPlan).toBeNull();
  });

  it('queda auditada sin datos personales', async () => {
    const g = await gimnasioDePrueba();
    const respuesta = await pedirPro(g.admin.token, datosPedido({ referencia: 'REF-SECRETA-77' }));
    const { solicitud } = respuesta.json<{ solicitud: SolicitudPlan }>();
    const eventos = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id, accion: ACCIONES_AUDITORIA.SOLICITUD_PLAN_ENVIAR },
    });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      usuarioId: g.admin.usuario.id,
      entidad: 'solicitud_plan',
      entidadId: solicitud.id,
    });
    expect(eventos[0]?.datos).toMatchObject({ monto: 10_000, tipo: 'diferencia' });
    const texto = JSON.stringify(eventos);
    expect(texto).not.toContain('REF-SECRETA-77');
    expect(texto).not.toContain(g.admin.usuario.email);
  });
});
