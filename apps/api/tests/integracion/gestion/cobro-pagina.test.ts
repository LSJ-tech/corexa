import { randomUUID } from 'node:crypto';
import { fechaADate, hoyEnChile, sumarDias, type EstadoPagina, type UrlPago } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { crearCobro } from '../../../src/modules/cobro-en-linea/cobros.js';
import { crearAppDePrueba, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearGimnasio,
  crearMembresia,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * La página pública del socio (/pagar/<código>) y la salida a Mercado Pago. No hay sesión: el
 * gimnasio y el socio salen del código, y el monto lo calcula siempre el servidor.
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
  return `10.30.${String(Math.floor(direccion / 250))}.${String((direccion % 250) + 1)}`;
};

const PRECIO = 25_000;

interface Opciones {
  /** El plan comercial incluye `cobro_en_linea`. */
  pro?: boolean;
  cuenta?: 'encendida' | 'apagada' | 'desconectada';
  /** Cuántos días falta para el vencimiento (negativo: ya venció). */
  vencimientoEnDias?: number;
  precioEspecial?: number;
  estado?: 'activa' | 'congelada' | 'terminada';
  socioActivo?: boolean;
}

/** Un gimnasio con plan mensual, un socio con membresía, su enlace de pago y la cuenta conectada. */
async function escenario(opciones: Opciones = {}) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: opciones.pro === false ? [] : ['cobro_en_linea'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: gimnasio.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  await migrador.prisma.socio.update({
    where: { id: socio.id },
    data: {
      nombre: 'Camila',
      email: 'camila.prueba@example.com',
      activo: opciones.socioActivo ?? true,
    },
  });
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
    conectada: opciones.cuenta !== 'desconectada',
    encendido: opciones.cuenta === 'apagada' ? false : opciones.cuenta !== 'desconectada',
  });
  if (opciones.cuenta !== 'desconectada') {
    await migrador.prisma.cuentaCobro.update({
      where: { id: cuenta.id },
      data: {
        accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
        refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
        tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      },
    });
  }
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  return { gimnasio, admin, plan, socio, membresia, vencimiento, cuenta, enlace };
}

const ver = (codigo: string, ip = otraIp()) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/pagar/${codigo}`,
    headers: { origin: origen },
    remoteAddress: ip,
  });

const pagar = (codigo: string, cuerpo: unknown, ip = otraIp()) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/pagar/${codigo}/cobros`,
    headers: { origin: origen },
    remoteAddress: ip,
    payload: cuerpo as Record<string, unknown>,
  });

const cobrosDe = (membresiaId: string) =>
  migrador.prisma.cobroEnLinea.findMany({ where: { membresiaId }, orderBy: { id: 'asc' } });

/** Un socio que debe 3 meses: su vencimiento fue hace 70 días y es mensual. */
const DEBE_TRES_MESES = { vencimientoEnDias: -70 } as const;

describe('GET y POST /v1/pagar/:codigo', () => {
  it('al día responde al_dia y rechaza crear un cobro (409)', async () => {
    const e = await escenario();

    const respuesta = await ver(e.enlace.codigo);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<EstadoPagina>()).toEqual({
      tipo: 'al_dia',
      nombre: 'Camila',
      gimnasio: e.gimnasio.nombre,
      vencimiento: sumarDias(hoyEnChile(), 30),
      automatico: null,
    });

    const intento = await pagar(e.enlace.codigo, { periodos: 1 });
    expect(intento.statusCode).toBe(409);
    expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
    expect(prueba.pagos.preferencias.some((p) => p.titulo.includes(e.gimnasio.nombre))).toBe(false);
  });

  it('un socio que debe 3 meses puede pagar de 1 a 3; 4 responde 400', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    expect((await ver(e.enlace.codigo)).json<EstadoPagina>()).toEqual({
      tipo: 'puede_pagar',
      nombre: 'Camila',
      gimnasio: e.gimnasio.nombre,
      periodosMaximo: 3,
      precioPorPeriodo: PRECIO,
      etiqueta: 'Debes 3 meses',
      automatico: null,
    });

    for (const periodos of [1, 2, 3]) {
      const respuesta = await pagar(e.enlace.codigo, { periodos });
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json<UrlPago>().urlPago).toMatch(/^https:\/\//);
    }
    const cobros = await cobrosDe(e.membresia.id);
    expect(cobros.map((c) => [c.periodos, c.monto])).toEqual([
      [1, PRECIO],
      [2, 2 * PRECIO],
      [3, 3 * PRECIO],
    ]);
    const [primero] = cobros;
    expect(primero).toMatchObject({
      estado: 'creado',
      planId: e.plan.id,
      enlaceId: e.enlace.id,
      vencimientoBase: e.vencimiento,
    });
    const faltan = (primero?.expiraEn.getTime() ?? 0) - Date.now();
    expect(faltan).toBeGreaterThan(59 * 60_000);
    expect(faltan).toBeLessThanOrEqual(60 * 60_000);

    const demasiados = await pagar(e.enlace.codigo, { periodos: 4 });
    expect(demasiados.statusCode).toBe(400);
    expect(await cobrosDe(e.membresia.id)).toHaveLength(3);
    const cero = await pagar(e.enlace.codigo, { periodos: 0 });
    expect(cero.statusCode).toBe(400);
  });

  it('un moroso con precio especial ve y paga el precio del plan', async () => {
    const e = await escenario({ ...DEBE_TRES_MESES, precioEspecial: 10_000 });

    const estado = (await ver(e.enlace.codigo)).json<EstadoPagina>();
    expect(estado).toMatchObject({ tipo: 'puede_pagar', precioPorPeriodo: PRECIO });

    const respuesta = await pagar(e.enlace.codigo, { periodos: 3 });
    expect(respuesta.statusCode).toBe(200);
    const [cobro] = await cobrosDe(e.membresia.id);
    expect(cobro?.monto).toBe(3 * PRECIO);
    expect(prueba.pagos.preferencias.findLast((p) => p.referencia === cobro?.id)?.monto).toBe(
      3 * PRECIO,
    );

    // Quien no está moroso sí paga su precio especial.
    const vigente = await escenario({ vencimientoEnDias: 1, precioEspecial: 10_000 });
    expect((await ver(vigente.enlace.codigo)).json<EstadoPagina>()).toMatchObject({
      tipo: 'puede_pagar',
      periodosMaximo: 1,
      precioPorPeriodo: 10_000,
      etiqueta: 'Renovación pendiente',
    });
  });

  it('congelado, inactivo o sin plan responde recepcion', async () => {
    const congelado = await escenario({ ...DEBE_TRES_MESES, estado: 'congelada' });
    const inactivo = await escenario({ ...DEBE_TRES_MESES, socioActivo: false });
    const sinPlan = await escenario(DEBE_TRES_MESES);
    await migrador.prisma.membresia.update({
      where: { id: sinPlan.membresia.id },
      data: { estado: 'terminada' },
    });

    for (const e of [congelado, inactivo, sinPlan]) {
      const respuesta = await ver(e.enlace.codigo);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json<EstadoPagina>()).toEqual({
        tipo: 'recepcion',
        gimnasio: e.gimnasio.nombre,
      });
      expect((await pagar(e.enlace.codigo, { periodos: 1 })).statusCode).toBe(409);
      expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
    }
  });

  it('código revocado, plan Básico, cobro apagado o cuenta desconectada responde no_disponible, con el mismo formato que un código inexistente', async () => {
    const revocado = await escenario(DEBE_TRES_MESES);
    await migrador.prisma.enlacePago.update({
      where: { id: revocado.enlace.id },
      data: { revocadoEn: new Date() },
    });
    const basico = await escenario({ ...DEBE_TRES_MESES, pro: false });
    const apagado = await escenario({ ...DEBE_TRES_MESES, cuenta: 'apagada' });
    const desconectado = await escenario({ ...DEBE_TRES_MESES, cuenta: 'desconectada' });
    const inexistentes = ['A'.repeat(22), 'corto', 'x'.repeat(64)];

    const codigos = [
      ...inexistentes,
      revocado.enlace.codigo,
      basico.enlace.codigo,
      apagado.enlace.codigo,
      desconectado.enlace.codigo,
    ];
    const [primeraVer, primeraPagar] = [
      await ver(codigos[0] ?? ''),
      await pagar(codigos[0] ?? '', { periodos: 1 }),
    ];
    expect(primeraVer.statusCode).toBe(200);
    expect(primeraVer.json()).toEqual({ tipo: 'no_disponible' });
    expect(primeraPagar.statusCode).toBe(404);

    for (const codigo of codigos) {
      const lectura = await ver(codigo);
      expect(lectura.statusCode).toBe(primeraVer.statusCode);
      expect(lectura.body).toBe(primeraVer.body);
      const intento = await pagar(codigo, { periodos: 1 });
      expect(intento.statusCode).toBe(primeraPagar.statusCode);
      expect(intento.body).toBe(primeraPagar.body);
    }
    for (const e of [revocado, basico, apagado, desconectado]) {
      expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
    }
  });

  it('el monto lo calcula el servidor: un campo monto en el cuerpo se rechaza (strictObject)', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    const respuesta = await pagar(e.enlace.codigo, { periodos: 1, monto: 1 });
    expect(respuesta.statusCode).toBe(400);
    expect((await pagar(e.enlace.codigo, { monto: 1 })).statusCode).toBe(400);
    expect((await pagar(e.enlace.codigo, { periodos: '1' })).statusCode).toBe(400);
    expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
  });

  it('dos POST seguidos con los mismos periodos reutilizan el cobro', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    const [uno, dos] = [
      await pagar(e.enlace.codigo, { periodos: 2 }),
      await pagar(e.enlace.codigo, { periodos: 2 }),
    ];
    expect(uno.statusCode).toBe(200);
    expect(dos.json<UrlPago>()).toEqual(uno.json<UrlPago>());
    const cobros = await cobrosDe(e.membresia.id);
    expect(cobros).toHaveLength(1);
    expect(cobros[0]?.preferenciaId).toMatch(/^pref-\d+$/);
    expect(cobros[0]?.urlPago).toBe(uno.json<UrlPago>().urlPago);
    expect(prueba.pagos.preferencias.filter((p) => p.referencia === cobros[0]?.id)).toHaveLength(1);

    // Otros periodos son otro cobro.
    await pagar(e.enlace.codigo, { periodos: 1 });
    expect(await cobrosDe(e.membresia.id)).toHaveLength(2);
  });

  it('si Mercado Pago falla, el cobro queda sin dirección y el siguiente POST lo completa', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    prueba.pagos.fallarProximo(true);
    const fallida = await pagar(e.enlace.codigo, { periodos: 1 });
    expect(fallida.statusCode).toBe(502);
    expect(fallida.body).not.toMatch(/proveedor|ErrorProveedor|token/i);
    const [sinUrl] = await cobrosDe(e.membresia.id);
    expect(sinUrl).toMatchObject({ urlPago: null, preferenciaId: null, estado: 'creado' });

    const buena = await pagar(e.enlace.codigo, { periodos: 1 });
    expect(buena.statusCode).toBe(200);
    const cobros = await cobrosDe(e.membresia.id);
    expect(cobros).toHaveLength(1);
    expect(cobros[0]).toMatchObject({ id: sinUrl?.id, urlPago: buena.json<UrlPago>().urlPago });
  });

  it('la preferencia no lleva nombre, RUT, correo ni teléfono', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    const respuesta = await pagar(e.enlace.codigo, { periodos: 2 });
    expect(respuesta.statusCode).toBe(200);
    const [cobro] = await cobrosDe(e.membresia.id);
    const preferencia = prueba.pagos.preferencias.findLast((p) => p.referencia === cobro?.id);
    expect(preferencia).toBeDefined();
    expect(preferencia).toMatchObject({
      referencia: cobro?.id,
      titulo: `Mensualidad ${e.gimnasio.nombre}`,
      monto: 2 * PRECIO,
      expiraEn: cobro?.expiraEn,
      urlAviso: `${prueba.config.API_URL}/v1/cobro-en-linea/avisos/${e.cuenta.codigoAviso}`,
      urlVuelta: `${prueba.config.APP_URL}/pagar/${e.enlace.codigo}/resultado`,
    });

    const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: e.socio.id } });
    const texto = JSON.stringify(preferencia);
    for (const dato of [
      socio.nombre,
      socio.apellido,
      socio.rut,
      socio.rut.replace('-', ''),
      socio.telefono ?? '',
      '56912345678',
      socio.email ?? '',
    ]) {
      expect(dato).not.toBe('');
      expect(texto).not.toContain(dato);
    }
  });

  it('la respuesta solo trae el nombre de pila', async () => {
    const e = await escenario(DEBE_TRES_MESES);
    await migrador.prisma.socio.update({
      where: { id: e.socio.id },
      data: { nombre: 'María José' },
    });
    const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: e.socio.id } });

    const lectura = await ver(e.enlace.codigo);
    const intento = await pagar(e.enlace.codigo, { periodos: 1 });
    const alDia = await ver((await escenario()).enlace.codigo);
    expect(lectura.json<EstadoPagina>()).toMatchObject({ tipo: 'puede_pagar', nombre: 'María' });
    for (const respuesta of [lectura, intento, alDia]) {
      for (const dato of [
        socio.apellido,
        socio.rut,
        socio.rut.replace('-', ''),
        socio.telefono ?? '',
        socio.email ?? '',
        'José',
      ]) {
        expect(respuesta.body).not.toContain(dato);
      }
    }
    expect(Object.keys(lectura.json<Record<string, unknown>>()).sort()).toEqual([
      'automatico',
      'etiqueta',
      'gimnasio',
      'nombre',
      'periodosMaximo',
      'precioPorPeriodo',
      'tipo',
    ]);
  });

  it('exige el origen del panel', async () => {
    const e = await escenario(DEBE_TRES_MESES);

    const sinOrigen = await prueba.app.inject({
      method: 'POST',
      url: `/v1/pagar/${e.enlace.codigo}/cobros`,
      remoteAddress: otraIp(),
      payload: { periodos: 1 },
    });
    expect(sinOrigen.statusCode).toBe(403);
    expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
  });

  it('límite por IP: más de 30 POST en 15 minutos responde 429', async () => {
    const e = await escenario(DEBE_TRES_MESES);
    const ip = otraIp();

    for (let i = 0; i < 30; i += 1) {
      expect((await pagar(e.enlace.codigo, { periodos: 1 }, ip)).statusCode).toBe(200);
    }
    expect((await pagar(e.enlace.codigo, { periodos: 1 }, ip)).statusCode).toBe(429);
    // Otra IP sigue pudiendo pagar.
    expect((await pagar(e.enlace.codigo, { periodos: 1 })).statusCode).toBe(200);
  });
});

describe('crearCobro', () => {
  it('rechaza un enlace que no es del socio', async () => {
    const e = await escenario(DEBE_TRES_MESES);
    const otro = await crearSocio(migrador.prisma, e.gimnasio.id);
    const enlaceAjeno = await crearEnlacePago(migrador.prisma, e.gimnasio.id, otro.id);

    await expect(
      enContexto(app.prisma, { gimnasioId: e.gimnasio.id, usuarioId: e.admin.id }, (tx) =>
        crearCobro(tx, {
          gimnasioId: e.gimnasio.id,
          enlaceId: enlaceAjeno.id,
          socioId: e.socio.id,
          periodos: 1,
          ahora: new Date(),
        }),
      ),
    ).rejects.toMatchObject({ estadoHttp: 404 });
    expect(await cobrosDe(e.membresia.id)).toHaveLength(0);
  });
});
