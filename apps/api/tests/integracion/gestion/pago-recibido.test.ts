import {
  dateAFecha,
  formatearFecha,
  formatearPesos,
  hoyEnChile,
  type FechaISO,
  type Pago,
} from '@corexa/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ResultadoEnvio } from '../../../src/modules/mensajeria/canal.js';
import { enviarRecordatorio } from '../../../src/modules/recordatorios/enviar.js';
import { clavePagoRecibido } from '../../../src/modules/recordatorios/generar.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio } from '../../apoyo/fabricas.js';

/**
 * Aviso de pago recibido: la fila nace con el pago y el envío ocurre después de
 * responder, por canales simulados.
 */
const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let g: Awaited<ReturnType<typeof gimnasioConSesion>>;

async function gimnasioConSesion() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma);
  return {
    gimnasio,
    admin,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    token: accessTokenDe(await login(prueba.app, admin.email)),
  };
}

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  g = await gimnasioConSesion();
});

afterEach(async () => {
  await prueba.esperarSegundoPlano();
  vi.restoreAllMocks();
  prueba.canales.whatsapp.enviados.length = 0;
  prueba.canales.correo.enviados.length = 0;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await bdApp.cerrar();
});

async function crearSocioConPlan(consiente = true) {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: { aceptaWhatsapp: consiente, aceptaWhatsappEn: consiente ? new Date() : null },
  });
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: socio.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  return { socio, membresia };
}

function pagar(socioId: string) {
  return prueba.app.inject({
    method: 'POST',
    url: `/v1/socios/${socioId}/pagos`,
    headers: conToken(g.token),
    payload: { monto: 25_000, medio: 'efectivo', fechaPago: hoyEnChile() },
  });
}

const avisosDe = (membresiaId: string) =>
  migrador.prisma.recordatorio.findMany({ where: { membresiaId } });

describe('aviso de pago recibido', () => {
  it('se envía una vez, después de registrar el pago', async () => {
    const { socio, membresia } = await crearSocioConPlan();

    const respuesta = await pagar(socio.id);
    expect(respuesta.statusCode).toBe(201);
    const { pago } = respuesta.json<{ pago: Pago }>();
    await prueba.esperarSegundoPlano();

    expect(prueba.canales.whatsapp.enviados).toEqual([
      {
        destino: '+56912345678',
        plantilla: 'pago_recibido',
        variables: [
          socio.nombre,
          formatearPesos(25_000),
          formatearFecha(pago.vencimientoNuevo as FechaISO),
        ],
        gimnasio: g.gimnasio.nombre,
        claveIdempotencia: clavePagoRecibido(pago.id),
      },
    ]);
    const avisos = await avisosDe(membresia.id);
    expect(avisos).toHaveLength(1);
    const [aviso] = avisos;
    if (aviso === undefined) throw new Error('Falta el aviso.');
    expect(aviso).toMatchObject({
      tipo: 'pago_recibido',
      estado: 'enviado',
      numero: 1,
      claveIdempotencia: clavePagoRecibido(pago.id),
    });
    expect(dateAFecha(aviso.cicloVencimiento)).toBe(pago.vencimientoNuevo);

    // La tarea programada que pase después no lo repite.
    const repetido = await enviarRecordatorio(
      { prisma: bdApp.prisma, canales: prueba.canales, ahora: new Date() },
      { gimnasioId: g.gimnasio.id, id: aviso.id },
    );
    expect(repetido).toBe('sin_cambios');
    expect(prueba.canales.whatsapp.enviados).toHaveLength(1);
  });

  it('la respuesta no espera el envío', async () => {
    const { socio, membresia } = await crearSocioConPlan();
    let soltar: (resultado: ResultadoEnvio) => void = () => undefined;
    const enviar = vi.spyOn(prueba.canales.whatsapp, 'enviar').mockImplementation(
      () =>
        new Promise((resolver) => {
          soltar = resolver;
        }),
    );

    expect((await pagar(socio.id)).statusCode).toBe(201);
    await vi.waitFor(() => {
      expect(enviar).toHaveBeenCalled();
    });
    expect((await avisosDe(membresia.id))[0]).toMatchObject({ estado: 'enviando' });

    soltar({ ok: true, proveedorId: 'lento' });
    await prueba.esperarSegundoPlano();
    expect((await avisosDe(membresia.id))[0]).toMatchObject({ estado: 'enviado' });
  });

  it('si el canal falla, el pago queda registrado y el aviso para reintentar', async () => {
    const { socio, membresia } = await crearSocioConPlan();
    prueba.canales.whatsapp.programarFallo({ error: 'proveedor caído', reintentable: true });

    expect((await pagar(socio.id)).statusCode).toBe(201);
    await prueba.esperarSegundoPlano();

    expect(await migrador.prisma.pago.count({ where: { membresiaId: membresia.id } })).toBe(1);
    expect((await avisosDe(membresia.id))[0]).toMatchObject({
      estado: 'fallido',
      reintentable: true,
    });
  });

  it('si el canal lanza un error, el pago responde igual', async () => {
    const { socio, membresia } = await crearSocioConPlan();
    vi.spyOn(prueba.canales.whatsapp, 'enviar').mockRejectedValue(new Error('explotó'));

    expect((await pagar(socio.id)).statusCode).toBe(201);
    await prueba.esperarSegundoPlano();

    expect((await avisosDe(membresia.id))[0]).toMatchObject({ estado: 'fallido' });
  });

  it('sin consentimiento queda omitido', async () => {
    const { socio, membresia } = await crearSocioConPlan(false);

    expect((await pagar(socio.id)).statusCode).toBe(201);
    await prueba.esperarSegundoPlano();

    expect((await avisosDe(membresia.id))[0]).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'sin canal autorizado',
    });
    expect(prueba.canales.whatsapp.enviados).toEqual([]);
  });

  it('un pago rechazado no deja aviso, y anular no envía nada', async () => {
    const { socio, membresia } = await crearSocioConPlan();
    const { pago } = (await pagar(socio.id)).json<{ pago: Pago }>();
    expect((await pagar(socio.id)).statusCode).toBe(409);
    await prueba.esperarSegundoPlano();

    const anulacion = await prueba.app.inject({
      method: 'POST',
      url: `/v1/pagos/${pago.id}/anular`,
      headers: conToken(g.token),
      payload: { motivo: 'Registrado por error' },
    });
    expect(anulacion.statusCode).toBe(200);
    await prueba.esperarSegundoPlano();

    expect(await avisosDe(membresia.id)).toHaveLength(1);
    expect(prueba.canales.whatsapp.enviados).toHaveLength(1);
  });
});
