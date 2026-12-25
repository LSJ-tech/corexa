import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, type AjustesPlataforma } from '@corexa/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

/**
 * Ajustes de los avisos de COREXA (diseño 2026-12-24): el interruptor de los avisos a los
 * gimnasios, el correo para alertas y el envío de la muestra. Solo el superadmin, y la
 * dirección no sale en auditoría, registros ni en la sesión de un gimnasio.
 */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;
let tokenAdmin: string;

const CLAVES = ['avisos_vencimiento', 'correo_alertas'];
const borrarAjustes = () =>
  migrador.prisma.ajustePlataforma.deleteMany({ where: { clave: { in: CLAVES } } });

const entrar = async (email: string) =>
  accessTokenDe(await login(prueba.app, email, PASSWORD_DE_PRUEBA, ipNueva()));

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
  await migrador.prisma.usuario.update({
    where: { id: superadmin.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  token = await entrar(superadmin.email);
  const { usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  tokenAdmin = await entrar(usuario.email);
});

beforeEach(async () => {
  await borrarAjustes();
  prueba.canales.correo.correos.length = 0;
});

afterAll(async () => {
  await borrarAjustes();
  await prueba.cerrar();
  await migrador.cerrar();
});

type Metodo = 'GET' | 'POST' | 'PUT';
const pedir = (metodo: Metodo, url: string, payload?: object, t = token) =>
  prueba.app.inject({ method: metodo, url, headers: conToken(t), ...(payload ? { payload } : {}) });

const leer = async () => (await pedir('GET', '/v1/plataforma/ajustes')).json<AjustesPlataforma>();
const guardar = (cambios: object) => pedir('PUT', '/v1/plataforma/ajustes', cambios);
const muestra = () => pedir('POST', '/v1/plataforma/avisos/muestra');
const direccion = () => `alertas-${randomUUID().slice(0, 8)}@example.com`;

describe('los ajustes de los avisos', () => {
  it('parten apagados y sin correo', async () => {
    expect(await leer()).toMatchObject({ avisosVencimiento: false, correoAlertas: null });
  });

  it('se guardan por separado, y guardar uno no cambia el otro', async () => {
    const correo = direccion();
    const primero = await guardar({ avisosVencimiento: true });
    expect(primero.statusCode, primero.body).toBe(200);
    expect(primero.json()).toMatchObject({ avisosVencimiento: true, correoAlertas: null });

    const segundo = await guardar({ correoAlertas: `  ${correo.toUpperCase()}  ` });
    expect(segundo.statusCode, segundo.body).toBe(200);
    expect(segundo.json()).toMatchObject({ avisosVencimiento: true, correoAlertas: correo });

    await guardar({ avisosVencimiento: false });
    expect(await leer()).toMatchObject({ avisosVencimiento: false, correoAlertas: correo });
  });

  it('un correo no válido no se guarda, y nulo lo quita', async () => {
    for (const correoAlertas of ['no-es-un-correo', '']) {
      expect((await guardar({ correoAlertas })).statusCode, correoAlertas).toBe(400);
    }
    expect((await leer()).correoAlertas).toBeNull();

    await guardar({ correoAlertas: direccion() });
    const quitado = await guardar({ correoAlertas: null });
    expect(quitado.statusCode, quitado.body).toBe(200);
    expect((await leer()).correoAlertas).toBeNull();
  });

  it('un administrador de gimnasio no puede leer, guardar ni pedir la muestra', async () => {
    const respuestas = [
      await pedir('GET', '/v1/plataforma/ajustes', undefined, tokenAdmin),
      await pedir('PUT', '/v1/plataforma/ajustes', { avisosVencimiento: true }, tokenAdmin),
      await pedir('POST', '/v1/plataforma/avisos/muestra', undefined, tokenAdmin),
    ];

    expect(respuestas.map((r) => r.statusCode)).toEqual([403, 403, 403]);
    expect((await leer()).avisosVencimiento).toBe(false);
  });

  it('la dirección no sale en la auditoría, los registros ni la sesión de un gimnasio', async () => {
    const correo = direccion();
    await guardar({ avisosVencimiento: true });
    await guardar({ correoAlertas: correo });
    expect((await muestra()).statusCode).toBe(204);
    await guardar({ correoAlertas: null });
    await guardar({ correoAlertas: correo });

    const filas = await migrador.prisma.auditoria.findMany({
      where: { accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR },
      orderBy: { id: 'desc' },
      take: 4,
    });
    expect(filas.map((f) => f.datos)).toEqual([
      { clave: 'correo_alertas', definido: true },
      { clave: 'correo_alertas', definido: false },
      { clave: 'correo_alertas', definido: true },
      { clave: 'avisos_vencimiento', antes: false, despues: true },
    ]);
    const todas = await migrador.prisma.auditoria.findMany();
    expect(JSON.stringify(todas.map((f) => f.datos))).not.toContain(correo);
    expect(prueba.lineasLog.join('')).not.toContain(correo);

    const mia = await pedir('GET', '/v1/suscripcion', undefined, tokenAdmin);
    expect(mia.statusCode, mia.body).toBe(200);
    expect(mia.body).not.toContain(correo);
  });

  const filasDeAjustes = () =>
    migrador.prisma.auditoria.findMany({
      where: { accion: ACCIONES_AUDITORIA.AJUSTE_PLATAFORMA_EDITAR },
      orderBy: { id: 'desc' },
    });

  it('lo que no cambió no se guarda ni se audita', async () => {
    const correo = direccion();
    await guardar({ correoAlertas: correo });
    const antes = (await filasDeAjustes()).length;
    const ambos = { avisosVencimiento: true, correoAlertas: correo };

    expect((await guardar(ambos)).statusCode).toBe(200);

    const conUno = await filasDeAjustes();
    expect(conUno).toHaveLength(antes + 1);
    expect(conUno[0]?.datos).toEqual({ clave: 'avisos_vencimiento', antes: false, despues: true });

    const repetido = await guardar(ambos);

    expect(repetido.statusCode, repetido.body).toBe(200);
    expect(repetido.json()).toMatchObject(ambos);
    expect(await filasDeAjustes()).toHaveLength(antes + 1);

    // El interruptor llega igual y va primero: no puede impedir que se guarde lo que sí cambió.
    const conOtra = { avisosVencimiento: true, correoAlertas: direccion() };
    const cambiado = await guardar(conOtra);

    expect(cambiado.json()).toMatchObject(conOtra);
    const conDos = await filasDeAjustes();
    expect(conDos).toHaveLength(antes + 2);
    expect(conDos[0]?.datos).toEqual({ clave: 'correo_alertas', definido: true });
  });

  // El panel manda siempre los dos campos, y la primera vez ninguno tiene fila.
  it.each([
    [
      'el correo',
      { avisosVencimiento: false, correoAlertas: direccion() },
      { clave: 'correo_alertas', definido: true },
    ],
    [
      'el interruptor',
      { avisosVencimiento: true, correoAlertas: null },
      { clave: 'avisos_vencimiento', antes: false, despues: true },
    ],
  ])('la primera vez, cambiar solo %s anota solo eso', async (_cual, cambios, datos) => {
    const antes = (await filasDeAjustes()).length;

    const guardado = await guardar(cambios);

    expect(guardado.json()).toMatchObject(cambios);
    const despues = await filasDeAjustes();
    expect(despues).toHaveLength(antes + 1);
    expect(despues[0]?.datos).toEqual(datos);
  });
});

describe('la muestra', () => {
  it('manda el aviso y el resumen a la dirección guardada, cada vez con claves nuevas', async () => {
    const correo = direccion();
    await guardar({ correoAlertas: correo });

    const respuesta = await muestra();
    expect(respuesta.statusCode, respuesta.body).toBe(204);
    expect((await muestra()).statusCode).toBe(204);

    const enviados = prueba.canales.correo.correos;
    expect(enviados).toHaveLength(4);
    expect(enviados.every((e) => e.destino === correo)).toBe(true);
    expect(enviados[0]?.asunto).toMatch(
      /^\[Muestra\] Tu mensualidad de COREXA vence el \d{2}-\d{2}-\d{4}$/,
    );
    expect(enviados[0]?.texto).toContain('Hola Ana, la mensualidad de COREXA de Gimnasio Ejemplo');
    expect(enviados[0]?.texto).toContain('Plan: Básico');
    expect(enviados[0]?.texto).toContain('Monto: $39.990');
    expect(enviados[0]?.texto).toContain(`${prueba.config.APP_URL}/suscripcion`);
    expect(enviados[1]?.asunto).toMatch(/^\[Muestra\] COREXA: \d+ cosas que revisar$/);
    expect(enviados[1]?.texto).toContain('Gimnasio Ejemplo avisó que transfirió $39.990.');
    expect(enviados[1]?.texto).toContain('El aviso de vencimiento a Gimnasio Ejemplo no salió.');
    const claves = enviados.map((e) => e.claveIdempotencia);
    expect(new Set(claves).size).toBe(4);
    for (const clave of claves) expect(clave).toMatch(/^muestra-corexa-[0-9a-f-]{36}$/);
  });

  it('queda en la auditoría, sin la dirección', async () => {
    const pedidas = () =>
      migrador.prisma.auditoria.findMany({
        where: { accion: ACCIONES_AUDITORIA.AVISOS_COREXA_MUESTRA },
        orderBy: { id: 'desc' },
      });
    const antes = (await pedidas()).length;
    expect((await muestra()).statusCode).toBe(409);
    expect(await pedidas()).toHaveLength(antes);

    const correo = direccion();
    await guardar({ correoAlertas: correo });
    expect((await muestra()).statusCode).toBe(204);

    const despues = await pedidas();
    expect(despues).toHaveLength(antes + 1);
    expect(despues[0]?.usuarioId).not.toBeNull();
    expect(despues[0]?.gimnasioId).toBeNull();
    expect(JSON.stringify(despues[0]?.datos)).not.toContain(correo);
  });

  it('sin correo guardado responde 409 y no envía nada', async () => {
    const respuesta = await muestra();

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.body).toContain('Guarda primero el correo para alertas.');
    expect(prueba.canales.correo.correos).toHaveLength(0);
  });

  it('con un correo que no está permitido responde igual que sin correo', async () => {
    await guardar({ correoAlertas: direccion() });
    const permitido = prueba.canales.correoPermitido;
    prueba.canales.correoPermitido = () => false;
    try {
      const respuesta = await muestra();
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.body).toContain('Guarda primero el correo para alertas.');
      expect(prueba.canales.correo.correos).toHaveLength(0);
    } finally {
      prueba.canales.correoPermitido = permitido;
    }
  });

  it.each([
    ['rechazado', { reintentable: false }],
    ['sin_cupo', { reintentable: true, sinCupo: true }],
  ])(
    'si el proveedor no lo acepta (%s) responde 503 y registra la causa',
    async (codigo, fallo) => {
      const correo = direccion();
      await guardar({ correoAlertas: correo });
      // Una sola falla: si siguiera con el segundo correo, ese sí saldría.
      const delProveedor = `texto del proveedor sobre ${correo}`;
      prueba.canales.correo.programarFallo({ error: delProveedor, ...fallo });
      const antes = prueba.lineasLog.length;

      const respuesta = await muestra();

      expect(respuesta.statusCode).toBe(503);
      expect(respuesta.body).toContain(
        'No pudimos enviar la muestra. Revisa el correo e intenta de nuevo.',
      );
      expect(prueba.canales.correo.correos).toHaveLength(0);
      const registrado = prueba.lineasLog.slice(antes).join('');
      expect(registrado).toContain('no se pudo enviar la muestra');
      expect(registrado).toContain(`"error":"${codigo}"`);
      expect(registrado).not.toContain(correo);
      expect(registrado).not.toContain('texto del proveedor');
    },
  );
});
