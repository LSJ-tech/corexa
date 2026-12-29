import { createHmac, randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { crearGimnasioCompleto, crearSocio, type GimnasioCompleto } from '../../apoyo/fabricas.js';
import { conectarWhatsapp, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * Los avisos de Meta (diseño 2026-12-25, §6): entregas, fallas, BAJA y cambios en la cuenta.
 * Todo es inventado y nunca se llama a Meta.
 */
const SECRETO = 'secreto-de-prueba-de-meta';
const CLAVE = 'clave-de-verificacion-ficticia';
const VARIABLES = { META_APP_SECRET: SECRETO, WHATSAPP_AVISOS_CLAVE: CLAVE };
const RUTA = '/v1/whatsapp/avisos';
const HOY = parsearFechaISO('2026-12-10') as FechaISO;
/** Mediodía en Chile (horario de verano, UTC−3) del día HOY + dias. */
const instante = (dias = 0) => new Date(`${sumarDias(HOY, dias)}T15:00:00Z`);

const bd = conectarComoApp();
const migrador = conectarComoMigrador();
let aplicacion: AppDePrueba;
let g: GimnasioCompleto;
let numero: Numero;
let canales: CanalesFake;
let whatsapp: ReturnType<typeof envioWhatsappDePrueba>;
let contador = 0;

interface Numero {
  wabaId: string;
  phoneNumberId: string;
}

/** Identificadores como los de Meta: solo dígitos. */
function idMeta(): string {
  contador += 1;
  return `${Date.now()}${contador}`;
}

async function nuevoGimnasio(wabaId = idMeta()) {
  const creado = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.membresia.update({
    where: { id: creado.membresia.id },
    data: { estado: 'terminada' },
  });
  await conectarWhatsapp(migrador.prisma, creado.gimnasio.id);
  const ids: Numero = { wabaId, phoneNumberId: idMeta() };
  await migrador.prisma.cuentaWhatsapp.update({
    where: { gimnasioId: creado.gimnasio.id },
    data: ids,
  });
  return { ...creado, numero: ids };
}

beforeAll(async () => {
  aplicacion = await crearAppDePrueba(undefined, VARIABLES);
});

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  const creado = await nuevoGimnasio();
  g = creado;
  numero = creado.numero;
  canales = canalesFake();
  whatsapp = envioWhatsappDePrueba();
});

afterAll(async () => {
  await aplicacion.cerrar();
  await bd.cerrar();
  await migrador.cerrar();
});

interface Caso {
  dias?: number;
  correo?: boolean;
  telefono?: string;
}

async function socio(caso: Caso = {}, gimnasio: GimnasioCompleto = g) {
  const creado = await crearSocio(migrador.prisma, gimnasio.gimnasio.id);
  const email = `socia.${creado.id}@example.com`;
  const correo = caso.correo ?? false;
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      aceptaWhatsapp: true,
      aceptaWhatsappEn: new Date(),
      aceptaCorreo: correo,
      aceptaCorreoEn: correo ? new Date() : null,
      email,
      ...(caso.telefono ? { telefono: caso.telefono } : {}),
    },
  });
  const vencimiento = sumarDias(HOY, caso.dias ?? -1);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: gimnasio.gimnasio.id,
      socioId: creado.id,
      planId: gimnasio.plan.id,
      creadoPorId: gimnasio.admin.id,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
    },
  });
  return { id: creado.id, email, membresia };
}

function ejecutar(ahora: Date = instante()) {
  return ejecutarRecordatorios({
    prisma: bd.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    whatsapp,
    ahora,
    reloj: () => ahora,
    bloquear: () => bd.intentarBloqueo('prueba:whatsapp-avisos'),
  });
}

const filaDe = (membresia: { id: string }) =>
  migrador.prisma.recordatorio.findFirstOrThrow({ where: { membresiaId: membresia.id } });
const cuentaDe = (gimnasio: GimnasioCompleto = g) =>
  migrador.prisma.cuentaWhatsapp.findUniqueOrThrow({
    where: { gimnasioId: gimnasio.gimnasio.id },
  });
const socioDe = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const correosDelJob = () => canales.correo.enviados.map((m) => m.destino);
const alertasA = (email: string) =>
  aplicacion.canales.correo.correos.filter((correo) => correo.destino === email);
const auditoriaDe = (accion: string, gimnasio: GimnasioCompleto = g) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId: gimnasio.gimnasio.id, accion } });
/** Solo las de ese socio: el del gimnasio de prueba tiene el mismo celular y también se anota. */
const bajasDe = (id: string) =>
  migrador.prisma.auditoria.findMany({
    where: { entidadId: id, accion: ACCIONES_AUDITORIA.SOCIO_BAJA_WHATSAPP },
  });

// ---------------------------------------------------------------------------
// Lo que manda Meta
// ---------------------------------------------------------------------------
const cambio = (field: string, value: object, wabaId = numero.wabaId) => ({
  id: wabaId,
  time: Math.floor(Date.now() / 1000),
  changes: [{ field, value }],
});
const lote = (...entry: object[]) => ({ object: 'whatsapp_business_account', entry });

const mensajes = (contenido: object, numeroDe: Numero = numero) =>
  cambio(
    'messages',
    {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: numeroDe.phoneNumberId },
      ...contenido,
    },
    numeroDe.wabaId,
  );

function estado(
  status: string,
  datos: { referencia?: string; id?: string; codigo?: number; momento?: number } = {},
) {
  return {
    id: datos.id ?? `wamid.${randomUUID()}`,
    status,
    timestamp: String(datos.momento ?? Math.floor(Date.now() / 1000)),
    recipient_id: '56912345678',
    ...(datos.referencia === undefined ? {} : { biz_opaque_callback_data: datos.referencia }),
    ...(datos.codigo === undefined
      ? {}
      : { errors: [{ code: datos.codigo, title: 'Detalle de Meta +56912345678' }] }),
  };
}

const estados = (lista: object[], numeroDe?: Numero) =>
  lote(mensajes({ statuses: lista }, numeroDe));

const texto = (body: string, from = '56912345678', momento = Date.now()) => ({
  from,
  id: `wamid.${randomUUID()}`,
  timestamp: String(Math.floor(momento / 1000)),
  type: 'text',
  text: { body },
});

function enviar(cuerpo: string, firma: string | null, app: AppDePrueba = aplicacion) {
  return app.app.inject({
    method: 'POST',
    url: RUTA,
    remoteAddress: ipNueva(),
    headers: {
      'content-type': 'application/json',
      ...(firma === null ? {} : { 'x-hub-signature-256': firma }),
    },
    payload: cuerpo,
  });
}

const firmar = (cuerpo: string, secreto = SECRETO) =>
  `sha256=${createHmac('sha256', secreto).update(cuerpo).digest('hex')}`;

async function avisar(aviso: object) {
  const cuerpo = JSON.stringify(aviso);
  const respuesta = await enviar(cuerpo, firmar(cuerpo));
  expect(respuesta.statusCode).toBe(200);
  await aplicacion.esperarSegundoPlano();
  return respuesta;
}

/** Un socio con su aviso ya enviado por WhatsApp. */
async function enviado(caso: Caso = {}) {
  const creado = await socio(caso);
  await ejecutar();
  const fila = await filaDe(creado.membresia);
  expect(fila).toMatchObject({ estado: 'enviado', canal: 'whatsapp' });
  return { ...creado, fila };
}

// ---------------------------------------------------------------------------
describe('la verificación de la dirección', () => {
  const verificar = (consulta: Record<string, string>, app = aplicacion) =>
    app.app.inject({
      method: 'GET',
      url: `${RUTA}?${new URLSearchParams(consulta).toString()}`,
      remoteAddress: ipNueva(),
    });
  const correcta = {
    'hub.mode': 'subscribe',
    'hub.verify_token': CLAVE,
    'hub.challenge': '1158201444',
  };

  it('devuelve el desafío solo con la clave correcta', async () => {
    const respuesta = await verificar(correcta);

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.body).toBe('1158201444');
    expect(respuesta.headers['content-type']).toContain('text/plain');
  });

  it.each([
    { ...correcta, 'hub.verify_token': 'otra' },
    { ...correcta, 'hub.mode': 'unsubscribe' },
    { 'hub.mode': 'subscribe', 'hub.challenge': '1' },
  ])('%o no lo devuelve', async (consulta) => {
    const respuesta = await verificar(consulta);

    expect(respuesta.statusCode).toBe(403);
    expect(respuesta.body).not.toContain('1158201444');
  });

  it('la clave no queda en los registros', async () => {
    await verificar(correcta);
    await verificar({ ...correcta, 'hub.verify_token': `${CLAVE}-mala` });

    expect(aplicacion.lineasLog.join('')).not.toContain(CLAVE);
  });

  it.each([
    { WHATSAPP_MODO: 'apagado', ...VARIABLES },
    { META_APP_SECRET: SECRETO },
    { WHATSAPP_AVISOS_CLAVE: CLAVE },
  ] as Record<string, string>[])('con %o la ruta no existe', async (variables) => {
    const otra = await crearAppDePrueba(undefined, variables);
    try {
      expect((await verificar(correcta, otra)).statusCode).toBe(404);
      expect((await enviar('{}', firmar('{}'), otra)).statusCode).toBe(404);
    } finally {
      await otra.cerrar();
    }
  });
});

describe('la firma', () => {
  it('sin firma, con una falsa o sobre un cuerpo alterado responde 401 y no anota', async () => {
    const { membresia, fila } = await enviado();
    const cuerpo = JSON.stringify(estados([estado('delivered', { referencia: fila.id })]));

    const intentos = [
      await enviar(cuerpo, null),
      await enviar(cuerpo, firmar(cuerpo, 'otro-secreto')),
      await enviar(cuerpo, 'sha256=corta'),
      await enviar(cuerpo.replace('delivered', 'delivered '), firmar(cuerpo)),
    ];

    expect(intentos.map((r) => r.statusCode)).toEqual([401, 401, 401, 401]);
    expect((await filaDe(membresia)).entregadoEn).toBeNull();
  });

  it('un cuerpo firmado que no es JSON responde 200 y no queda en los registros', async () => {
    const cuerpo = '{"telefono": +56912345678 secreto';

    expect((await enviar(cuerpo, firmar(cuerpo))).statusCode).toBe(200);

    expect(aplicacion.lineasLog.join('')).not.toContain('56912345678');
  });

  it('acepta hasta 3 MB, y las demás rutas siguen leyendo JSON con su propio tope', async () => {
    const grande = JSON.stringify({ relleno: 'x'.repeat(2_000_000) });
    expect((await enviar(grande, firmar(grande))).statusCode).toBe(200);
    const enorme = JSON.stringify({ relleno: 'x'.repeat(3_200_000) });
    expect((await enviar(enorme, firmar(enorme))).statusCode).toBe(413);

    const login = await aplicacion.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      remoteAddress: ipNueva(),
      payload: { email: 'nadie@example.com', password: 'clave-de-prueba-larga' },
    });
    expect(login.statusCode).toBe(401);
  });
});

describe('entregas', () => {
  it.each(['delivered', 'read'])('"%s" anota la entrega y no toca el envío', async (status) => {
    const { membresia, fila } = await enviado();

    await avisar(estados([estado(status, { referencia: fila.id })]));

    const despues = await filaDe(membresia);
    expect(despues.entregadoEn).not.toBeNull();
    expect(despues).toMatchObject({ estado: 'enviado', canal: 'whatsapp', falloEntrega: null });
  });

  it('sin referencia se encuentra por el id del mensaje', async () => {
    const { membresia, fila } = await enviado();

    await avisar(estados([estado('delivered', { id: fila.proveedorMensajeId ?? '' })]));

    expect((await filaDe(membresia)).entregadoEn).not.toBeNull();
  });

  it('repetido y en desorden no cambia un resultado ya final', async () => {
    const { membresia, fila } = await enviado({ correo: true });
    const entregado = estados([estado('delivered', { referencia: fila.id })]);

    await avisar(entregado);
    const primera = await filaDe(membresia);
    await avisar(entregado);
    await avisar(estados([estado('failed', { referencia: fila.id, codigo: 131026 })]));
    await avisar(estados([estado('sent', { referencia: fila.id })]));

    expect(await filaDe(membresia)).toMatchObject({
      entregadoEn: primera.entregadoEn,
      falloEntrega: null,
    });
  });

  it('una entrega después de la falla la borra', async () => {
    const { membresia, fila } = await enviado();

    await avisar(estados([estado('failed', { referencia: fila.id, codigo: 131026 })]));
    expect((await filaDe(membresia)).falloEntrega).toBe('socio');
    await avisar(estados([estado('delivered', { referencia: fila.id })]));

    const despues = await filaDe(membresia);
    expect(despues.falloEntrega).toBeNull();
    expect(despues.entregadoEn).not.toBeNull();
  });

  it('un número desconocido o el número de otro gimnasio no anotan nada', async () => {
    const otro = await nuevoGimnasio();
    const { membresia, fila } = await enviado();
    const avisos = [estado('delivered', { referencia: fila.id })];

    await avisar(estados(avisos, { wabaId: numero.wabaId, phoneNumberId: idMeta() }));
    await avisar(estados(avisos, otro.numero));

    expect((await filaDe(membresia)).entregadoEn).toBeNull();
  });

  it('una fila que ya pasó a correo no se toca', async () => {
    const { membresia, fila } = await enviado();
    await migrador.prisma.recordatorio.update({
      where: { id: fila.id },
      data: { canal: 'correo' },
    });

    await avisar(
      estados([
        estado('delivered', { referencia: fila.id }),
        estado('failed', { referencia: fila.id, codigo: 131026 }),
      ]),
    );

    expect(await filaDe(membresia)).toMatchObject({ entregadoEn: null, falloEntrega: null });
  });

  it('un elemento malo no bota el lote', async () => {
    const { membresia, fila } = await enviado();

    await avisar(
      lote(
        null as unknown as object,
        { id: 5, changes: 'no' },
        mensajes({
          statuses: [
            null,
            estado('delivered', { referencia: 'no-es-un-id' }),
            estado('delivered', { id: 'wamid.\u0000' }),
            { status: 'delivered' },
            estado('delivered', { referencia: fila.id }),
          ],
        }),
      ),
    );

    expect((await filaDe(membresia)).entregadoEn).not.toBeNull();
  });

  it.each(['delivered', 'failed'])(
    '"%s" mientras la fila está enviándose no se pierde ni se pisa',
    async (status) => {
      const { membresia } = await socio({ correo: true });
      const original = whatsapp.proveedor.enviar.bind(whatsapp.proveedor);
      vi.spyOn(whatsapp.proveedor, 'enviar').mockImplementation(async (token, id, datos) => {
        const resultado = await original(token, id, datos);
        await avisar(estados([estado(status, { referencia: datos.referencia, codigo: 131026 })]));
        return resultado;
      });

      await ejecutar();

      const fila = await filaDe(membresia);
      expect(fila).toMatchObject({ estado: 'enviado', canal: 'whatsapp' });
      expect([fila.entregadoEn !== null, fila.falloEntrega]).toEqual(
        status === 'delivered' ? [true, null] : [false, 'socio'],
      );
    },
  );

  it('la prueba se anota solo en la cuenta del gimnasio de ese número', async () => {
    const otro = await nuevoGimnasio();
    const cuenta = await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { encendida: false, pruebaEntregadaEn: null, pruebaEnviadaEn: new Date() },
    });
    const prueba = estados([estado('delivered', { referencia: `prueba:${cuenta.id}` })]);

    await avisar(
      estados([estado('delivered', { referencia: `prueba:${cuenta.id}` })], otro.numero),
    );
    expect((await cuentaDe()).pruebaEntregadaEn).toBeNull();

    await avisar(prueba);
    const primera = (await cuentaDe()).pruebaEntregadaEn;
    expect(primera).not.toBeNull();
    await avisar(prueba);
    expect((await cuentaDe()).pruebaEntregadaEn).toEqual(primera);
  });
});

describe('falla tardía', () => {
  async function fallado(caso: Caso = {}, codigo = 131026) {
    const creado = await enviado(caso);
    await avisar(estados([estado('failed', { referencia: creado.fila.id, codigo })]));
    return creado;
  }

  it('sale por correo en la pasada siguiente, una sola vez', async () => {
    const { membresia, email } = await fallado({ correo: true });
    expect(correosDelJob()).toEqual([]);

    await ejecutar();
    await ejecutar();

    expect(correosDelJob()).toEqual([email]);
    expect(whatsapp.proveedor.enviados).toHaveLength(1);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'enviado',
      canal: 'correo',
      falloEntrega: 'socio',
    });
  });

  it('no sale si el socio ya pagó', async () => {
    const { membresia } = await fallado({ correo: true });
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 29)) },
    });

    await ejecutar();

    expect(correosDelJob()).toEqual([]);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'ya no corresponde',
      falloEntrega: 'socio',
    });
  });

  it('sin correo aceptado queda fallido y sin reintento', async () => {
    const { membresia } = await fallado();

    await ejecutar();
    await ejecutar();

    expect(correosDelJob()).toEqual([]);
    expect(whatsapp.proveedor.enviados).toHaveLength(1);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'fallido',
      canal: 'whatsapp',
      reintentable: false,
      falloEntrega: 'socio',
    });
  });

  it('con la tarjeta rechazada marca la cuenta y avisa al administrador una vez', async () => {
    const primero = await socio({ correo: true });
    const segundo = await socio({ correo: true });
    await ejecutar();
    const referencias = [
      (await filaDe(primero.membresia)).id,
      (await filaDe(segundo.membresia)).id,
    ];
    const aviso = estados(
      referencias.map((referencia) => estado('failed', { referencia, codigo: 131042 })),
    );

    await avisar(aviso);
    await avisar(aviso);

    expect((await cuentaDe()).problema).toBe('pago');
    expect(alertasA(g.admin.email)).toHaveLength(1);
    expect((await filaDe(primero.membresia)).falloEntrega).toBe('cuenta');
    await ejecutar();
    expect(correosDelJob()).toEqual([primero.email, segundo.email]);
  });

  it('un aviso repetido no vuelve a marcar un problema ya resuelto', async () => {
    const { fila } = await enviado();
    const aviso = estados([estado('failed', { referencia: fila.id, codigo: 131042 })]);
    await avisar(aviso);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { problema: null, problemaDesde: null },
    });

    await avisar(aviso);

    expect((await cuentaDe()).problema).toBeNull();
  });

  it('un mensaje que ya no está en Meta deja de usarse; los demás siguen', async () => {
    await fallado({}, 132015);

    const usables = await migrador.prisma.mensajeWhatsapp.findMany({
      where: { gimnasioId: g.gimnasio.id, estado: 'aprobado' },
      select: { nombre: true },
    });
    const nombres = usables.map((m) => m.nombre);
    expect(nombres).not.toContain('corexa_vencido_v1');
    expect(nombres).not.toContain('corexa_vencido_pago_v1');
    expect(nombres).toContain('corexa_moroso_v1');
    expect((await cuentaDe()).problema).toBeNull();
  });

  it('una prueba que falla por la tarjeta marca la cuenta; una vieja repetida, no', async () => {
    const cuenta = await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { pruebaEnviadaEn: new Date() },
    });
    const referencia = `prueba:${cuenta.id}`;
    const hace = Math.floor(Date.now() / 1000) - 3600;

    await avisar(estados([estado('failed', { referencia, codigo: 131042, momento: hace })]));
    expect((await cuentaDe()).problema).toBeNull();
    await avisar(estados([estado('failed', { referencia, codigo: 131042 })]));
    expect((await cuentaDe()).problema).toBe('pago');
  });
});

describe('BAJA', () => {
  const baja = (body: string, numeroDe?: Numero, from?: string) =>
    lote(mensajes({ messages: [texto(body, from)] }, numeroDe));

  it.each(['BAJA', 'baja.'])('"%s" quita el permiso y queda auditado', async (body) => {
    const creado = await socio();

    await avisar(baja(body));
    await avisar(baja(body));

    expect(await socioDe(creado.id)).toMatchObject({
      aceptaWhatsapp: false,
      aceptaWhatsappEn: null,
    });
    const auditoria = await bajasDe(creado.id);
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ entidad: 'socio', usuarioId: null, datos: {} });
    expect(aplicacion.whatsapp.enviados).toEqual([]);
  });

  it('"quiero darme de baja" no hace nada', async () => {
    const creado = await socio();

    await avisar(baja('quiero darme de baja'));

    expect((await socioDe(creado.id)).aceptaWhatsapp).toBe(true);
  });

  it('vale para quienes comparten el celular en ese gimnasio y no toca a otro', async () => {
    const otro = await nuevoGimnasio();
    const padre = await socio();
    const hija = await socio();
    const vecina = await socio({ telefono: '+56987654321' });
    const enOtro = await socio({}, otro);

    await avisar(baja('Baja'));

    const acepta = async (id: string) => (await socioDe(id)).aceptaWhatsapp;
    expect([await acepta(padre.id), await acepta(hija.id)]).toEqual([false, false]);
    expect([await acepta(vecina.id), await acepta(enOtro.id)]).toEqual([true, true]);
    expect(await auditoriaDe(ACCIONES_AUDITORIA.SOCIO_BAJA_WHATSAPP, otro)).toEqual([]);
  });

  it('cualquier otro mensaje no deja rastro en la base ni en los registros', async () => {
    const creado = await socio();
    const antes = [await socioDe(creado.id), await cuentaDe()];
    const auditorias = await migrador.prisma.auditoria.count();
    const lineas = aplicacion.lineasLog.length;

    await avisar(
      lote(
        mensajes({
          contacts: [{ wa_id: '56912345678', profile: { name: 'Nombre Privado' } }],
          messages: [
            texto('Mi clave secreta es 1234'),
            { from: '56912345678', type: 'image', image: { caption: 'baja' } },
          ],
        }),
      ),
    );

    expect([await socioDe(creado.id), await cuentaDe()]).toEqual(antes);
    expect(await migrador.prisma.auditoria.count()).toBe(auditorias);
    const registrado = aplicacion.lineasLog.slice(lineas).join('');
    for (const privado of ['56912345678', 'Nombre Privado', 'secreta', numero.phoneNumberId]) {
      expect(registrado).not.toContain(privado);
    }
  });
});

const CELULAR = '+56912345678';
const pedirBaja = (de: Numero = numero, momento?: number) =>
  avisar(lote(mensajes({ messages: [texto('BAJA', '56912345678', momento)] }, de)));

describe('BAJA con el gimnasio suspendido, desconectado o con otro número', () => {
  const desconectar = (gimnasio: GimnasioCompleto, hace = 0) =>
    migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: gimnasio.gimnasio.id },
      data: { encendida: false, tokenCifrado: null, desconectadaEn: new Date(Date.now() - hace) },
    });
  const cambiarNumero = (gimnasio: GimnasioCompleto, anterior: string) =>
    migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: gimnasio.gimnasio.id },
      data: { phoneNumberId: idMeta(), numerosAnteriores: [anterior] },
    });

  it.each([
    [
      'el gimnasio está suspendido',
      () =>
        migrador.prisma.gimnasio.update({ where: { id: g.gimnasio.id }, data: { activo: false } }),
    ],
    ['el número ya no es el conectado', () => cambiarNumero(g, numero.phoneNumberId)],
    ['el gimnasio se desconectó', () => desconectar(g)],
  ])('se anota aunque %s', async (_caso, preparar) => {
    const creado = await socio({ telefono: CELULAR });
    await preparar();

    await pedirBaja();

    const actual = await socioDe(creado.id);
    expect(actual).toMatchObject({ aceptaWhatsapp: false, aceptaWhatsappEn: null });
    expect(actual.whatsappBajaEn).not.toBeNull();
  });

  it('las entregas siguen exigiendo el número vigente', async () => {
    const creado = await enviado();
    await cambiarNumero(g, numero.phoneNumberId);

    await avisar(estados([estado('delivered', { referencia: creado.fila.id })]));

    expect((await filaDe(creado.membresia)).entregadoEn).toBeNull();
  });

  it('un número que pasó a otro gimnasio solo afecta al que lo tiene conectado', async () => {
    const mio = await socio({ telefono: CELULAR });
    const otro = await nuevoGimnasio();
    const suyo = await socio({ telefono: CELULAR }, otro);
    await cambiarNumero(g, numero.phoneNumberId);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: otro.gimnasio.id },
      data: { phoneNumberId: numero.phoneNumberId },
    });

    await pedirBaja();

    expect((await socioDe(suyo.id)).aceptaWhatsapp).toBe(false);
    expect((await socioDe(mio.id)).aceptaWhatsapp).toBe(true);
  });

  it('sin nadie conectado, vale para el que lo tuvo más recientemente', async () => {
    const mio = await socio({ telefono: CELULAR });
    await desconectar(g, 60_000);
    const otro = await nuevoGimnasio();
    const suyo = await socio({ telefono: CELULAR }, otro);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: otro.gimnasio.id },
      data: { phoneNumberId: numero.phoneNumberId },
    });
    await cambiarNumero(otro, numero.phoneNumberId);

    await pedirBaja();

    expect((await socioDe(suyo.id)).aceptaWhatsapp).toBe(false);
    expect((await socioDe(mio.id)).aceptaWhatsapp).toBe(true);
  });
});

describe('la fecha de la BAJA', () => {
  const HORA = 3_600_000;
  const permiso = (id: string, en: Date) =>
    migrador.prisma.socio.update({
      where: { id },
      data: { aceptaWhatsapp: true, aceptaWhatsappEn: en },
    });
  const segundoActual = () => Math.floor(Date.now() / 1000) * 1000;

  it('es la del mensaje de Meta', async () => {
    const creado = await socio({ telefono: CELULAR });
    const momento = segundoActual() - HORA;
    await permiso(creado.id, new Date(momento - HORA));

    await pedirBaja(numero, momento);

    expect((await socioDe(creado.id)).whatsappBajaEn).toEqual(new Date(momento));
  });

  it('nunca es posterior a ahora', async () => {
    const creado = await socio({ telefono: CELULAR });

    await pedirBaja(numero, Date.now() + 24 * HORA);

    const anotada = (await socioDe(creado.id)).whatsappBajaEn;
    expect(anotada?.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('una atrasada no quita un permiso dado después', async () => {
    const creado = await socio({ telefono: CELULAR });
    const dado = new Date(Date.now() - HORA);
    await permiso(creado.id, dado);

    await pedirBaja(numero, Date.now() - 2 * HORA);

    expect(await socioDe(creado.id)).toMatchObject({
      aceptaWhatsapp: true,
      aceptaWhatsappEn: dado,
      whatsappBajaEn: null,
    });
    expect(await bajasDe(creado.id)).toEqual([]);
  });

  it('también queda anotada en quien no tenía el permiso, y la más nueva manda', async () => {
    const creado = await socio({ telefono: CELULAR });
    await migrador.prisma.socio.update({
      where: { id: creado.id },
      data: { aceptaWhatsapp: false, aceptaWhatsappEn: null },
    });
    const segundo = segundoActual();

    await pedirBaja(numero, segundo - 2 * HORA);
    await pedirBaja(numero, segundo - HORA);
    await pedirBaja(numero, segundo - 3 * HORA);

    expect((await socioDe(creado.id)).whatsappBajaEn).toEqual(new Date(segundo - HORA));
    expect(await bajasDe(creado.id)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe('cambios en los mensajes', () => {
  const NOMBRE = 'corexa_vencido_v1';
  const mensajeDe = (gimnasio: GimnasioCompleto = g) =>
    migrador.prisma.mensajeWhatsapp.findUniqueOrThrow({
      where: { gimnasioId_nombre: { gimnasioId: gimnasio.gimnasio.id, nombre: NOMBRE } },
    });
  const plantilla = (field: string, value: object) =>
    lote(
      cambio(field, {
        message_template_id: 12345,
        message_template_name: NOMBRE,
        message_template_language: 'es',
        ...value,
      }),
    );

  it.each([
    ['REJECTED', 'rechazado', 'INVALID_FORMAT'],
    ['PAUSED', 'pausado', null],
    ['DISABLED', 'deshabilitado', null],
    ['APPROVED', 'aprobado', null],
  ])('%s lo deja %s', async (event, esperado, reason) => {
    await migrador.prisma.mensajeWhatsapp.updateMany({
      where: { gimnasioId: g.gimnasio.id },
      data: { estado: 'pendiente' },
    });

    await avisar(plantilla('message_template_status_update', { event, reason }));

    expect(await mensajeDe()).toMatchObject({ estado: esperado, motivo: reason });
  });

  it('vale para todos los gimnasios de la misma cuenta de Meta y para nadie más', async () => {
    const gemelo = await nuevoGimnasio(numero.wabaId);
    const ajeno = await nuevoGimnasio();

    await avisar(plantilla('message_template_status_update', { event: 'PAUSED' }));

    expect((await mensajeDe()).estado).toBe('pausado');
    expect((await mensajeDe(gemelo)).estado).toBe('pausado');
    expect((await mensajeDe(ajeno)).estado).toBe('aprobado');
  });

  it('si Meta lo pasa a promoción, ese aviso sale por correo', async () => {
    await avisar(
      plantilla('template_category_update', {
        previous_category: 'UTILITY',
        new_category: 'MARKETING',
      }),
    );
    const { email } = await socio({ correo: true });
    await ejecutar();

    expect((await mensajeDe()).categoria).toBe('MARKETING');
    expect(whatsapp.proveedor.enviados).toEqual([]);
    expect(correosDelJob()).toEqual([email]);
  });

  it('el anuncio de un cambio futuro todavía no lo cambia', async () => {
    await avisar(
      plantilla('template_category_update', {
        new_category: 'UTILITY',
        correct_category: 'MARKETING',
        category_update_timestamp: 1_900_000_000,
      }),
    );

    expect((await mensajeDe()).categoria).toBe('UTILITY');
  });
});

describe('cambios en la cuenta', () => {
  const cuentaMeta = (value: object, entrada = numero.wabaId) =>
    lote(cambio('account_update', value, entrada));
  const desconexion = () =>
    cuentaMeta(
      {
        event: 'PARTNER_REMOVED',
        waba_info: { waba_id: numero.wabaId, owner_business_id: '1' },
        disconnection_info: { reason: 'ACCOUNT_DISCONNECTED', initiated_by: 'USER' },
      },
      // En este evento `entry.id` es el de la empresa asociada, no el de la cuenta.
      '999',
    );

  it('la conexión cortada apaga, borra la clave y avisa una vez, a todos sus gimnasios', async () => {
    const gemelo = await nuevoGimnasio(numero.wabaId);
    const ajeno = await nuevoGimnasio();

    await avisar(desconexion());
    await avisar(desconexion());

    for (const gimnasio of [g, gemelo]) {
      const cuenta = await cuentaDe(gimnasio);
      expect(cuenta).toMatchObject({ encendida: false, tokenCifrado: null });
      expect(cuenta.desconectadaEn).not.toBeNull();
      expect(alertasA(gimnasio.admin.email)).toHaveLength(1);
      expect(await auditoriaDe(ACCIONES_AUDITORIA.WHATSAPP_CORTE_META, gimnasio)).toHaveLength(1);
    }
    expect(await cuentaDe(ajeno)).toMatchObject({ encendida: true, desconectadaEn: null });
  });

  it('un corte anterior a la conexión actual se ignora; sin hora, se aplica', async () => {
    const conectada = (await cuentaDe()).conectadaEn as Date;
    const [entrada] = desconexion().entry as [{ id: string; time: number; changes: object[] }];
    const atrasado = { ...entrada, time: Math.floor(conectada.getTime() / 1000) - 60 };

    await avisar(lote(atrasado));
    expect(await cuentaDe()).toMatchObject({ encendida: true, desconectadaEn: null });

    await avisar(lote({ id: entrada.id, changes: entrada.changes }));
    expect((await cuentaDe()).desconectadaEn).not.toBeNull();
  });

  it.each([
    {
      event: 'ACCOUNT_RESTRICTION',
      restriction_info: [{ restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING' }],
    },
    { event: 'ACCOUNT_RESTRICTION' },
    { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' } },
  ])('%o marca la cuenta como restringida y avisa una vez', async (value) => {
    await avisar(cuentaMeta(value));
    await avisar(cuentaMeta(value));

    expect(await cuentaDe()).toMatchObject({ problema: 'restringida', encendida: true });
    expect(alertasA(g.admin.email)).toHaveLength(1);
  });

  it.each([
    {
      event: 'ACCOUNT_RESTRICTION',
      restriction_info: [{ restriction_type: 'RESTRICTED_BUSINESS_INITIATED_CALLING' }],
    },
    { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE' } },
    { event: 'ACCOUNT_VIOLATION' },
    { event: 'VOLUME_BASED_PRICING_TIER_UPDATE' },
  ])('%o no cambia nada', async (value) => {
    await avisar(cuentaMeta(value));

    expect(await cuentaDe()).toMatchObject({ problema: null, encendida: true });
  });
});

describe('si falla la base', () => {
  it('responde 500 para que Meta reintente, sin datos en los registros', async () => {
    const lineas = aplicacion.lineasLog.length;
    const espia = vi
      .spyOn(aplicacion.prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('consulta con +56912345678'));
    const cuerpo = JSON.stringify(estados([estado('delivered', { referencia: randomUUID() })]));

    const respuesta = await enviar(cuerpo, firmar(cuerpo));

    espia.mockRestore();
    expect(respuesta.statusCode).toBe(500);
    expect(aplicacion.lineasLog.slice(lineas).join('')).not.toContain('56912345678');
  });

  it('la alerta al superadmin dice qué falló, no solo "Error"', async () => {
    const anotar = vi.spyOn(aplicacion.app.alertasCorexa, 'anotarError');
    const espia = vi.spyOn(aplicacion.prisma, '$queryRaw').mockRejectedValueOnce(new Error('x'));
    const cuerpo = JSON.stringify(estados([estado('delivered', { referencia: randomUUID() })]));

    await enviar(cuerpo, firmar(cuerpo));

    espia.mockRestore();
    expect(anotar).toHaveBeenCalledWith(
      expect.objectContaining({
        ruta: '/v1/whatsapp/avisos',
        tipo: 'AvisoDeWhatsappSinAnotar',
      }),
    );
    anotar.mockRestore();
  });

  it('tampoco pierde una restricción: responde 500 y el reintento la anota', async () => {
    const espia = vi
      .spyOn(aplicacion.prisma, '$transaction')
      .mockRejectedValueOnce(new Error('sin base'));
    const aviso = lote(cambio('account_update', { event: 'ACCOUNT_RESTRICTION' }));
    const cuerpo = JSON.stringify(aviso);

    const respuesta = await enviar(cuerpo, firmar(cuerpo));

    espia.mockRestore();
    expect(respuesta.statusCode).toBe(500);
    await avisar(aviso);
    expect((await cuentaDe()).problema).toBe('restringida');
  });
});
