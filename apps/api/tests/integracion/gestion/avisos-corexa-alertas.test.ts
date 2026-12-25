import { randomUUID } from 'node:crypto';
import { CODIGOS_ERROR } from '@corexa/shared';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorApp } from '../../../src/lib/errores.js';
import { hashearPassword } from '../../../src/lib/password.js';
import { crearSegundoPlano } from '../../../src/lib/segundo-plano.js';
import { CLAVE_CORREO_ALERTAS } from '../../../src/modules/avisos-corexa/ajustes.js';
import { crearAlertas } from '../../../src/modules/avisos-corexa/alertas-api.js';
import { NOMBRE_JOB } from '../../../src/modules/recordatorios/fallas.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { crearUsuario } from '../../apoyo/fabricas.js';

/** Las alertas de la API: errores 500 y la tarea diaria que no termina. */
const migrador = conectarComoMigrador();
const bd = conectarComoApp();
let prueba: AppDePrueba;
let token: string;

const INTERNO = 'mensaje interno con datos';
const CABECERA_FALLA = 'x-prueba-falla';

function rutasQueFallan(app: FastifyInstance) {
  const publica = { config: { publica: true } };
  app.get('/prueba/pagar/:codigo', publica, () => {
    throw new TypeError(INTERNO);
  });
  app.get('/prueba/error-400', publica, () => {
    throw Object.assign(new Error(INTERNO), { statusCode: 400 });
  });
  app.get('/prueba/error-503', publica, () => {
    throw new ErrorApp(503, CODIGOS_ERROR.ERROR_INTERNO, 'No disponible.');
  });
  app.get('/prueba/limitada', { config: { publica: true, rateLimit: { max: 1 } } }, () => ({}));
  // Falla antes de llegar a una ruta, y solo si la prueba lo pide con la cabecera.
  app.addHook('onRequest', (request, _reply, listo) => {
    listo(request.headers[CABECERA_FALLA] === undefined ? undefined : new TypeError(INTERNO));
  });
}

const borrarAjuste = () =>
  migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: CLAVE_CORREO_ALERTAS } });
const direccion = () => `alertas-${randomUUID().slice(0, 8)}@example.com`;

/** Deja guardada una dirección nueva y devuelve cuál es: cierra la hora que hubiera abierta. */
async function guardarDireccion() {
  const correo = direccion();
  await borrarAjuste();
  await migrador.prisma.ajustePlataforma.create({
    data: { clave: CLAVE_CORREO_ALERTAS, valor: correo },
  });
  await prueba.app.alertasCorexa.recargar();
  return correo;
}

const correos = () => prueba.canales.correo.correos;

async function pedir(url: string, ip = ipNueva()) {
  const respuesta = await prueba.app.inject({ method: 'GET', url, remoteAddress: ip });
  await prueba.esperarSegundoPlano();
  return respuesta;
}

const fallar = () => pedir('/prueba/pagar/codigo-secreto-del-socio?otro=dato');

beforeAll(async () => {
  prueba = await crearAppDePrueba(rutasQueFallan);
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = accessTokenDe(await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()));
});

beforeEach(async () => {
  correos().length = 0;
  await migrador.prisma.ejecucionJob.deleteMany();
});

afterAll(async () => {
  await borrarAjuste();
  await migrador.prisma.ejecucionJob.deleteMany();
  await prueba.cerrar();
  await bd.cerrar();
  await migrador.cerrar();
});

describe('los errores de la API', () => {
  it('un error no controlado responde igual que siempre y manda un correo sin datos', async () => {
    const correo = await guardarDireccion();
    prueba.lineasLog.length = 0;

    const respuesta = await fallar();

    expect(respuesta.statusCode).toBe(500);
    expect(respuesta.json()).toEqual({
      error: {
        codigo: CODIGOS_ERROR.ERROR_INTERNO,
        mensaje: 'Ocurrió un error inesperado. Intenta nuevamente en unos minutos.',
      },
    });
    const registro = prueba.lineasLog
      .map((l) => JSON.parse(l) as { msg: string; reqId?: string })
      .find((l) => l.msg === 'error no controlado');
    expect(correos()).toHaveLength(1);
    expect(correos()[0]).toMatchObject({ destino: correo, asunto: 'COREXA está dando errores' });
    expect(correos()[0]?.texto.split('\n').slice(0, 3)).toEqual([
      'GET /prueba/pagar/:codigo',
      'TypeError',
      `Solicitud ${registro?.reqId ?? 'sin registro'}`,
    ]);
    const enviado = JSON.stringify(correos()[0]);
    for (const secreto of ['codigo-secreto-del-socio', 'otro=dato', INTERNO]) {
      expect(enviado).not.toContain(secreto);
    }
  });

  it('un error en una dirección sin ruta se informa como desconocida', async () => {
    await guardarDireccion();

    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: '/sin-ruta/codigo-secreto-del-socio',
      remoteAddress: ipNueva(),
      headers: { [CABECERA_FALLA]: 'si' },
    });
    await prueba.esperarSegundoPlano();

    expect(respuesta.statusCode).toBe(500);
    expect(correos()).toHaveLength(1);
    expect(correos()[0]?.texto.split('\n')[0]).toBe('GET desconocida');
    expect(JSON.stringify(correos()[0])).not.toContain('codigo-secreto-del-socio');
  });

  it('un 400, un 404, un 429 y un ErrorApp 503 no mandan nada', async () => {
    await guardarDireccion();
    const ip = ipNueva();
    await pedir('/prueba/limitada', ip);

    const respuestas = [
      await pedir('/prueba/error-400'),
      await pedir('/no-existe'),
      await pedir('/prueba/limitada', ip),
      await pedir('/prueba/error-503'),
    ];

    expect(respuestas.map((r) => r.statusCode)).toEqual([400, 404, 429, 503]);
    expect(correos()).toHaveLength(0);
  });

  it('al cambiar el correo en los ajustes, el siguiente error llega al nuevo', async () => {
    await guardarDireccion();
    await fallar();
    const nuevo = direccion();

    const guardado = await prueba.app.inject({
      method: 'PUT',
      url: '/v1/plataforma/ajustes',
      headers: conToken(token),
      payload: { correoAlertas: nuevo },
    });
    expect(guardado.statusCode, guardado.body).toBe(200);
    await fallar();

    expect(correos()).toHaveLength(2);
    expect(correos()[1]).toMatchObject({ destino: nuevo, asunto: 'COREXA está dando errores' });
  });

  it('al cerrar la aplicación se cierran las alertas', async () => {
    const otra = await crearAppDePrueba();
    const cerrar = vi.spyOn(otra.app.alertasCorexa, 'cerrar');

    await otra.cerrar();

    expect(cerrar).toHaveBeenCalledOnce();
  });
});

/** Una instancia propia: no comparte la hora ni el día avisado con la de la aplicación. */
async function alertasPropias(canales: CanalesFake = canalesFake()) {
  const log = { error: vi.fn() };
  const segundoPlano = crearSegundoPlano();
  const alertas = crearAlertas({
    prisma: bd.prisma,
    canales,
    segundoPlano,
    log: log as unknown as FastifyBaseLogger,
  });
  await alertas.recargar();
  return { alertas, canales, log, segundoPlano };
}

it('con la base caída el aviso sale igual', async () => {
  const correo = await guardarDireccion();
  const { alertas, canales, log, segundoPlano } = await alertasPropias();
  const caida = vi.spyOn(bd.prisma, '$transaction').mockRejectedValue(new TypeError('sin base'));

  try {
    await alertas.recargar();
  } finally {
    caida.mockRestore();
  }
  alertas.anotarError({ metodo: 'GET', ruta: '/v1/socios', tipo: 'Error', solicitud: 'abc' });
  await segundoPlano.esperar();
  alertas.cerrar();

  expect(log.error).toHaveBeenCalledExactlyOnceWith({ error: 'TypeError' }, expect.any(String));
  expect(canales.correo.correos.map((c) => c.destino)).toEqual([correo]);
});

describe('la tarea que no corre', () => {
  // Mediodía en Chile (verano, UTC−3).
  const AHORA = new Date('2027-01-12T15:00:00Z');
  const hace = (horas: number) => new Date(AHORA.getTime() - horas * 3_600_000);
  const ejecucion = (
    horas: number,
    estado: 'completada' | 'en_curso' | 'fallida' | 'bloqueada' | 'fuera_de_ventana',
    resumen: object = { avisados: 0 },
  ) =>
    migrador.prisma.ejecucionJob.create({
      data: {
        nombre: NOMBRE_JOB,
        estado,
        resumen,
        iniciadoEn: hace(horas + 0.1),
        terminadoEn: estado === 'en_curso' ? null : hace(horas),
      },
    });

  async function revisar(...instantes: Date[]) {
    const { alertas, canales } = await alertasPropias();
    for (const instante of instantes) await alertas.revisarTarea(instante);
    return canales.correo.correos;
  }

  beforeEach(async () => {
    await guardarDireccion();
  });

  it('terminada hace 25 horas, nada', async () => {
    await ejecucion(25, 'completada');

    expect(await revisar(AHORA)).toHaveLength(0);
  });

  it('hace 27, un correo aunque se revise tres veces ese día', async () => {
    await ejecucion(27, 'completada');

    const enviados = await revisar(AHORA, hace(-1), hace(-2));

    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatchObject({
      asunto: 'La tarea diaria de COREXA no está corriendo',
      texto:
        'No termina desde el 11-01-2027 a las 09:00. Mientras tanto no salen recordatorios ni avisos.',
      claveIdempotencia: 'tarea-detenida-2027-01-12',
    });
  });

  it('al día siguiente vuelve a avisar', async () => {
    await ejecucion(27, 'completada');

    const enviados = await revisar(AHORA, hace(-24));

    expect(enviados.map((e) => e.claveIdempotencia)).toEqual([
      'tarea-detenida-2027-01-12',
      'tarea-detenida-2027-01-13',
    ]);
  });

  it('una cortada, en curso o bloqueada no cuenta como terminada', async () => {
    await ejecucion(27, 'completada');
    await ejecucion(3, 'fallida', {});
    await ejecucion(2, 'bloqueada');
    await ejecucion(1, 'en_curso', {});

    const enviados = await revisar(AHORA);

    expect(enviados[0]?.texto).toContain('11-01-2027 a las 09:00');
  });

  it('una fallida con resumen sí cuenta', async () => {
    await ejecucion(1, 'fallida');

    expect(await revisar(AHORA)).toHaveLength(0);
  });

  it('con las de la ventana cortadas, la de antes de las 9:00 no la da por corriendo', async () => {
    await ejecucion(27, 'completada');
    await ejecucion(3, 'fuera_de_ventana');
    await ejecucion(2, 'fallida', {});
    await ejecucion(1, 'en_curso', {});

    const enviados = await revisar(AHORA);

    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.texto).toContain('11-01-2027 a las 09:00');
  });

  it('sin ninguna terminada lo dice', async () => {
    const enviados = await revisar(AHORA);

    expect(enviados[0]?.texto).toMatch(/^No hay registro de que haya terminado alguna vez\./);
  });

  it('si el correo falla, lo intenta otra vez en la siguiente revisión con la misma clave', async () => {
    const canales = canalesFake();
    canales.correo.programarFallo({ error: 'x', reintentable: true });
    const { alertas, log } = await alertasPropias(canales);

    await alertas.revisarTarea(AHORA);
    expect(canales.correo.correos).toHaveLength(0);
    expect(log.error).toHaveBeenCalledExactlyOnceWith({ error: 'rechazado' }, expect.any(String));
    await alertas.revisarTarea(hace(-1));

    expect(canales.correo.correos.map((c) => c.claveIdempotencia)).toEqual([
      'tarea-detenida-2027-01-12',
    ]);
  });

  it('con un correo no permitido no manda nada', async () => {
    const canales = canalesFake();
    canales.correoPermitido = () => false;
    const { alertas } = await alertasPropias(canales);

    await alertas.revisarTarea(AHORA);

    expect(canales.correo.correos).toHaveLength(0);
  });

  it('si no se puede leer la base, no la da por detenida ni lanza', async () => {
    const { alertas, canales, log } = await alertasPropias();
    const caida = vi
      .spyOn(bd.prisma.ejecucionJob, 'findFirst')
      .mockRejectedValue(new TypeError('sin base'));

    try {
      await expect(alertas.revisarTarea(AHORA)).resolves.toBeUndefined();
    } finally {
      caida.mockRestore();
    }

    expect(canales.correo.correos).toHaveLength(0);
    expect(log.error).toHaveBeenCalledExactlyOnceWith({ error: 'TypeError' }, expect.any(String));
  });
});
