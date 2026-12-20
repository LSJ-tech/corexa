import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type CobroCancelado,
  type EstadoCobroAutomatico,
  type EstadoPagina,
  type RespuestaSesion,
  type UrlInscripcion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { ErrorProveedorPagos } from '../../../src/modules/cobro-en-linea/proveedor.js';
import { inscribir } from '../../../src/modules/cobro-automatico/inscripcion.js';
import {
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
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
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * Inscribir y cancelar el cobro automático desde la página del socio (/pagar/<código>), el aviso
 * de suscripción de Mercado Pago y el interruptor del gimnasio. Todo contra el proveedor simulado.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

let direccion = 0;
/** Cada escenario usa su propia IP: así no comparten el límite de solicitudes. */
const otraIp = () => {
  direccion += 1;
  return `10.40.${String(Math.floor(direccion / 250))}.${String((direccion % 250) + 1)}`;
};

const PRECIO = 25_000;
const CORREO = 'socio@ejemplo.cl';

interface Opciones {
  /** El plan comercial incluye `cobro_automatico` (además de `cobro_en_linea`). */
  conFuncion?: boolean;
  /** El interruptor del gimnasio. */
  interruptor?: boolean;
  /** Cuántos días falta para el vencimiento (negativo: ya venció). */
  vencimientoEnDias?: number;
  precioEspecial?: number;
  precioPlan?: number;
  /** `null`: plan por días. */
  duracionMeses?: number | null;
  estado?: 'activa' | 'congelada' | 'terminada';
  vendedorId?: string;
}

/** Un gimnasio con plan mensual, un socio con membresía, su enlace de pago y la cuenta conectada. */
async function escenario(opciones: Opciones = {}) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones:
        opciones.conFuncion === false ? ['cobro_en_linea'] : ['cobro_en_linea', 'cobro_automatico'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  const duracionMeses = opciones.duracionMeses === undefined ? 1 : opciones.duracionMeses;
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: opciones.precioPlan ?? PRECIO,
      duracionDias: 30,
      duracionMeses,
    },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  await migrador.prisma.socio.update({ where: { id: socio.id }, data: { nombre: 'Camila' } });
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.id,
    estado: opciones.estado,
  });
  const dia = sumarDias(hoyEnChile(), opciones.vencimientoEnDias ?? 30);
  const vencimiento = fechaADate(dia);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento,
      ...(opciones.precioEspecial === undefined
        ? {}
        : { precioEspecial: opciones.precioEspecial, motivoPrecioEspecial: 'Convenio' }),
    },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, gimnasio.id, {
    encendido: true,
    vendedorId: opciones.vendedorId ?? prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      automaticoEncendido: opciones.interruptor !== false,
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  return { gimnasio, admin, plan, socio, membresia, vencimiento, dia, cuenta, enlace };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

const ver = (codigo: string, ip = otraIp()) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/pagar/${codigo}`,
    headers: { origin: origen },
    remoteAddress: ip,
  });

const automaticoDe = async (e: Escenario) =>
  (await ver(e.enlace.codigo)).json<{ automatico?: unknown }>().automatico;

const inscribirHttp = (codigo: string, cuerpo: unknown = { correo: CORREO }, ip = otraIp()) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/pagar/${codigo}/automatico`,
    headers: { origin: origen },
    remoteAddress: ip,
    payload: cuerpo as Record<string, unknown>,
  });

const cancelarHttp = (codigo: string, ip = otraIp()) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/pagar/${codigo}/automatico/cancelar`,
    headers: { origin: origen },
    remoteAddress: ip,
    payload: {},
  });

/** El aviso de Mercado Pago: sin sesión ni Origin, con el id de la suscripción. */
const avisar = (codigoAviso: string, id: string, tipo = 'subscription_preapproval') =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/cobro-en-linea/avisos/${codigoAviso}?data.id=${id}&type=${tipo}`,
    remoteAddress: otraIp(),
    payload: { action: 'updated', type: tipo, data: { id } },
  });

const suscripcionesDe = (membresiaId: string) =>
  migrador.prisma.suscripcionCobro.findMany({ where: { membresiaId }, orderBy: { id: 'asc' } });

const auditoriaDe = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: { startsWith: 'cobro_automatico.' } },
    orderBy: { id: 'asc' },
  });

/** Inscribe y deja la suscripción activa, como cuando el socio termina en Mercado Pago. */
async function inscribirYAutorizar(e: Escenario) {
  const respuesta = await inscribirHttp(e.enlace.codigo);
  expect(respuesta.statusCode).toBe(200);
  const [fila] = await suscripcionesDe(e.membresia.id);
  if (fila?.proveedorSuscripcionId === undefined || fila.proveedorSuscripcionId === null) {
    throw new Error('No se creó la suscripción.');
  }
  prueba.pagos.autorizar(fila.proveedorSuscripcionId);
  expect((await avisar(e.cuenta.codigoAviso, fila.proveedorSuscripcionId)).statusCode).toBe(200);
  return { id: fila.id, proveedorId: fila.proveedorSuscripcionId };
}

describe('lo que ve el socio (GET /v1/pagar/:codigo)', () => {
  it('al día con plan por meses ve disponible, con monto, periodo y la fecha del primer cargo', async () => {
    const e = await escenario();
    const estado = (await ver(e.enlace.codigo)).json<EstadoPagina>();
    expect(estado).toMatchObject({
      tipo: 'al_dia',
      automatico: {
        tipo: 'disponible',
        monto: PRECIO,
        periodoMeses: 1,
        desde: e.dia,
      },
    });
  });

  it('por vencer (mañana) ve disponible con su precio especial', async () => {
    const e = await escenario({ vencimientoEnDias: 1, precioEspecial: 10_000 });
    const estado = (await ver(e.enlace.codigo)).json<EstadoPagina>();
    expect(estado).toMatchObject({
      tipo: 'puede_pagar',
      automatico: { tipo: 'disponible', monto: 10_000, desde: sumarDias(hoyEnChile(), 1) },
    });
  });

  it('el mismo día del vencimiento no hay opción: el inicio tiene que ser mañana o después', async () => {
    const e = await escenario({ vencimientoEnDias: 0 });
    expect(await automaticoDe(e)).toBeNull();
    const intento = await inscribirHttp(e.enlace.codigo);
    expect(intento.statusCode).toBe(409);
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
  });

  it('vencido y moroso ven ponte_al_dia y no pueden inscribirse', async () => {
    for (const dias of [-2, -70]) {
      const e = await escenario({ vencimientoEnDias: dias });
      expect(await automaticoDe(e)).toEqual({ tipo: 'ponte_al_dia' });
      const intento = await inscribirHttp(e.enlace.codigo);
      expect(intento.statusCode).toBe(409);
      expect(intento.json<{ error: { mensaje: string } }>().error.mensaje).toContain(
        'Ponte al día',
      );
      expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
    }
  });

  it('un plan por días, un socio congelado o sin la función, o con el interruptor apagado, no ven la opción', async () => {
    const porDias = await escenario({ duracionMeses: null });
    expect(await automaticoDe(porDias)).toBeNull();
    expect((await inscribirHttp(porDias.enlace.codigo)).statusCode).toBe(409);

    const sinFuncion = await escenario({ conFuncion: false });
    expect(await automaticoDe(sinFuncion)).toBeNull();
    expect((await ver(sinFuncion.enlace.codigo)).json<EstadoPagina>().tipo).toBe('al_dia');

    const apagado = await escenario({ interruptor: false });
    expect(await automaticoDe(apagado)).toBeNull();

    const congelado = await escenario({ estado: 'congelada' });
    expect((await ver(congelado.enlace.codigo)).json<EstadoPagina>().tipo).toBe('recepcion');

    // Sin la función o con el interruptor apagado, inscribirse tampoco se puede (y no se nota por qué).
    for (const e of [sinFuncion, apagado]) {
      expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(404);
    }
    expect((await inscribirHttp(congelado.enlace.codigo)).statusCode).toBe(409);
    for (const e of [sinFuncion, apagado, congelado]) {
      expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
    }
  });

  it('por debajo del monto mínimo de Mercado Pago no hay opción, y inscribirse responde 409 con el motivo', async () => {
    const e = await escenario({ precioPlan: 900 });
    expect(await automaticoDe(e)).toBeNull();
    const intento = await inscribirHttp(e.enlace.codigo);
    expect(intento.statusCode).toBe(409);
    expect(intento.json<{ error: { mensaje: string } }>().error.mensaje).toContain('$950');
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
  });

  it('el enlace revocado da no_disponible y no deja inscribir ni cancelar', async () => {
    const e = await escenario();
    await migrador.prisma.enlacePago.update({
      where: { id: e.enlace.id },
      data: { revocadoEn: new Date() },
    });
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toEqual({ tipo: 'no_disponible' });
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(404);
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(404);
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
  });
});

describe('POST /v1/pagar/:codigo/automatico', () => {
  it('crea la inscripción pendiente, la crea en Mercado Pago con el correo y la referencia, y devuelve la dirección', async () => {
    const e = await escenario({ precioEspecial: 12_000 });

    const respuesta = await inscribirHttp(e.enlace.codigo);
    expect(respuesta.statusCode).toBe(200);
    const { urlInscripcion } = respuesta.json<UrlInscripcion>();
    expect(urlInscripcion).toMatch(/^https:\/\/pago\.simulado\/suscripcion\/susc-\d+$/);

    const [fila, ...otras] = await suscripcionesDe(e.membresia.id);
    expect(otras).toHaveLength(0);
    expect(fila).toMatchObject({
      estado: 'pendiente',
      monto: 12_000,
      periodoMeses: 1,
      proximoCargo: e.vencimiento,
      correoPagador: CORREO,
      enlaceId: e.enlace.id,
      desalineada: false,
      motivoCancelacion: null,
    });
    expect(fila?.proveedorSuscripcionId).toBe(urlInscripcion.split('/').pop());
    expect(fila?.sincronizadaEn).not.toBeNull();

    const remota = prueba.pagos.suscripciones.get(fila?.proveedorSuscripcionId ?? '');
    expect(remota).toMatchObject({
      estado: 'pendiente',
      monto: 12_000,
      referencia: `corexa-sus-${fila?.id ?? ''}`,
      datos: {
        periodoMeses: 1,
        inicio: e.dia,
        correoPagador: CORREO,
        urlVuelta: `${prueba.config.APP_URL}/pagar/${e.enlace.codigo}/automatico`,
        titulo: `Mensualidad ${e.gimnasio.nombre}`,
      },
    });
    expect(remota?.datos.urlAviso).toBe(
      `${prueba.config.API_URL}/v1/cobro-en-linea/avisos/${e.cuenta.codigoAviso}`,
    );

    // Todavía no hay tarjeta: la página no dice que esté activo.
    expect(await automaticoDe(e)).toMatchObject({ tipo: 'disponible' });
  });

  it('audita sin datos personales: ni el correo llega a la auditoría ni a los registros', async () => {
    const e = await escenario();
    expect(
      (await inscribirHttp(e.enlace.codigo, { correo: 'Persona.Rara@Ejemplo.cl' })).statusCode,
    ).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    expect(fila?.correoPagador).toBe('persona.rara@ejemplo.cl');

    const auditoria = await auditoriaDe(e.gimnasio.id);
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({
      accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INSCRIBIR,
      entidad: 'suscripcion_cobro',
      entidadId: fila?.id,
      usuarioId: null,
      datos: { monto: PRECIO, periodoMeses: 1 },
    });
    const todo = JSON.stringify([auditoria, prueba.lineasLog]).toLowerCase();
    expect(todo).not.toContain('persona.rara');
    expect(todo).not.toContain('ejemplo.cl');
  });

  it('un correo inválido responde 400 y no crea nada', async () => {
    const e = await escenario();
    for (const cuerpo of [{ correo: 'no-es-un-correo' }, {}, { correo: CORREO, monto: 1 }]) {
      const respuesta = await inscribirHttp(e.enlace.codigo, cuerpo);
      expect(respuesta.statusCode).toBe(400);
    }
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
  });

  it('si Mercado Pago falla responde 502, deja la inscripción desalineada y el reintento la reutiliza', async () => {
    const e = await escenario();
    prueba.pagos.fallarSiguiente(true);
    const fallida = await inscribirHttp(e.enlace.codigo);
    expect(fallida.statusCode).toBe(502);
    expect(JSON.stringify(fallida.json())).not.toContain(CORREO);

    const [primera] = await suscripcionesDe(e.membresia.id);
    expect(primera).toMatchObject({
      estado: 'pendiente',
      proveedorSuscripcionId: null,
      desalineada: true,
    });

    const reintento = await inscribirHttp(e.enlace.codigo);
    expect(reintento.statusCode).toBe(200);
    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      id: primera?.id,
      estado: 'pendiente',
      desalineada: false,
    });
    expect(filas[0]?.proveedorSuscripcionId).not.toBeNull();
    // Una sola inscripción auditada.
    expect(await auditoriaDe(e.gimnasio.id)).toHaveLength(1);
  });

  it('inscribirse otra vez con el mismo correo dentro de la hora devuelve la misma dirección y no crea otra suscripción', async () => {
    const e = await escenario();
    const primera = await inscribirHttp(e.enlace.codigo);
    expect(primera.statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    const antes = prueba.pagos.suscripciones.size;

    const segunda = await inscribirHttp(e.enlace.codigo);
    expect(segunda.statusCode).toBe(200);
    expect(segunda.json<UrlInscripcion>().urlInscripcion).toBe(
      primera.json<UrlInscripcion>().urlInscripcion,
    );

    expect(prueba.pagos.suscripciones.size).toBe(antes);
    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ id: fila?.id, estado: 'pendiente', desalineada: false });
    expect(prueba.pagos.suscripciones.get(fila?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'pendiente',
    );
    // Una sola inscripción auditada.
    expect(await auditoriaDe(e.gimnasio.id)).toHaveLength(1);
  });

  it('con otro correo descarta la anterior (expirada, cancelada en Mercado Pago) y deja una sola vigente', async () => {
    const e = await escenario();
    const primera = await inscribirHttp(e.enlace.codigo);
    expect(primera.statusCode).toBe(200);
    const segunda = await inscribirHttp(e.enlace.codigo, { correo: 'otro@ejemplo.cl' });
    expect(segunda.statusCode).toBe(200);
    expect(segunda.json<UrlInscripcion>().urlInscripcion).not.toBe(
      primera.json<UrlInscripcion>().urlInscripcion,
    );

    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(2);
    const [vieja, nueva] = filas;
    expect(vieja).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'expirada',
      desalineada: false,
    });
    expect(nueva).toMatchObject({
      estado: 'pendiente',
      correoPagador: 'otro@ejemplo.cl',
      desalineada: false,
    });
    expect(filas.filter((f) => f.estado !== 'cancelada')).toHaveLength(1);
    expect(prueba.pagos.suscripciones.get(vieja?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'cancelada',
    );
    expect(prueba.pagos.suscripciones.get(nueva?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'pendiente',
    );
  });

  it('una inscripción que existe en Mercado Pago con más de 55 minutos no se reutiliza: se descarta y se crea otra', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [vieja] = await suscripcionesDe(e.membresia.id);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: vieja?.id ?? '' },
      data: { creadoEn: new Date(Date.now() - 58 * 60_000) },
    });

    const otra = await inscribirHttp(e.enlace.codigo);
    expect(otra.statusCode).toBe(200);
    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas.map((f) => f.estado)).toEqual(['cancelada', 'pendiente']);
    expect(prueba.pagos.suscripciones.get(vieja?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'cancelada',
    );
  });

  it('si el socio ya autorizó la inscripción en Mercado Pago y aún no llega el aviso, inscribirse otra vez responde 409, la deja activa y no cancela nada', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    const proveedorId = fila?.proveedorSuscripcionId ?? '';
    prueba.pagos.autorizar(proveedorId);
    const antes = prueba.pagos.suscripciones.size;

    // Tanto con el mismo correo como con otro (el caso en que antes se descartaba).
    for (const correo of [CORREO, 'otro@ejemplo.cl']) {
      const respuesta = await inscribirHttp(e.enlace.codigo, { correo });
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json<{ error: { mensaje: string } }>().error.mensaje).toBe(
        'Tu cobro automático ya está activo.',
      );
    }

    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ id: fila?.id, estado: 'activa' });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('activa');
    // No se creó ninguna suscripción nueva en Mercado Pago ni se canceló la autorizada.
    expect(prueba.pagos.suscripciones.size).toBe(antes);
    const acciones = (await auditoriaDe(e.gimnasio.id)).map((a) => a.accion);
    expect(acciones).toEqual([
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INSCRIBIR,
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
    ]);
  });

  it('si Mercado Pago no responde al revisar la inscripción anterior, responde 502 y no descarta nada', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);

    prueba.pagos.fallarSiguiente(true);
    const respuesta = await inscribirHttp(e.enlace.codigo, { correo: 'otro@ejemplo.cl' });
    expect(respuesta.statusCode).toBe(502);

    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ id: fila?.id, estado: 'pendiente' });
    expect(prueba.pagos.suscripciones.get(fila?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'pendiente',
    );
  });

  it('una inscripción sin terminar con otro correo, o de más de una hora, se descarta en vez de reutilizarse', async () => {
    const e = await escenario();
    prueba.pagos.fallarSiguiente(false);
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(502);
    const [fallida] = await suscripcionesDe(e.membresia.id);

    // Otro correo.
    prueba.pagos.fallarSiguiente(true);
    expect((await inscribirHttp(e.enlace.codigo, { correo: 'otro@ejemplo.cl' })).statusCode).toBe(
      502,
    );
    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(2);
    expect(filas[0]).toMatchObject({
      id: fallida?.id,
      estado: 'cancelada',
      motivoCancelacion: 'expirada',
    });
    expect(filas[1]).toMatchObject({ estado: 'pendiente', correoPagador: 'otro@ejemplo.cl' });

    // De hace más de una hora.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: filas[1]?.id ?? '' },
      data: { creadoEn: new Date(Date.now() - 61 * 60_000) },
    });
    expect((await inscribirHttp(e.enlace.codigo, { correo: 'otro@ejemplo.cl' })).statusCode).toBe(
      200,
    );
    const despues = await suscripcionesDe(e.membresia.id);
    expect(despues.map((f) => f.estado)).toEqual(['cancelada', 'cancelada', 'pendiente']);
  });

  it('con el cobro automático ya activo responde 409 y no crea otra', async () => {
    const e = await escenario();
    await inscribirYAutorizar(e);
    const otra = await inscribirHttp(e.enlace.codigo);
    expect(otra.statusCode).toBe(409);
    expect(otra.json<{ error: { mensaje: string } }>().error.mensaje).toContain('activo');
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(1);
  });

  it('no mezcla socios: un enlace de otro socio no sirve para inscribir a este', async () => {
    const e = await escenario();
    const otro = await crearSocio(migrador.prisma, e.gimnasio.id);
    const enlaceAjeno = await crearEnlacePago(migrador.prisma, e.gimnasio.id, otro.id);

    const intento = enContexto(app.prisma, contextoDe(e.admin.id, e.gimnasio.id), (tx) =>
      inscribir(tx, {
        gimnasioId: e.gimnasio.id,
        enlaceId: enlaceAjeno.id,
        socioId: e.socio.id,
        correo: CORREO,
        ahora: new Date(),
      }),
    );
    await expect(intento).rejects.toMatchObject({ estadoHttp: 404 });
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(0);
  });

  it('límite por IP: más de 30 POST en 15 minutos responde 429, en cada ruta por separado', async () => {
    const e = await escenario();
    const ip = otraIp();
    for (let i = 0; i < 30; i += 1) {
      expect((await inscribirHttp(e.enlace.codigo, { correo: 'x' }, ip)).statusCode).toBe(400);
    }
    expect((await inscribirHttp(e.enlace.codigo, { correo: 'x' }, ip)).statusCode).toBe(429);
    // La cancelación cuenta aparte, y otra IP sigue pudiendo.
    expect((await cancelarHttp(e.enlace.codigo, ip)).statusCode).toBe(200);
    expect((await inscribirHttp(e.enlace.codigo, { correo: 'x' })).statusCode).toBe(400);

    const ipCancelar = otraIp();
    for (let i = 0; i < 30; i += 1) {
      expect((await cancelarHttp(e.enlace.codigo, ipCancelar)).statusCode).toBe(200);
    }
    expect((await cancelarHttp(e.enlace.codigo, ipCancelar)).statusCode).toBe(429);
  });
});

describe('el aviso de suscripción de Mercado Pago', () => {
  it('autorizada: la deja activa, toma el próximo cargo de Mercado Pago, la audita y la página dice "activo"', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);

    const [fila] = await suscripcionesDe(e.membresia.id);
    expect(fila).toMatchObject({
      id,
      estado: 'activa',
      proximoCargo: e.vencimiento,
      desalineada: false,
    });
    expect(await automaticoDe(e)).toEqual({
      tipo: 'activo',
      monto: PRECIO,
      proximoCargo: e.dia,
      llegaAMercadoPago: true,
    });
    // La página pública nunca devuelve el correo del pagador.
    expect((await ver(e.enlace.codigo)).body).not.toContain(CORREO);
    const acciones = (await auditoriaDe(e.gimnasio.id)).map((a) => a.accion);
    expect(acciones).toEqual([
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_INSCRIBIR,
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
    ]);

    // Repetido: no cambia nada ni se audita dos veces.
    expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
    expect(await auditoriaDe(e.gimnasio.id)).toHaveLength(2);
  });

  it('sin tarjeta (todavía pendiente en Mercado Pago) no cambia nada', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    expect(
      (await avisar(e.cuenta.codigoAviso, fila?.proveedorSuscripcionId ?? '')).statusCode,
    ).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('pendiente');
  });

  it('no depende del aviso: al abrir la página, una inscripción pendiente que Mercado Pago ya autorizó se activa', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    prueba.pagos.autorizar(fila?.proveedorSuscripcionId ?? '');

    expect(await automaticoDe(e)).toMatchObject({ tipo: 'activo', monto: PRECIO });
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('activa');
    expect((await auditoriaDe(e.gimnasio.id)).map((a) => a.accion)).toContain(
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
    );
  });

  it('si Mercado Pago no responde al abrir la página, la página se ve igual', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    prueba.pagos.fallarSiguiente(true);
    const respuesta = await ver(e.enlace.codigo);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<EstadoPagina>()).toMatchObject({ tipo: 'al_dia' });
  });

  it('cancelada en Mercado Pago: queda cancelada con motivo mercado_pago y se audita', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);
    await prueba.pagos.actualizarSuscripcion('t', proveedorId, { estado: 'cancelada' });

    expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    expect(fila).toMatchObject({
      id,
      estado: 'cancelada',
      motivoCancelacion: 'mercado_pago',
      canceladaPorId: null,
      desalineada: false,
    });
    expect(fila?.canceladaEn).not.toBeNull();
    const cancelaciones = (await auditoriaDe(e.gimnasio.id)).filter(
      (a) => a.accion === ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    );
    expect(cancelaciones).toHaveLength(1);
    expect(cancelaciones[0]?.datos).toEqual({ motivo: 'mercado_pago' });
    // Y el socio puede volver a inscribirse.
    expect(await automaticoDe(e)).toMatchObject({ tipo: 'disponible' });
  });

  it('el aviso de otra cuenta o de una suscripción ajena no cambia nada', async () => {
    const e = await escenario();
    const otro = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    const proveedorId = fila?.proveedorSuscripcionId ?? '';
    prueba.pagos.autorizar(proveedorId);

    // 1. El código de aviso de otro gimnasio: no encuentra la fila en ese gimnasio.
    expect((await avisar(otro.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
    // 2. Un id que Corexa no conoce.
    expect((await avisar(e.cuenta.codigoAviso, 'susc-desconocida')).statusCode).toBe(200);
    // 3. Un código de aviso que no existe.
    expect((await avisar('x'.repeat(22), proveedorId)).statusCode).toBe(200);
    // 4. Un tema que no es de suscripciones.
    expect((await avisar(e.cuenta.codigoAviso, proveedorId, 'plan')).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('pendiente');

    // 5. La cuenta de Mercado Pago del gimnasio ya no es la que creó la suscripción.
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { vendedorId: '999' },
    });
    expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('pendiente');
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { vendedorId: prueba.pagos.vendedorId },
    });

    // 6. Una suscripción que no lleva la referencia de esa fila.
    const ajena = await prueba.pagos.crearSuscripcion('t', {
      referencia: 'otra-referencia',
      titulo: 'x',
      monto: PRECIO,
      periodoMeses: 1,
      inicio: sumarDias(hoyEnChile(), 5),
      correoPagador: CORREO,
      urlAviso: 'https://a',
      urlVuelta: 'https://b',
    });
    prueba.pagos.autorizar(ajena.suscripcionId);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: fila?.id ?? '' },
      data: { proveedorSuscripcionId: ajena.suscripcionId },
    });
    expect((await avisar(e.cuenta.codigoAviso, ajena.suscripcionId)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('pendiente');
    expect(await auditoriaDe(e.gimnasio.id)).toHaveLength(1);
  });

  it('una activación que se cruza con una nueva inscripción no produce un error 500', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    const proveedorId = fila?.proveedorSuscripcionId ?? '';
    prueba.pagos.autorizar(proveedorId);

    const [aviso, inscripcion] = await Promise.all([
      avisar(e.cuenta.codigoAviso, proveedorId),
      inscribirHttp(e.enlace.codigo, { correo: 'otro@ejemplo.cl' }),
    ]);
    expect(aviso.statusCode).toBe(200);
    expect(inscripcion.statusCode).toBe(409);
    const filas = await suscripcionesDe(e.membresia.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]?.estado).toBe('activa');
  });

  it('con el cobro apagado en la instalación responde 503 al aviso de una suscripción, para que se repita', async () => {
    const apagada = await crearAppDePrueba(undefined, { PAGOS_MODO: 'apagado' });
    try {
      const respuesta = await apagada.app.inject({
        method: 'POST',
        url: '/v1/cobro-en-linea/avisos/abc?data.id=susc-1&type=subscription_preapproval',
        remoteAddress: otraIp(),
        payload: {},
      });
      expect(respuesta.statusCode).toBe(503);
    } finally {
      await apagada.cerrar();
    }
  });
});

describe('POST /v1/pagar/:codigo/automatico/cancelar', () => {
  const sincronizar = (e: Escenario, id: string) =>
    sincronizarSuscripcion(
      { prisma: app.prisma, proveedor: prueba.pagos, config: prueba.config, ahora: new Date() },
      e.gimnasio.id,
      id,
    );

  it('cancela la suscripción activa: cancelada con motivo socio, y Mercado Pago la ve cancelada', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);

    const respuesta = await cancelarHttp(e.enlace.codigo);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<CobroCancelado>()).toEqual({ cancelado: true });

    const [fila] = await suscripcionesDe(e.membresia.id);
    expect(fila).toMatchObject({
      id,
      estado: 'cancelada',
      motivoCancelacion: 'socio',
      canceladaPorId: null,
      desalineada: false,
    });
    expect(fila?.canceladaEn).not.toBeNull();
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');

    const cancelaciones = (await auditoriaDe(e.gimnasio.id)).filter(
      (a) => a.accion === ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    );
    expect(cancelaciones).toHaveLength(1);
    expect(cancelaciones[0]).toMatchObject({ datos: { motivo: 'socio' }, usuarioId: null });
    expect(JSON.stringify(cancelaciones)).not.toContain(CORREO);

    // Ya cancelada, la página ofrece inscribirse de nuevo, y se puede.
    expect(await automaticoDe(e)).toMatchObject({ tipo: 'disponible' });
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect(await suscripcionesDe(e.membresia.id)).toHaveLength(2);
  });

  it('si Mercado Pago falla, igual queda cancelada en Corexa y desalineada para que la tarea la termine', async () => {
    const e = await escenario();
    const { proveedorId } = await inscribirYAutorizar(e);

    prueba.pagos.fallarSiguiente(true);
    const respuesta = await cancelarHttp(e.enlace.codigo);
    expect(respuesta.statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      desalineada: true,
    });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('activa');
    expect(await automaticoDe(e)).toMatchObject({ tipo: 'disponible' });
  });

  it('cancela una inscripción sin terminar, y cancelar sin nada que cancelar no es un error', async () => {
    const e = await escenario();
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);

    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'socio',
    });
    expect(prueba.pagos.suscripciones.get(fila?.proveedorSuscripcionId ?? '')?.estado).toBe(
      'cancelada',
    );
  });

  it('cancela todas las suscripciones vivas del socio, también la de una membresía anterior ya terminada', async () => {
    const e = await escenario();
    // Una inscripción que quedó pendiente en una membresía anterior, ya terminada.
    const anterior = await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: e.socio.id,
      planId: e.plan.id,
      creadoPorId: e.admin.id,
      estado: 'terminada',
    });
    const vieja = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: anterior.id,
      enlaceId: e.enlace.id,
      estado: 'pendiente',
    });
    const { id, proveedorId } = await inscribirYAutorizar(e);

    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);

    const actual = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });
    const antigua = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
      where: { id: vieja.id },
    });
    for (const fila of [actual, antigua]) {
      expect(fila).toMatchObject({
        estado: 'cancelada',
        motivoCancelacion: 'socio',
        canceladaPorId: null,
        desalineada: false,
      });
    }
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
    const cancelaciones = (await auditoriaDe(e.gimnasio.id)).filter(
      (a) => a.accion === ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
    );
    expect(cancelaciones.map((a) => a.entidadId).sort()).toEqual([id, vieja.id].sort());
  });

  it('una cancelación que Mercado Pago no recibió no se deshace si después el socio autoriza allá', async () => {
    const e = await escenario();
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
    const [fila] = await suscripcionesDe(e.membresia.id);
    const proveedorId = fila?.proveedorSuscripcionId ?? '';

    prueba.pagos.fallarSiguiente(true);
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      desalineada: true,
    });

    // El socio termina de inscribir su tarjeta en la dirección que ya tenía, y llega el aviso.
    prueba.pagos.autorizar(proveedorId);
    expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
    expect((await ver(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'socio',
    });
    expect(await automaticoDe(e)).toMatchObject({ tipo: 'disponible' });
    expect(
      (await auditoriaDe(e.gimnasio.id)).some(
        (a) => a.accion === ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
      ),
    ).toBe(false);

    // La sincronización pendiente termina de cancelarla allá.
    expect((await sincronizar(e, fila?.id ?? '')).alineada).toBe(true);
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
  });

  it('el socio puede cancelar aunque el gimnasio haya apagado el cobro', async () => {
    const e = await escenario();
    const { proveedorId } = await inscribirYAutorizar(e);
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { automaticoEncendido: false, encendido: false },
    });

    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('cancelada');
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
  });

  it('un socio no cancela la suscripción de otro', async () => {
    const e = await escenario();
    await inscribirYAutorizar(e);
    const otro = await crearSocio(migrador.prisma, e.gimnasio.id);
    const enlaceAjeno = await crearEnlacePago(migrador.prisma, e.gimnasio.id, otro.id);

    expect((await cancelarHttp(enlaceAjeno.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('activa');
  });
});

describe('el socio con un cobro en curso siempre puede cancelar', () => {
  const revisarHttp = (codigo: string) =>
    prueba.app.inject({
      method: 'POST',
      url: `/v1/pagar/${codigo}/automatico/revisar`,
      headers: { origin: origen },
      remoteAddress: otraIp(),
      payload: {},
    });

  const quitarFuncion = (e: Escenario) =>
    migrador.prisma.planComercial.updateMany({
      where: { suscripciones: { some: { gimnasioId: e.gimnasio.id } } },
      data: { funciones: ['cobro_en_linea'] },
    });

  /** Lo que la página dice del cobro en curso: tiene que poder verse y cancelarse. */
  const ACTIVO = { tipo: 'activo', monto: PRECIO, llegaAMercadoPago: true };

  it('sin la función en el plan: sigue viendo el cobro activo (sin ofrecer inscribirse) y cancela', async () => {
    const e = await escenario();
    const { proveedorId } = await inscribirYAutorizar(e);
    await quitarFuncion(e);

    const estado = (await ver(e.enlace.codigo)).json<EstadoPagina>();
    expect(estado).toMatchObject({
      tipo: 'al_dia',
      automatico: { ...ACTIVO, proximoCargo: e.dia },
    });

    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'socio',
      desalineada: false,
    });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
    // Ya cancelado, el gimnasio no lo ofrece: no hay nada más que mostrar.
    expect(await automaticoDe(e)).toBeNull();
  });

  it('con el cobro en línea apagado: la página solo deja cancelar, sin pagar ni inscribirse', async () => {
    const e = await escenario();
    const { proveedorId } = await inscribirYAutorizar(e);
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { encendido: false, automaticoEncendido: false },
    });

    const respuesta = await ver(e.enlace.codigo);
    expect(respuesta.json<EstadoPagina>()).toEqual({
      tipo: 'solo_cancelar',
      nombre: 'Camila',
      gimnasio: e.gimnasio.nombre,
      automatico: { ...ACTIVO, proximoCargo: e.dia },
    });
    // Nada más del socio que lo que la página ya mostraba.
    expect(respuesta.body).not.toContain(e.socio.rut);
    expect(respuesta.body).not.toContain(CORREO);
    // Pagar o inscribirse no se puede en este estado.
    expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(404);

    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('cancelada');
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
    // Sin cobro en curso y sin pago en línea, la página vuelve a verse como cualquier otra no disponible.
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toEqual({ tipo: 'no_disponible' });
  });

  it('con el plan sin cobro en línea: solo cancelar, y la cancelación llega a Mercado Pago', async () => {
    const e = await escenario();
    const { proveedorId } = await inscribirYAutorizar(e);
    await migrador.prisma.planComercial.updateMany({
      where: { suscripciones: { some: { gimnasioId: e.gimnasio.id } } },
      data: { funciones: [] },
    });

    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toMatchObject({
      tipo: 'solo_cancelar',
      automatico: { tipo: 'activo' },
    });
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
  });

  it('con el token rechazado: lo ve y cancela en Corexa, avisándole que Mercado Pago no lo recibe todavía', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);
    // La renovación del token ya la rechazó Mercado Pago: el cobro quedó apagado y el token vence pronto.
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: {
        encendido: false,
        automaticoEncendido: false,
        tokenExpiraEn: new Date(Date.now() + 24 * 3_600_000),
      },
    });
    const renovar = vi
      .spyOn(prueba.pagos, 'renovar')
      .mockRejectedValue(new ErrorProveedorPagos(false));
    try {
      expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toMatchObject({
        tipo: 'solo_cancelar',
        automatico: { tipo: 'activo', llegaAMercadoPago: false },
      });

      const respuesta = await cancelarHttp(e.enlace.codigo);
      expect(respuesta.statusCode, respuesta.body).toBe(200);
      // Queda cancelada en Corexa y pendiente de llevarla a Mercado Pago, que todavía la cobra.
      expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
        id,
        estado: 'cancelada',
        desalineada: true,
      });
      expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('activa');
      expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toEqual({ tipo: 'no_disponible' });
    } finally {
      renovar.mockRestore();
    }
  });

  it('con la cuenta desconectada también ve el cobro y cancela, avisando que Mercado Pago no lo recibe', async () => {
    const e = await escenario();
    await inscribirYAutorizar(e);
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: {
        encendido: false,
        automaticoEncendido: false,
        vendedorId: null,
        accessTokenCifrado: null,
        refreshTokenCifrado: null,
        tokenExpiraEn: null,
      },
    });
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toMatchObject({
      tipo: 'solo_cancelar',
      automatico: { tipo: 'activo', llegaAMercadoPago: false },
    });
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
      estado: 'cancelada',
      desalineada: true,
    });
  });

  it('un socio que pasa por recepción (congelado) y tiene un cobro en curso lo ve y lo cancela', async () => {
    const e = await escenario();
    await inscribirYAutorizar(e);
    await migrador.prisma.membresia.update({
      where: { id: e.membresia.id },
      data: { estado: 'congelada' },
    });
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toMatchObject({
      tipo: 'solo_cancelar',
      automatico: { tipo: 'activo' },
    });
    expect((await cancelarHttp(e.enlace.codigo)).statusCode).toBe(200);
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>().tipo).toBe('recepcion');
  });

  it('sin cobro en curso, el estado sin pago en línea sigue siendo no_disponible, igual que un enlace inexistente', async () => {
    const e = await escenario();
    await migrador.prisma.cuentaCobro.update({
      where: { id: e.cuenta.id },
      data: { encendido: false, automaticoEncendido: false },
    });
    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toEqual({ tipo: 'no_disponible' });
  });

  describe('una inscripción sin terminar no se activa en un gimnasio que ya no ofrece el cobro automático', () => {
    /** El socio autoriza en Mercado Pago, pero antes de que Corexa se entere el gimnasio cambia. */
    async function autorizadaSinAviso(e: Escenario) {
      expect((await inscribirHttp(e.enlace.codigo)).statusCode).toBe(200);
      const [fila] = await suscripcionesDe(e.membresia.id);
      const proveedorId = fila?.proveedorSuscripcionId ?? '';
      prueba.pagos.autorizar(proveedorId);
      return { id: fila?.id ?? '', proveedorId };
    }

    it('sin la función en el plan: se cancela (motivo gimnasio) en Corexa y en Mercado Pago, y el socio ve "no se pudo activar"', async () => {
      const e = await escenario();
      const { id, proveedorId } = await autorizadaSinAviso(e);
      await quitarFuncion(e);

      expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
      expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
        id,
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
        canceladaPorId: null,
        desalineada: false,
      });
      expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');

      const acciones = await auditoriaDe(e.gimnasio.id);
      expect(acciones.map((a) => a.accion)).not.toContain(
        ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
      );
      const cancelacion = acciones.find(
        (a) => a.accion === ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
      );
      expect(cancelacion).toMatchObject({ entidadId: id, datos: { motivo: 'gimnasio' } });

      const resultado = await revisarHttp(e.enlace.codigo);
      expect(resultado.json()).toEqual({ estado: 'no_activado' });
    });

    it('al volver a la página, antes del aviso: tampoco se activa', async () => {
      const e = await escenario();
      const { id, proveedorId } = await autorizadaSinAviso(e);
      await quitarFuncion(e);

      // Sin la función el gimnasio no ofrece nada: la página no revisa la inscripción, pero el aviso sí.
      await ver(e.enlace.codigo);
      expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
      expect((await suscripcionesDe(e.membresia.id))[0]?.id).toBe(id);
      expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('cancelada');
    });

    it('con el interruptor del gimnasio apagado se trata igual que un apagado: se cancela', async () => {
      // Apagar el interruptor ya cancela las inscripciones sin terminar; una que se les escapó (por
      // ejemplo la renovación rechazada apaga sin cancelar) recibe el mismo trato al llegar la activación.
      const e = await escenario();
      const { id, proveedorId } = await autorizadaSinAviso(e);
      await migrador.prisma.cuentaCobro.update({
        where: { id: e.cuenta.id },
        data: { automaticoEncendido: false },
      });

      expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
      expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
        id,
        estado: 'cancelada',
        motivoCancelacion: 'gimnasio',
        desalineada: false,
      });
      expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('cancelada');
    });

    it('si Mercado Pago no responde al cancelar, queda cancelada y desalineada para que la tarea la termine', async () => {
      const e = await escenario();
      const { proveedorId } = await autorizadaSinAviso(e);
      await quitarFuncion(e);
      const fallar = vi
        .spyOn(prueba.pagos, 'actualizarSuscripcion')
        .mockRejectedValueOnce(new ErrorProveedorPagos(true));
      try {
        expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
        expect((await suscripcionesDe(e.membresia.id))[0]).toMatchObject({
          estado: 'cancelada',
          motivoCancelacion: 'gimnasio',
          desalineada: true,
        });
        expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).not.toBe('cancelada');
      } finally {
        fallar.mockRestore();
      }
    });

    it('con la función puesta, la activación sigue funcionando igual', async () => {
      const e = await escenario();
      const { proveedorId } = await autorizadaSinAviso(e);
      expect((await avisar(e.cuenta.codigoAviso, proveedorId)).statusCode).toBe(200);
      expect((await suscripcionesDe(e.membresia.id))[0]?.estado).toBe('activa');
      expect((await revisarHttp(e.enlace.codigo)).json()).toEqual({ estado: 'activado' });
    });
  });
});

describe('PUT /v1/cobro-en-linea/automatico', () => {
  async function conSesion(gimnasioId: string, rol: 'admin' | 'staff' | 'entrenador') {
    const usuario = await crearUsuario(migrador.prisma, { gimnasioId, rol });
    await migrador.prisma.usuario.update({
      where: { id: usuario.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    return accessTokenDe(await login(prueba.app, usuario.email, PASSWORD_DE_PRUEBA, ipNueva()));
  }

  const poner = (token: string, encendido: boolean) =>
    prueba.app.inject({
      method: 'PUT',
      url: '/v1/cobro-en-linea/automatico',
      headers: conToken(token),
      payload: { encendido },
    });

  async function gimnasioConCuenta(opciones: { funcion?: boolean; cobro?: boolean } = {}) {
    const e = await escenario({ conFuncion: opciones.funcion, interruptor: false });
    if (opciones.cobro === false) {
      await migrador.prisma.cuentaCobro.update({
        where: { id: e.cuenta.id },
        data: { encendido: false },
      });
    }
    return { ...e, token: await conSesion(e.gimnasio.id, 'admin') };
  }

  const interruptorDe = async (gimnasioId: string) =>
    (await migrador.prisma.cuentaCobro.findUniqueOrThrow({ where: { gimnasioId } }))
      .automaticoEncendido;

  it('el administrador lo enciende y lo apaga, y queda auditado sin datos personales', async () => {
    const g = await gimnasioConCuenta();

    const encendido = await poner(g.token, true);
    expect(encendido.statusCode).toBe(200);
    expect(encendido.json<EstadoCobroAutomatico>()).toEqual({
      incluida: true,
      encendido: true,
      vivos: 0,
      sinTerminar: 0,
      llegaAMercadoPago: true,
    });
    expect(await interruptorDe(g.gimnasio.id)).toBe(true);
    // Repetir no anota nada nuevo.
    expect((await poner(g.token, true)).statusCode).toBe(200);

    const apagado = await poner(g.token, false);
    expect(apagado.json<EstadoCobroAutomatico>()).toEqual({
      incluida: true,
      encendido: false,
      vivos: 0,
      sinTerminar: 0,
      llegaAMercadoPago: true,
    });
    expect(await interruptorDe(g.gimnasio.id)).toBe(false);

    const acciones = (await auditoriaDe(g.gimnasio.id)).map((a) => a.accion);
    expect(acciones).toEqual([
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ENCENDER,
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_APAGAR,
    ]);
  });

  it('encenderlo sin el cobro en línea encendido, o sin la función en el plan, responde 409 y no cambia nada', async () => {
    const sinCobro = await gimnasioConCuenta({ cobro: false });
    const sinCobroRespuesta = await poner(sinCobro.token, true);
    expect(sinCobroRespuesta.statusCode).toBe(409);
    expect(sinCobroRespuesta.json<{ error: { codigo: string } }>().error.codigo).toBe(
      CODIGOS_ERROR.CONFLICTO,
    );
    expect(await interruptorDe(sinCobro.gimnasio.id)).toBe(false);

    const sinFuncion = await gimnasioConCuenta({ funcion: false });
    const sinFuncionRespuesta = await poner(sinFuncion.token, true);
    expect(sinFuncionRespuesta.statusCode).toBe(409);
    expect(await interruptorDe(sinFuncion.gimnasio.id)).toBe(false);

    // Apagarlo siempre se puede.
    expect((await poner(sinFuncion.token, false)).statusCode).toBe(200);
    expect(await auditoriaDe(sinFuncion.gimnasio.id)).toHaveLength(0);
  });

  it('staff, entrenador y soporte reciben 403', async () => {
    const g = await gimnasioConCuenta();
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    await migrador.prisma.usuario.update({
      where: { id: superadmin.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    const tokenSuperadmin = accessTokenDe(
      await login(prueba.app, superadmin.email, PASSWORD_DE_PRUEBA, ipNueva()),
    );
    const entrada = await prueba.app.inject({
      method: 'POST',
      url: `/v1/auth/soporte/${g.gimnasio.id}`,
      headers: conToken(tokenSuperadmin),
    });
    expect(entrada.statusCode).toBe(200);
    const soporte = entrada.json<RespuestaSesion>().accessToken;

    const tokens = [
      await conSesion(g.gimnasio.id, 'staff'),
      await conSesion(g.gimnasio.id, 'entrenador'),
      soporte,
    ];
    for (const token of tokens) {
      expect((await poner(token, true)).statusCode).toBe(403);
    }
    expect(await interruptorDe(g.gimnasio.id)).toBe(false);
  });

  it('un administrador no toca el interruptor de otro gimnasio y un cuerpo inválido responde 400', async () => {
    const a = await gimnasioConCuenta();
    const b = await gimnasioConCuenta();
    expect((await poner(a.token, true)).statusCode).toBe(200);
    expect(await interruptorDe(b.gimnasio.id)).toBe(false);
    const invalido = await prueba.app.inject({
      method: 'PUT',
      url: '/v1/cobro-en-linea/automatico',
      headers: conToken(a.token),
      payload: { encendido: 'si' },
    });
    expect(invalido.statusCode).toBe(400);
  });
});

describe('aislamiento', () => {
  it('una fila de suscripción de otro gimnasio no se ve con el contexto de este', async () => {
    const a = await escenario();
    const b = await escenario();
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: b.gimnasio.id,
      membresiaId: b.membresia.id,
      enlaceId: b.enlace.id,
    });
    const vistas = await enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), (tx) =>
      tx.suscripcionCobro.count(),
    );
    expect(vistas).toBe(0);
  });
});

describe('sincronizarSuscripcion', () => {
  const dependencias = (fallas: unknown[] = []): DependenciasSincronizacion => ({
    prisma: app.prisma,
    proveedor: prueba.pagos,
    config: prueba.config,
    ahora: new Date(),
    alFallar: (error) => fallas.push(error),
  });

  const sincronizar = (e: Escenario, id: string, fallas: unknown[] = []) =>
    sincronizarSuscripcion(dependencias(fallas), e.gimnasio.id, id);

  it('lleva a Mercado Pago el monto y el estado de la fila y la deja alineada', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);

    await migrador.prisma.suscripcionCobro.update({
      where: { id },
      data: { monto: 20_000, estado: 'pausada', desalineada: true },
    });
    const resultado = await sincronizar(e, id);
    expect(resultado.alineada).toBe(true);
    expect(prueba.pagos.suscripciones.get(proveedorId)).toMatchObject({
      estado: 'pausada',
      monto: 20_000,
    });
    const fila = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });
    expect(fila.desalineada).toBe(false);
    expect(fila.sincronizadaEn).not.toBeNull();

    // Reanudar.
    await migrador.prisma.suscripcionCobro.update({
      where: { id },
      data: { estado: 'activa', desalineada: true },
    });
    expect((await sincronizar(e, id)).alineada).toBe(true);
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('activa');
  });

  it('si Mercado Pago ignora el cambio o falla, la fila queda desalineada y no se lanza error', async () => {
    const e = await escenario();
    const { id, proveedorId } = await inscribirYAutorizar(e);
    await migrador.prisma.suscripcionCobro.update({
      where: { id },
      data: { estado: 'pausada', desalineada: true },
    });

    const fallas: unknown[] = [];
    prueba.pagos.ignorarSiguienteCambio();
    expect((await sincronizar(e, id, fallas)).alineada).toBe(false);
    expect(fallas).toHaveLength(1);
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('activa');
    expect(
      (await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } })).desalineada,
    ).toBe(true);

    prueba.pagos.fallarSiguiente(false);
    expect((await sincronizar(e, id, fallas)).alineada).toBe(false);
    expect(fallas).toHaveLength(2);

    // Cuando Mercado Pago responde, se alinea.
    expect((await sincronizar(e, id)).alineada).toBe(true);
    expect(prueba.pagos.suscripciones.get(proveedorId)?.estado).toBe('pausada');
  });

  it('dos sincronizaciones a la vez crean una sola suscripción en Mercado Pago', async () => {
    const e = await escenario();
    const fila = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: e.membresia.id,
      enlaceId: e.enlace.id,
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: fila.id },
      data: { proximoCargo: e.vencimiento, desalineada: true },
    });

    const resultados = await Promise.all([sincronizar(e, fila.id), sincronizar(e, fila.id)]);
    expect(resultados.filter((r) => r.urlInscripcion !== null)).toHaveLength(1);
    const propias = [...prueba.pagos.suscripciones.values()].filter(
      (s) => s.referencia === `corexa-sus-${fila.id}`,
    );
    expect(propias.filter((s) => s.estado !== 'cancelada')).toHaveLength(1);
    const guardada = await migrador.prisma.suscripcionCobro.findUniqueOrThrow({
      where: { id: fila.id },
    });
    expect(propias.find((s) => s.id === guardada.proveedorSuscripcionId)?.estado).toBe('pendiente');
  });

  it('una cancelada que nunca llegó a Mercado Pago no necesita llamarlo; una inscripción vieja se descarta', async () => {
    const e = await escenario();
    const antes = prueba.pagos.suscripciones.size;
    const cancelada = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: e.membresia.id,
      enlaceId: e.enlace.id,
      estado: 'cancelada',
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: cancelada.id },
      data: { desalineada: true },
    });
    prueba.pagos.fallarSiguiente(true);
    expect((await sincronizar(e, cancelada.id)).alineada).toBe(true);
    // La falla programada no se gastó: no se llamó al proveedor.
    expect(
      (await prueba.pagos.consultarSuscripcion('t', 'susc-0').catch(() => 'falló')) as unknown,
    ).toBe('falló');

    const vieja = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      membresiaId: e.membresia.id,
      enlaceId: e.enlace.id,
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: vieja.id },
      data: {
        proximoCargo: e.vencimiento,
        desalineada: true,
        creadoEn: new Date(Date.now() - 2 * 3_600_000),
      },
    });
    expect((await sincronizar(e, vieja.id)).alineada).toBe(true);
    expect(
      await migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id: vieja.id } }),
    ).toMatchObject({ estado: 'cancelada', motivoCancelacion: 'expirada', desalineada: false });
    expect(prueba.pagos.suscripciones.size).toBe(antes);
  });
});
