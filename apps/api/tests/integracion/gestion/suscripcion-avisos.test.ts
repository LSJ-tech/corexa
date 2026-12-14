import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  diaDe,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type AvisoDelGimnasio,
  type MiSuscripcion,
  type PagoSuscripcion,
  type PlanComercial,
  type ResumenPlataforma,
  type Suscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();

type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';
const pedir = (metodo: Metodo, url: string, payload?: object, t = token) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(t), ...(payload ? { payload } : {}) });

/** Un gimnasio con su administrador (con sesión), un staff y una suscripción pagada. */
async function escenario(opciones: { conSuscripcion?: boolean } = {}) {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  const tokenAdmin = accessTokenDe(
    await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  const tokenStaff = accessTokenDe(
    await login(prueba.app, staff.email, PASSWORD_DE_PRUEBA, ipNueva()),
  );
  let plan: PlanComercial | null = null;
  if (opciones.conSuscripcion !== false) {
    const creado = await pedir('POST', '/v1/plataforma/planes', {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      topeSocios: 200,
    });
    plan = creado.json<{ plan: PlanComercial }>().plan;
    const asignada = await pedir('PUT', `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion`, {
      planId: plan.id,
      precioMensual: 25_000,
      motivoPrecio: 'Gimnasio fundador (confidencial)',
      pruebaHasta: null,
      // Cobra hoy: el primer pago es de un mes completo, no del tramo hasta el día de cobro.
      diaCobro: diaDe(hoy),
      referidoPorId: null,
      notas: 'Nota interna que el gimnasio no debe ver',
    });
    expect(asignada.statusCode, asignada.body).toBe(200);
  }
  return { gimnasio, usuario, tokenAdmin, tokenStaff, plan };
}

const datosAviso = (cambios: object = {}) => ({
  fechaPago: hoy,
  monto: 25_000,
  meses: 1,
  referencia: 'OP-777',
  ...cambios,
});
const avisar = (t: string, cambios: object = {}) =>
  pedir('POST', '/v1/suscripcion/avisos', datosAviso(cambios), t);
const miSuscripcion = async (t: string) =>
  (await pedir('GET', '/v1/suscripcion', undefined, t)).json<MiSuscripcion>();
const confirmarUrl = (gimnasioId: string, avisoId: string, accion = 'confirmar') =>
  `/v1/plataforma/gimnasios/${gimnasioId}/suscripcion/avisos/${avisoId}/${accion}`;
const datosConfirmar = (cambios: object = {}) => ({
  meses: 1,
  monto: null,
  fechaPago: hoy,
  referencia: 'OP-777',
  documento: null,
  ...cambios,
});

describe('datos para transferir', () => {
  it('el superadmin los edita y el administrador del gimnasio los ve', async () => {
    const { tokenAdmin } = await escenario();
    const texto = `Banco Ejemplo\nCuenta corriente 12345678\nA nombre de DevQuad ${randomUUID().slice(0, 6)}`;
    const guardado = await pedir('PUT', '/v1/plataforma/ajustes', { datosTransferencia: texto });
    expect(guardado.statusCode, guardado.body).toBe(200);
    expect(
      (await pedir('GET', '/v1/plataforma/ajustes')).json<{ datosTransferencia: string }>()
        .datosTransferencia,
    ).toBe(texto);
    expect((await miSuscripcion(tokenAdmin)).datosTransferencia).toBe(texto);
  });

  it('la auditoría deja constancia del cambio, pero sin el texto', async () => {
    const marca = `Cuenta secreta ${randomUUID()}`;
    await pedir('PUT', '/v1/plataforma/ajustes', { datosTransferencia: marca });
    const eventos = await migrador.prisma.auditoria.findMany({
      where: { accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR },
    });
    expect(eventos.length).toBeGreaterThan(0);
    expect(JSON.stringify(eventos)).not.toContain(marca);
  });

  it('no se aceptan vacíos ni textos enormes, y solo el superadmin los cambia', async () => {
    const { tokenAdmin } = await escenario();
    expect(
      (await pedir('PUT', '/v1/plataforma/ajustes', { datosTransferencia: '   ' })).statusCode,
    ).toBe(400);
    expect(
      (await pedir('PUT', '/v1/plataforma/ajustes', { datosTransferencia: 'x'.repeat(1001) }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await pedir(
          'PUT',
          '/v1/plataforma/ajustes',
          { datosTransferencia: 'Mi cuenta' },
          tokenAdmin,
        )
      ).statusCode,
    ).toBe(403);
  });
});

describe('mi suscripción', () => {
  it('sin suscripción no muestra nada, pero sí los datos para transferir', async () => {
    const { tokenAdmin } = await escenario({ conSuscripcion: false });
    const mia = await miSuscripcion(tokenAdmin);
    expect(mia).toMatchObject({ suscripcion: null, pagos: [], avisos: [] });
  });

  it('muestra su plan, precio y estado, y nada de lo interno', async () => {
    const { gimnasio, tokenAdmin } = await escenario();
    const respuesta = await pedir('GET', '/v1/suscripcion', undefined, tokenAdmin);
    const mia = respuesta.json<MiSuscripcion>();
    expect(mia.suscripcion).toMatchObject({ precioMensual: 25_000, estado: 'sin_pago' });
    expect(mia.suscripcion?.plan.precioMensual).toBe(30_000);
    expect(respuesta.body).not.toContain('confidencial');
    expect(respuesta.body).not.toContain('Nota interna');
    expect(respuesta.body).not.toContain('motivoPrecio');
    expect(respuesta.body).not.toContain('referidoPor');
    expect(respuesta.body).not.toContain(gimnasio.id);
  });

  it('solo muestra los pagos que siguen vigentes', async () => {
    const { gimnasio, tokenAdmin } = await escenario();
    const url = `/v1/plataforma/gimnasios/${gimnasio.id}/suscripcion/pagos`;
    const primero = (await pedir('POST', url, datosConfirmar())).json<{ pago: PagoSuscripcion }>()
      .pago;
    const segundo = (await pedir('POST', url, datosConfirmar())).json<{ pago: PagoSuscripcion }>()
      .pago;
    await pedir('POST', `${url}/${segundo.id}/anular`, { motivo: 'Duplicado' });
    const mia = await miSuscripcion(tokenAdmin);
    expect(mia.pagos.map((p) => p.id)).toEqual([primero.id]);
    expect(mia.suscripcion?.estado).toBe('activa');
  });

  it('solo el administrador la ve: el staff y el superadmin no', async () => {
    const { tokenStaff } = await escenario();
    expect((await pedir('GET', '/v1/suscripcion', undefined, tokenStaff)).statusCode).toBe(403);
    expect((await pedir('GET', '/v1/suscripcion')).statusCode).toBe(403);
    expect((await prueba.app.inject({ method: 'GET', url: '/v1/suscripcion' })).statusCode).toBe(
      401,
    );
  });

  it('un administrador no ve la suscripción de otro gimnasio', async () => {
    const a = await escenario();
    const b = await escenario();
    await pedir(
      'POST',
      `/v1/plataforma/gimnasios/${b.gimnasio.id}/suscripcion/pagos`,
      datosConfirmar({ meses: 6 }),
    );
    const miaA = await miSuscripcion(a.tokenAdmin);
    expect(miaA.pagos).toEqual([]);
    expect(miaA.suscripcion?.estado).toBe('sin_pago');
  });
});

describe('aviso "ya transferí"', () => {
  it('el administrador lo envía y queda pendiente, con su historial', async () => {
    const { gimnasio, tokenAdmin } = await escenario();
    const respuesta = await avisar(tokenAdmin);
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    const aviso = respuesta.json<{ aviso: AvisoDelGimnasio }>().aviso;
    expect(aviso).toMatchObject({
      estado: 'pendiente',
      monto: 25_000,
      meses: 1,
      referencia: 'OP-777',
    });
    expect((await miSuscripcion(tokenAdmin)).avisos.map((a) => a.id)).toEqual([aviso.id]);
    const eventos = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: gimnasio.id, accion: ACCIONES_AUDITORIA.AVISO_PAGO_ENVIAR },
    });
    expect(eventos).toHaveLength(1);
  });

  it('no deja enviar otro mientras haya uno pendiente, ni con datos malos', async () => {
    const { tokenAdmin } = await escenario();
    expect((await avisar(tokenAdmin)).statusCode).toBe(201);
    expect((await avisar(tokenAdmin)).statusCode).toBe(409);
    const otro = await escenario();
    expect((await avisar(otro.tokenAdmin, { fechaPago: sumarDias(hoy, 1) })).statusCode).toBe(400);
    expect((await avisar(otro.tokenAdmin, { monto: 0 })).statusCode).toBe(400);
    expect((await avisar(otro.tokenAdmin, { meses: 25 })).statusCode).toBe(400);
    expect((await avisar(otro.tokenAdmin, { monto: 1.5 })).statusCode).toBe(400);
  });

  it('dos avisos a la vez dejan pasar solo uno', async () => {
    const { tokenAdmin } = await escenario();
    const [a, b] = await Promise.all([avisar(tokenAdmin), avisar(tokenAdmin)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
  });

  it('sin suscripción no se puede avisar, y el staff tampoco', async () => {
    const sin = await escenario({ conSuscripcion: false });
    expect((await avisar(sin.tokenAdmin)).statusCode).toBe(409);
    const con = await escenario();
    expect((await avisar(con.tokenStaff)).statusCode).toBe(403);
  });

  it('el superadmin lo ve en el panel, con su alerta primero', async () => {
    const antes = (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>().totales;
    const { gimnasio, tokenAdmin } = await escenario();
    await avisar(tokenAdmin);
    const resumen = (await pedir('GET', '/v1/plataforma/resumen')).json<ResumenPlataforma>();
    const fila = resumen.filas.find((f) => f.gimnasio.id === gimnasio.id);
    expect(fila?.aviso).toMatchObject({ monto: 25_000, meses: 1, referencia: 'OP-777' });
    expect(fila?.alertas[0]?.clave).toBe('aviso_pago');
    expect(resumen.totales.avisosPorConfirmar - antes.avisosPorConfirmar).toBe(1);
    const detalle = (await pedir('GET', `/v1/plataforma/gimnasios/${gimnasio.id}`)).json<{
      fila: { aviso: { id: string } | null };
    }>();
    expect(detalle.fila.aviso).not.toBeNull();
  });
});

describe('confirmar o rechazar el aviso', () => {
  async function conAviso() {
    const datos = await escenario();
    const aviso = (await avisar(datos.tokenAdmin)).json<{ aviso: AvisoDelGimnasio }>().aviso;
    return { ...datos, aviso };
  }

  it('confirmarlo registra el pago, extiende la suscripción y deja el aviso confirmado', async () => {
    const { gimnasio, tokenAdmin, aviso } = await conAviso();
    const respuesta = await pedir('POST', confirmarUrl(gimnasio.id, aviso.id), datosConfirmar());
    expect(respuesta.statusCode, respuesta.body).toBe(201);
    const { pago, suscripcion } = respuesta.json<{
      pago: PagoSuscripcion;
      suscripcion: Suscripcion;
    }>();
    expect(pago.monto).toBe(25_000);
    expect(suscripcion.estado).toBe('activa');
    const enBase = await migrador.prisma.avisoPagoSuscripcion.findUniqueOrThrow({
      where: { id: aviso.id },
    });
    expect(enBase).toMatchObject({ estado: 'confirmado', pagoId: pago.id });
    expect(enBase.resueltoEn).not.toBeNull();
    const mia = await miSuscripcion(tokenAdmin);
    expect(mia.avisos[0]?.estado).toBe('confirmado');
    expect(mia.pagos.map((p) => p.id)).toEqual([pago.id]);
    expect(
      await migrador.prisma.auditoria.count({
        where: { gimnasioId: gimnasio.id, accion: ACCIONES_AUDITORIA.AVISO_PAGO_CONFIRMAR },
      }),
    ).toBe(1);
  });

  it('al confirmar se pueden corregir los meses, el monto y la fecha', async () => {
    const { gimnasio, aviso } = await conAviso();
    const respuesta = await pedir(
      'POST',
      confirmarUrl(gimnasio.id, aviso.id),
      datosConfirmar({ meses: 3, monto: 75_000, fechaPago: sumarDias(hoy, -1) }),
    );
    expect(respuesta.json<{ pago: PagoSuscripcion }>().pago).toMatchObject({
      meses: 3,
      monto: 75_000,
      fechaPago: sumarDias(hoy, -1),
    });
  });

  it('un aviso ya resuelto no se puede resolver otra vez', async () => {
    const { gimnasio, aviso } = await conAviso();
    expect(
      (await pedir('POST', confirmarUrl(gimnasio.id, aviso.id), datosConfirmar())).statusCode,
    ).toBe(201);
    expect(
      (await pedir('POST', confirmarUrl(gimnasio.id, aviso.id), datosConfirmar())).statusCode,
    ).toBe(409);
    expect(
      (await pedir('POST', confirmarUrl(gimnasio.id, aviso.id, 'rechazar'), { motivo: 'Tarde' }))
        .statusCode,
    ).toBe(409);
    expect(
      await migrador.prisma.pagoSuscripcion.count({ where: { gimnasioId: gimnasio.id } }),
    ).toBe(1);
  });

  it('dos confirmaciones a la vez registran un solo pago', async () => {
    const { gimnasio, aviso } = await conAviso();
    const [a, b] = await Promise.all([
      pedir('POST', confirmarUrl(gimnasio.id, aviso.id), datosConfirmar()),
      pedir('POST', confirmarUrl(gimnasio.id, aviso.id), datosConfirmar()),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(
      await migrador.prisma.pagoSuscripcion.count({ where: { gimnasioId: gimnasio.id } }),
    ).toBe(1);
  });

  it('rechazarlo pide un motivo, no registra ningún pago y deja avisar de nuevo', async () => {
    const { gimnasio, tokenAdmin, aviso } = await conAviso();
    expect(
      (await pedir('POST', confirmarUrl(gimnasio.id, aviso.id, 'rechazar'), { motivo: '' }))
        .statusCode,
    ).toBe(400);
    const respuesta = await pedir('POST', confirmarUrl(gimnasio.id, aviso.id, 'rechazar'), {
      motivo: 'No veo la transferencia en mi banco',
    });
    expect(respuesta.statusCode, respuesta.body).toBe(204);
    expect(
      await migrador.prisma.pagoSuscripcion.count({ where: { gimnasioId: gimnasio.id } }),
    ).toBe(0);
    const mia = await miSuscripcion(tokenAdmin);
    expect(mia.avisos[0]).toMatchObject({
      estado: 'rechazado',
      motivoRechazo: 'No veo la transferencia en mi banco',
    });
    expect((await avisar(tokenAdmin)).statusCode).toBe(201);
  });

  it('un aviso solo se resuelve en su propio gimnasio, y solo el superadmin lo hace', async () => {
    const a = await conAviso();
    const b = await escenario();
    expect(
      (await pedir('POST', confirmarUrl(b.gimnasio.id, a.aviso.id), datosConfirmar())).statusCode,
    ).toBe(404);
    expect(
      (await pedir('POST', confirmarUrl(a.gimnasio.id, a.aviso.id), datosConfirmar(), a.tokenAdmin))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await pedir(
          'POST',
          confirmarUrl(a.gimnasio.id, a.aviso.id, 'rechazar'),
          { motivo: 'Sin permiso' },
          a.tokenAdmin,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (await pedir('POST', confirmarUrl(a.gimnasio.id, randomUUID()), datosConfirmar())).statusCode,
    ).toBe(404);
  });
});

describe('eliminar un gimnasio con avisos', () => {
  it('con un aviso sin confirmar y sin pagos se elimina junto con él', async () => {
    const { gimnasio, tokenAdmin } = await escenario();
    await avisar(tokenAdmin);
    const respuesta = await pedir('DELETE', `/v1/gimnasios/${gimnasio.id}`);
    expect(respuesta.statusCode, respuesta.body).toBe(204);
    expect(
      await migrador.prisma.avisoPagoSuscripcion.count({ where: { gimnasioId: gimnasio.id } }),
    ).toBe(0);
  });

  it('el aviso de un gimnasio inexistente no puede crearse por la base', async () => {
    const huerfano = await crearGimnasio(migrador.prisma);
    const usuario = await crearUsuario(migrador.prisma, { gimnasioId: huerfano.id, rol: 'admin' });
    await expect(
      migrador.prisma.avisoPagoSuscripcion.create({
        data: {
          gimnasioId: randomUUID(),
          fechaPago: fechaADate(hoy),
          monto: 1,
          meses: 1,
          reportadoPorId: usuario.id,
        },
      }),
    ).rejects.toThrow();
  });
});
