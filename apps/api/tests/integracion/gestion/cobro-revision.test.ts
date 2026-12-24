import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type CobroEnLinea,
  type EstadoCobro,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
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
  crearPlan,
  crearSocio,
  crearUsuario,
} from '../../apoyo/fabricas.js';

/**
 * Los cobros en línea que alguien del gimnasio tiene que mirar: la lista, el contador del menú,
 * "Revisar ahora" y "Marcar como resuelto". Los datos son ficticios.
 */

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await bdApp.cerrar();
  await migrador.cerrar();
});

const NOTA = 'Le devolvimos la plata a doña Rosa en Mercado Pago.';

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

/** Un gimnasio con sus tres roles y un socio con enlace de pago; con el plan Pro o sin él. */
async function gimnasioDePrueba(pro = true) {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const planComercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: pro ? ['cobro_en_linea'] : [],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: gimnasio.id, planId: planComercial.id, precioMensual: 30_000 },
  });
  const admin = await conSesion(gimnasio.id, 'admin');
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const socio = await crearSocio(migrador.prisma, gimnasio.id);
  const creada = await crearMembresia(migrador.prisma, {
    gimnasioId: gimnasio.id,
    socioId: socio.id,
    planId: plan.id,
    creadoPorId: admin.usuario.id,
  });
  // Vence mañana: así el socio puede abrir un cobro desde su enlace.
  const manana = sumarDias(hoyEnChile(), 1);
  const membresia = await migrador.prisma.membresia.update({
    where: { id: creada.id },
    data: { inicio: fechaADate(sumarDias(manana, -30)), vencimiento: fechaADate(manana) },
  });
  const enlace = await crearEnlacePago(migrador.prisma, gimnasio.id, socio.id);
  return {
    gimnasio,
    planComercial,
    admin,
    staff: await conSesion(gimnasio.id, 'staff'),
    entrenador: await conSesion(gimnasio.id, 'entrenador'),
    plan,
    socio,
    membresia,
    enlace,
  };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

interface DatosCobro {
  estado?: EstadoCobro;
  motivo?: string;
  diasAtras?: number;
  proveedorPagoId?: string;
}

/** Un cobro anotado directo en la base, con todo lo de Mercado Pago que no debe salir. */
function crearCobro(g: Gimnasio, datos: DatosCobro = {}) {
  const estado = datos.estado ?? 'por_revisar';
  return migrador.prisma.cobroEnLinea.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      enlaceId: g.enlace.id,
      planId: g.plan.id,
      monto: 25_000,
      periodos: 1,
      vencimientoBase: g.membresia.vencimiento,
      estado,
      motivo: datos.motivo ?? (estado === 'por_revisar' ? 'ya cambió el vencimiento' : null),
      preferenciaId: `preferencia-secreta-${randomUUID()}`,
      urlPago: `https://pago.simulado/direccion-secreta-${randomUUID()}`,
      proveedorPagoId: datos.proveedorPagoId ?? null,
      expiraEn: new Date(Date.now() + 3_600_000),
      creadoEn: new Date(Date.now() - (datos.diasAtras ?? 0) * 86_400_000),
    },
  });
}

const listar = (token: string, estado?: string) =>
  prueba.app.inject({
    method: 'GET',
    url: `/v1/cobro-en-linea/cobros${estado === undefined ? '' : `?estado=${estado}`}`,
    headers: conToken(token),
  });

const idsDe = async (token: string, estado?: string) =>
  (await listar(token, estado)).json<{ cobros: CobroEnLinea[] }>().cobros.map((c) => c.id);

const total = (token: string) =>
  prueba.app.inject({
    method: 'GET',
    url: '/v1/cobro-en-linea/cobros/total-por-revisar',
    headers: conToken(token),
  });

const resolver = (token: string, cobroId: string, cuerpo: object = { nota: NOTA }) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/cobro-en-linea/cobros/${cobroId}/resolver`,
    headers: conToken(token),
    payload: cuerpo,
  });

const revisar = (token: string, cobroId: string) =>
  prueba.app.inject({
    method: 'POST',
    url: `/v1/cobro-en-linea/cobros/${cobroId}/revisar`,
    headers: conToken(token),
    payload: {},
  });

const enBase = (id: string) => migrador.prisma.cobroEnLinea.findUniqueOrThrow({ where: { id } });

describe('lista de cobros en línea y cobros por revisar', () => {
  it('staff ve y resuelve; el entrenador recibe 403', async () => {
    const g = await gimnasioDePrueba();
    const cobro = await crearCobro(g, { proveedorPagoId: '123456' });

    for (const pedido of [
      listar(g.entrenador.token),
      total(g.entrenador.token),
      revisar(g.entrenador.token, cobro.id),
      resolver(g.entrenador.token, cobro.id),
    ]) {
      expect((await pedido).statusCode).toBe(403);
    }
    expect(await enBase(cobro.id)).toMatchObject({ estado: 'por_revisar', nota: null });

    const lista = await listar(g.staff.token);
    expect(lista.statusCode).toBe(200);
    expect(lista.json<{ cobros: CobroEnLinea[] }>().cobros).toEqual([
      {
        id: cobro.id,
        socio: {
          id: g.socio.id,
          nombre: g.socio.nombre,
          apellido: g.socio.apellido,
          eliminado: false,
        },
        monto: 25_000,
        periodos: 1,
        creadoEn: cobro.creadoEn.toISOString(),
        estado: 'por_revisar',
        motivo: 'ya cambió el vencimiento',
        numeroOperacion: '123456',
        nota: null,
        resueltoPor: null,
        resueltoEn: null,
        automatico: false,
      },
    ]);

    const respuesta = await resolver(g.staff.token, cobro.id, { nota: `  ${NOTA}  ` });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ cobro: CobroEnLinea }>().cobro).toMatchObject({
      estado: 'resuelto',
      nota: NOTA,
      resueltoPor: g.staff.usuario.nombre,
    });
    const guardado = await enBase(cobro.id);
    expect(guardado).toMatchObject({
      estado: 'resuelto',
      nota: NOTA,
      motivo: 'ya cambió el vencimiento',
      resueltoPorId: g.staff.usuario.id,
    });
    expect(guardado.resueltoEn).not.toBeNull();

    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { entidadId: cobro.id },
    });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({
      accion: ACCIONES_AUDITORIA.COBRO_EN_LINEA_RESOLVER,
      gimnasioId: g.gimnasio.id,
      usuarioId: g.staff.usuario.id,
      entidad: 'cobro_en_linea',
    });
    // La nota es texto libre: no se copia a la auditoría.
    expect(JSON.stringify(auditoria[0]?.datos)).not.toContain('Rosa');
  });

  it('resolver exige nota y solo vale desde por_revisar', async () => {
    const g = await gimnasioDePrueba();
    const cobro = await crearCobro(g);

    for (const cuerpo of [
      {},
      { nota: '' },
      { nota: 'muy corta' },
      { nota: `      ${'a'.repeat(9)}      ` },
      { nota: 'a'.repeat(301) },
    ]) {
      expect((await resolver(g.admin.token, cobro.id, cuerpo)).statusCode).toBe(400);
    }
    expect(await enBase(cobro.id)).toMatchObject({ estado: 'por_revisar', nota: null });

    for (const estado of ['creado', 'aplicado', 'rechazado', 'vencido', 'resuelto'] as const) {
      const otro = await crearCobro(g, { estado });
      const respuesta = await resolver(g.admin.token, otro.id);
      expect(respuesta.statusCode, estado).toBe(409);
      expect(respuesta.json()).toMatchObject({ error: { codigo: CODIGOS_ERROR.CONFLICTO } });
      expect(await enBase(otro.id)).toMatchObject({ estado, nota: null, resueltoPorId: null });
    }

    expect((await resolver(g.admin.token, cobro.id, { nota: 'a'.repeat(10) })).statusCode).toBe(
      200,
    );
    // La segunda vez ya no está por revisar y la primera nota se conserva.
    expect((await resolver(g.staff.token, cobro.id, { nota: 'b'.repeat(300) })).statusCode).toBe(
      409,
    );
    expect(await enBase(cobro.id)).toMatchObject({
      nota: 'a'.repeat(10),
      resueltoPorId: g.admin.usuario.id,
    });
  });

  it('el total cuenta solo los por_revisar del gimnasio', async () => {
    const g = await gimnasioDePrueba();
    const otro = await gimnasioDePrueba();
    await crearCobro(g);
    await crearCobro(g, { diasAtras: 90 });
    await crearCobro(g, { estado: 'aplicado' });
    await crearCobro(g, { estado: 'resuelto' });
    await crearCobro(otro);

    const respuesta = await total(g.staff.token);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ total: 2, visible: true });
    expect((await total(otro.admin.token)).json()).toEqual({ total: 1, visible: true });
  });

  it('sin la función del plan el menú solo se muestra si queda algo por revisar, y se puede resolver', async () => {
    const g = await gimnasioDePrueba(false);
    expect((await total(g.admin.token)).json()).toEqual({ total: 0, visible: false });

    const cobro = await crearCobro(g);
    expect((await total(g.admin.token)).json()).toEqual({ total: 1, visible: true });
    expect(await idsDe(g.staff.token)).toEqual([cobro.id]);
    expect((await revisar(g.staff.token, cobro.id)).statusCode).toBe(200);
    expect((await resolver(g.staff.token, cobro.id)).statusCode).toBe(200);
    expect((await total(g.admin.token)).json()).toEqual({ total: 0, visible: false });
  });

  it('la lista trae los por_revisar de cualquier fecha y el resto de los últimos 30 días', async () => {
    const g = await gimnasioDePrueba();
    const viejoPorRevisar = await crearCobro(g, { diasAtras: 90 });
    const reciente = await crearCobro(g, { estado: 'aplicado', diasAtras: 29 });
    const nuevo = await crearCobro(g, { estado: 'vencido' });
    const viejoAplicado = await crearCobro(g, { estado: 'aplicado', diasAtras: 31 });

    // Primero lo que hay que revisar; el resto, del más nuevo al más antiguo.
    expect(await idsDe(g.admin.token)).toEqual([viejoPorRevisar.id, nuevo.id, reciente.id]);
    expect(await idsDe(g.admin.token, 'por_revisar')).toEqual([viejoPorRevisar.id]);
    expect(await idsDe(g.admin.token, 'aplicado')).toEqual([reciente.id, viejoAplicado.id]);
    expect((await listar(g.admin.token, 'otra-cosa')).statusCode).toBe(400);
  });

  it('la lista no trae ids ni tokens de Mercado Pago, más allá del número de operación', async () => {
    const g = await gimnasioDePrueba();
    const cuenta = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, {
      conectada: true,
      vendedorId: '987654321',
    });
    const cobro = await crearCobro(g, { proveedorPagoId: '555000111' });

    const respuesta = await listar(g.admin.token);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.body).toContain('555000111');
    for (const oculto of [
      cobro.preferenciaId,
      cobro.urlPago,
      cuenta.vendedorId,
      cuenta.codigoAviso,
      cuenta.accessTokenCifrado,
      cuenta.refreshTokenCifrado,
      g.enlace.codigo,
    ]) {
      expect(oculto).toBeTruthy();
      expect(respuesta.body).not.toContain(oculto);
    }
  });

  it('un cobro de otro gimnasio no existe aquí', async () => {
    const g = await gimnasioDePrueba();
    const otro = await gimnasioDePrueba();
    const ajeno = await crearCobro(otro);

    expect(await idsDe(g.admin.token)).toEqual([]);
    expect((await revisar(g.admin.token, ajeno.id)).statusCode).toBe(404);
    expect((await resolver(g.admin.token, ajeno.id)).statusCode).toBe(404);
    expect((await resolver(g.admin.token, randomUUID())).statusCode).toBe(404);
    expect(await enBase(ajeno.id)).toMatchObject({ estado: 'por_revisar', nota: null });
  });
});

/** Deja conectada la cuenta, con tokens que se pueden descifrar. */
async function conectarCuenta(g: Gimnasio) {
  const cuenta = await crearCuentaCobro(migrador.prisma, g.gimnasio.id, {
    conectada: true,
    vendedorId: prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  return cuenta;
}

/** El socio abre un cobro desde su enlace, como en la página pública. */
async function abrirCobro(g: Gimnasio) {
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: `/v1/pagar/${g.enlace.codigo}/cobros`,
    headers: { origin: origen },
    remoteAddress: ipNueva(),
    payload: { periodos: 1 },
  });
  expect(respuesta.statusCode).toBe(200);
  return migrador.prisma.cobroEnLinea.findFirstOrThrow({
    where: { membresiaId: g.membresia.id },
  });
}

describe('revisar ahora un cobro', () => {
  it('vuelve a consultar a Mercado Pago: aplica el pago y después detecta la devolución', async () => {
    const g = await gimnasioDePrueba();
    await conectarCuenta(g);
    const cobro = await abrirCobro(g);
    const pago = prueba.pagos.aprobar(cobro.id);

    const primera = await revisar(g.staff.token, cobro.id);
    expect(primera.statusCode).toBe(200);
    expect(primera.json<{ cobro: CobroEnLinea }>().cobro).toMatchObject({
      estado: 'aplicado',
      numeroOperacion: pago.id,
    });
    expect(await migrador.prisma.pago.count({ where: { membresiaId: g.membresia.id } })).toBe(1);

    prueba.pagos.devolver(pago.id);
    const segunda = await revisar(g.admin.token, cobro.id);
    expect(segunda.json<{ cobro: CobroEnLinea }>().cobro).toMatchObject({
      estado: 'por_revisar',
      motivo: 'devolución en Mercado Pago',
    });
  });

  it('con el id del cobro en mayúsculas también encuentra y aplica el pago', async () => {
    const g = await gimnasioDePrueba();
    await conectarCuenta(g);
    const cobro = await abrirCobro(g);
    prueba.pagos.aprobar(cobro.id);
    await migrador.prisma.cobroEnLinea.update({
      where: { id: cobro.id },
      data: { expiraEn: new Date(Date.now() - 3 * 3_600_000) },
    });

    const respuesta = await revisar(g.staff.token, cobro.id.toUpperCase());

    expect(respuesta.json<{ cobro: CobroEnLinea }>().cobro.estado).toBe('aplicado');
  });

  it('si Mercado Pago no responde o no hay cuenta conectada, lo dice y no cambia nada', async () => {
    const g = await gimnasioDePrueba();
    const sinCuenta = await crearCobro(g, { estado: 'creado' });
    const rechazo = await revisar(g.admin.token, sinCuenta.id);
    expect(rechazo.statusCode).toBe(409);
    expect(rechazo.body).toContain('volver a conectar Mercado Pago en Configuración');

    await conectarCuenta(g);
    prueba.pagos.fallarProximo(true);
    const caida = await revisar(g.admin.token, sinCuenta.id);
    expect(caida.statusCode).toBe(502);
    expect(caida.body).toContain('Mercado Pago no respondió');
    expect(await enBase(sinCuenta.id)).toMatchObject({ estado: 'creado' });

    const normal = await revisar(g.admin.token, sinCuenta.id);
    expect(normal.statusCode).toBe(200);
    expect(normal.json<{ cobro: CobroEnLinea }>().cobro).toMatchObject({ estado: 'creado' });
  });

  it('si Mercado Pago rechaza renovar el permiso, pide volver a conectar en vez de decir que no hay novedades', async () => {
    const g = await gimnasioDePrueba();
    const cuenta = await conectarCuenta(g);
    const cobro = await abrirCobro(g);
    prueba.pagos.aprobar(cobro.id);
    // Le queda un día: hay que renovarlo antes de consultar.
    await migrador.prisma.cuentaCobro.update({
      where: { id: cuenta.id },
      data: { tokenExpiraEn: new Date(Date.now() + 86_400_000) },
    });
    prueba.pagos.fallarProximo(false);

    const respuesta = await revisar(g.staff.token, cobro.id);
    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.body).toContain('volver a conectar Mercado Pago en Configuración');
    expect(await enBase(cobro.id)).toMatchObject({ estado: 'creado' });
  });

  it('un segundo pago del mismo cobro queda como pago repetido y el número que se ve es el del primero', async () => {
    const g = await gimnasioDePrueba();
    const cuenta = await conectarCuenta(g);
    const cobro = await abrirCobro(g);
    const primero = prueba.pagos.aprobar(cobro.id);
    expect((await revisar(g.admin.token, cobro.id)).statusCode).toBe(200);

    const segundo = prueba.pagos.aprobar(cobro.id);
    const aviso = await prueba.app.inject({
      method: 'POST',
      url: `/v1/cobro-en-linea/avisos/${cuenta.codigoAviso}?data.id=${segundo.id}&type=payment`,
      remoteAddress: ipNueva(),
      payload: { type: 'payment', data: { id: segundo.id } },
    });
    expect(aviso.statusCode).toBe(200);

    const lista = (await listar(g.staff.token)).json<{ cobros: CobroEnLinea[] }>();
    expect(lista.cobros).toHaveLength(1);
    expect(lista.cobros[0]).toMatchObject({
      estado: 'por_revisar',
      motivo: 'pago repetido',
      numeroOperacion: primero.id,
    });
  });
});

describe('la nota al eliminar los datos del socio', () => {
  const eliminar = (g: Gimnasio) =>
    enContexto(
      bdApp.prisma,
      contextoDe(g.admin.usuario.id, g.gimnasio.id),
      (tx) => tx.$queryRaw`SELECT eliminar_datos_socio(${g.socio.id}::uuid)::text AS r`,
    );

  it('se redacta junto con sus datos y vuelve si se restaura', async () => {
    const g = await gimnasioDePrueba();
    const otro = await gimnasioDePrueba();
    const cobro = await crearCobro(g);
    const sinNota = await crearCobro(g, { estado: 'aplicado' });
    const ajeno = await crearCobro(otro);
    expect((await resolver(g.admin.token, cobro.id)).statusCode).toBe(200);
    expect((await resolver(otro.admin.token, ajeno.id)).statusCode).toBe(200);

    await eliminar(g);

    expect(await enBase(cobro.id)).toMatchObject({
      nota: '(eliminado)',
      // Lo que no es texto libre del equipo se conserva.
      estado: 'resuelto',
      motivo: 'ya cambió el vencimiento',
    });
    expect(await enBase(sinNota.id)).toMatchObject({ nota: null });
    expect(await enBase(ajeno.id)).toMatchObject({ nota: NOTA });
    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id },
    });
    expect(JSON.stringify(auditoria.map((a) => a.datos))).not.toContain('Rosa');

    const [papelera] = await migrador.prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM socios_papelera WHERE socio_id = ${g.socio.id}::uuid`;
    await migrador.prisma.$queryRaw`SELECT restaurar_socio(${papelera?.id ?? ''}::uuid)::text AS r`;
    expect(await enBase(cobro.id)).toMatchObject({ nota: NOTA });
  });

  it('un cobro resuelto después de eliminar los datos no guarda la nota', async () => {
    const g = await gimnasioDePrueba();
    const cobro = await crearCobro(g);
    await eliminar(g);

    const respuesta = await resolver(g.admin.token, cobro.id);
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ cobro: CobroEnLinea }>().cobro).toMatchObject({
      estado: 'resuelto',
      nota: '(eliminado)',
      socio: { eliminado: true },
    });
    expect(await enBase(cobro.id)).toMatchObject({ nota: '(eliminado)' });
  });
});
