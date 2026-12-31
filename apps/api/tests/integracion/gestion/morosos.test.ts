import {
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ListaMorosos,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();
/** El día de hoy más (o menos) `dias`. */
const dia = (dias: number): FechaISO => sumarDias(hoy, dias);

/** Gimnasio nuevo (3 días de aviso, 5 de gracia) con un plan y sesiones de admin y staff. */
async function gimnasioConSesiones() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioConSesiones>>;

/** Socio cuya membresía vence en `dias` días (negativo: ya venció). */
async function socioQueVenceEn(
  g: Gimnasio,
  dias: number,
  estado: 'activa' | 'congelada' | 'terminada' = 'activa',
) {
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: socio.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
    estado,
  });
  await ponerVencimiento(membresia.id, dias);
  return { socio, membresia };
}

function ponerVencimiento(membresiaId: string, dias: number) {
  return migrador.prisma.membresia.update({
    where: { id: membresiaId },
    // El inicio se mueve junto: la base exige que el vencimiento sea posterior.
    data: { inicio: fechaADate(dia(dias - 30)), vencimiento: fechaADate(dia(dias)) },
  });
}

const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);

function crearAviso(
  g: Gimnasio,
  membresiaId: string,
  datos: {
    tipo:
      | 'preventivo'
      | 'vencido'
      | 'moroso'
      | 'pago_recibido'
      | 'refuerzo_vence_hoy'
      | 'refuerzo_pendiente';
    estado: 'pendiente' | 'enviado' | 'fallido' | 'omitido';
    numero?: number;
    canal?: 'whatsapp' | 'correo';
    entregadoEn?: Date;
    falloEntrega?: string;
    motivoOmision?: string;
    fechaObjetivo: FechaISO;
    enviadoEn?: Date;
    creadoEn: Date;
  },
) {
  const { fechaObjetivo, numero = 1, ...resto } = datos;
  return migrador.prisma.recordatorio.create({
    data: {
      ...resto,
      numero,
      gimnasioId: g.gimnasio.id,
      membresiaId,
      fechaObjetivo: fechaADate(fechaObjetivo),
      cicloVencimiento: fechaADate(fechaObjetivo),
      claveIdempotencia: `${membresiaId}:${datos.tipo}:${numero}`,
    },
  });
}

const pedir = (url: string, token: string) =>
  prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

async function morosos(token: string, consulta = '') {
  const respuesta = await pedir(`/v1/morosos${consulta}`, token);
  expect(respuesta.statusCode).toBe(200);
  return respuesta.json<ListaMorosos>();
}

describe('lista de morosos: contenido', () => {
  it('entrega los datos de cobranza de cada moroso', async () => {
    const g = await gimnasioConSesiones();
    const { socio } = await socioQueVenceEn(g, -10);
    await migrador.prisma.socio.update({
      where: { id: socio.id },
      data: { email: 'socia@example.com', aceptaWhatsapp: true, aceptaWhatsappEn: new Date() },
    });

    expect(await morosos(g.tokenStaff)).toEqual({
      morosos: [
        {
          id: socio.id,
          nombre: socio.nombre,
          apellido: socio.apellido,
          telefono: socio.telefono,
          email: 'socia@example.com',
          plan: { id: g.plan.id, nombre: g.plan.nombre },
          vencimiento: dia(-10),
          diasAtraso: 10,
          mesesAdeudados: 1,
          montoAdeudado: 25_000,
          aceptaWhatsapp: true,
          ultimoRecordatorio: null,
        },
      ],
      total: 1,
      pagina: 1,
      porPagina: 50,
      resumen: {
        todos: { socios: 1, monto: 25_000 },
        hasta15: { socios: 1, monto: 25_000 },
        de16a30: { socios: 0, monto: 0 },
        mas30: { socios: 0, monto: 0 },
      },
    });
  });

  it('lo que debe es el precio vigente del plan, sin precio especial', async () => {
    const g = await gimnasioConSesiones();
    const { socio } = await socioQueVenceEn(g, -10);
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 31_000 } });
    await migrador.prisma.membresia.updateMany({
      where: { socioId: socio.id },
      data: { precioEspecial: 20_000, motivoPrecioEspecial: 'Convenio' },
    });

    expect((await morosos(g.tokenAdmin)).morosos[0]).toMatchObject({
      mesesAdeudados: 1,
      montoAdeudado: 31_000,
    });
  });

  it('solo incluye socios activos en estado moroso, más atrasados primero', async () => {
    const g = await gimnasioConSesiones();
    const poco = await socioQueVenceEn(g, -6); // primer día moroso
    const mucho = await socioQueVenceEn(g, -90);
    const medio = await socioQueVenceEn(g, -20);
    await socioQueVenceEn(g, -5); // último día de gracia: vencido
    await socioQueVenceEn(g, 2); // por vencer
    await socioQueVenceEn(g, 20); // al día
    await socioQueVenceEn(g, -30, 'congelada');
    await socioQueVenceEn(g, -30, 'terminada');
    await crearSocio(migrador.prisma, g.gimnasio.id); // sin membresía
    const inactivo = await socioQueVenceEn(g, -40);
    await migrador.prisma.socio.update({
      where: { id: inactivo.socio.id },
      data: { activo: false },
    });

    const lista = await morosos(g.tokenAdmin);

    expect(lista.morosos.map((m) => m.id)).toEqual([mucho.socio.id, medio.socio.id, poco.socio.id]);
    expect(lista.morosos.map((m) => m.diasAtraso)).toEqual([90, 20, 6]);
    expect(lista.total).toBe(3);
  });

  it('pagina de a 50', async () => {
    const g = await gimnasioConSesiones();
    for (let i = 0; i < 51; i += 1) await socioQueVenceEn(g, -(10 + i));

    const primera = await morosos(g.tokenAdmin);
    const segunda = await morosos(g.tokenAdmin, '?pagina=2');

    expect(primera).toMatchObject({ total: 51, pagina: 1, porPagina: 50 });
    expect(primera.morosos).toHaveLength(50);
    expect(primera.morosos[0]?.diasAtraso).toBe(60);
    expect(segunda).toMatchObject({ total: 51, pagina: 2 });
    expect(segunda.morosos.map((m) => m.diasAtraso)).toEqual([10]);
  });
});

describe('lista de morosos: último recordatorio', () => {
  it('es el aviso más reciente del socio, sin importar tipo, estado ni número', async () => {
    const g = await gimnasioConSesiones();
    const { membresia } = await socioQueVenceEn(g, -40);
    await crearAviso(g, membresia.id, {
      tipo: 'moroso',
      numero: 1,
      estado: 'enviado',
      canal: 'whatsapp',
      fechaObjetivo: dia(-20),
      enviadoEn: hace(20),
      creadoEn: hace(20),
    });
    await crearAviso(g, membresia.id, {
      tipo: 'moroso',
      numero: 5,
      estado: 'omitido',
      motivoOmision: 'sin canal autorizado',
      fechaObjetivo: dia(-1),
      creadoEn: hace(1),
    });

    expect((await morosos(g.tokenStaff)).morosos[0]?.ultimoRecordatorio).toEqual({
      fecha: dia(-1),
      canal: null,
      estado: 'omitido',
      tipo: 'moroso',
      motivoOmision: 'sin canal autorizado',
      entrega: null,
    });
  });

  it('un refuerzo omitido no tapa el aviso anterior, ni en Morosos ni en la ficha', async () => {
    const g = await gimnasioConSesiones();
    const { socio, membresia } = await socioQueVenceEn(g, -10);
    await crearAviso(g, membresia.id, {
      tipo: 'vencido',
      estado: 'enviado',
      canal: 'correo',
      fechaObjetivo: dia(-9),
      enviadoEn: hace(9),
      creadoEn: hace(9),
    });
    await crearAviso(g, membresia.id, {
      tipo: 'refuerzo_pendiente',
      estado: 'omitido',
      motivoOmision: 'ya no corresponde',
      fechaObjetivo: dia(-1),
      creadoEn: hace(1),
    });

    const enLista = (await morosos(g.tokenStaff)).morosos[0]?.ultimoRecordatorio;
    expect(enLista).toMatchObject({ tipo: 'vencido', estado: 'enviado' });
    const ficha = await pedir(`/v1/socios/${socio.id}`, g.tokenStaff);
    expect(ficha.json<{ socio: SocioDetalle }>().socio.ultimoRecordatorio).toEqual(enLista);
  });

  it('un refuerzo que salió sí es el último aviso', async () => {
    const g = await gimnasioConSesiones();
    const { membresia } = await socioQueVenceEn(g, -10);
    await crearAviso(g, membresia.id, {
      tipo: 'refuerzo_pendiente',
      estado: 'enviado',
      canal: 'whatsapp',
      fechaObjetivo: dia(-1),
      enviadoEn: hace(1),
      creadoEn: hace(1),
    });

    expect((await morosos(g.tokenStaff)).morosos[0]?.ultimoRecordatorio).toMatchObject({
      tipo: 'refuerzo_pendiente',
      canal: 'whatsapp',
    });
  });

  it('si salió, la fecha es el día de envío en Chile', async () => {
    const g = await gimnasioConSesiones();
    const { membresia } = await socioQueVenceEn(g, -10);
    await crearAviso(g, membresia.id, {
      tipo: 'vencido',
      estado: 'enviado',
      canal: 'correo',
      fechaObjetivo: '2026-03-10' as FechaISO,
      // 02:00 UTC todavía es el día anterior en Chile.
      enviadoEn: new Date('2026-03-12T02:00:00Z'),
      creadoEn: new Date('2026-03-10T14:00:00Z'),
    });

    expect((await morosos(g.tokenAdmin)).morosos[0]?.ultimoRecordatorio).toEqual({
      fecha: '2026-03-11',
      canal: 'correo',
      estado: 'enviado',
      tipo: 'vencido',
      motivoOmision: null,
      entrega: null,
    });
  });

  it('también considera los avisos de membresías anteriores del socio', async () => {
    const g = await gimnasioConSesiones();
    const anterior = await socioQueVenceEn(g, -100, 'terminada');
    const actual = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId: anterior.socio.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    await ponerVencimiento(actual.id, -10);
    await crearAviso(g, anterior.membresia.id, {
      tipo: 'preventivo',
      estado: 'pendiente',
      fechaObjetivo: dia(-103),
      creadoEn: hace(103),
    });

    expect((await morosos(g.tokenAdmin)).morosos[0]?.ultimoRecordatorio).toMatchObject({
      tipo: 'preventivo',
      estado: 'pendiente',
      fecha: dia(-103),
    });
  });
});

describe('último aviso: si llegó (WhatsApp)', () => {
  const fichaDe = async (token: string, socioId: string) =>
    (await pedir(`/v1/socios/${socioId}`, token)).json<{ socio: SocioDetalle }>().socio;

  async function conAviso(datos: Partial<Parameters<typeof crearAviso>[2]>) {
    const g = await gimnasioConSesiones();
    const { socio, membresia } = await socioQueVenceEn(g, -10);
    await crearAviso(g, membresia.id, {
      tipo: 'moroso',
      estado: 'enviado',
      canal: 'whatsapp',
      fechaObjetivo: dia(-1),
      enviadoEn: hace(1),
      creadoEn: hace(1),
      ...datos,
    });
    return { g, socio };
  }

  it.each([
    ['entregado', { entregadoEn: hace(1) }, 'entregado'],
    ['que no llegó', { falloEntrega: 'socio' }, 'no_llego'],
    ['que no llegó y quedó fallido', { falloEntrega: 'socio', estado: 'fallido' }, 'no_llego'],
    ['sin noticias de Meta', {}, null],
    // Ya pasó a correo: ese aviso es un correo y no debe decir que no llegó.
    ['que pasó a correo', { falloEntrega: 'socio', canal: 'correo' }, null],
  ] as const)('un aviso %s', async (_caso, datos, entrega) => {
    const { g, socio } = await conAviso(datos);

    const enLista = (await morosos(g.tokenStaff)).morosos[0]?.ultimoRecordatorio;
    expect(enLista?.entrega).toBe(entrega);
    // La ficha muestra lo mismo que Morosos.
    expect((await fichaDe(g.tokenStaff, socio.id)).ultimoRecordatorio).toEqual(enLista);
  });

  it('la ficha de un socio sin avisos no trae ninguno', async () => {
    const g = await gimnasioConSesiones();
    const { socio } = await socioQueVenceEn(g, -10);

    expect((await fichaDe(g.tokenAdmin, socio.id)).ultimoRecordatorio).toBeNull();
  });

  it('ni la ficha ni Morosos muestran los avisos de otro gimnasio', async () => {
    const otro = await conAviso({ entregadoEn: hace(1) });
    const g = await gimnasioConSesiones();
    const { socio } = await socioQueVenceEn(g, -10);

    expect((await pedir(`/v1/socios/${otro.socio.id}`, g.tokenAdmin)).statusCode).toBe(404);
    expect((await fichaDe(g.tokenAdmin, socio.id)).ultimoRecordatorio).toBeNull();
    expect((await morosos(g.tokenAdmin)).morosos[0]?.ultimoRecordatorio).toBeNull();
  });
});

describe('lista de morosos: permisos y aislamiento', () => {
  it('cada gimnasio ve solo sus morosos y no puede pedir los de otro', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();
    const deA = await socioQueVenceEn(a, -10);
    const deB = await socioQueVenceEn(b, -10);

    expect((await morosos(a.tokenAdmin)).morosos.map((m) => m.id)).toEqual([deA.socio.id]);
    expect((await morosos(b.tokenStaff)).morosos.map((m) => m.id)).toEqual([deB.socio.id]);
    const conOtro = await pedir(`/v1/morosos?gimnasioId=${b.gimnasio.id}`, a.tokenAdmin);
    expect(conOtro.statusCode).toBe(400);
  });

  it('exige sesión, no deja entrar al superadmin y valida la página', async () => {
    const g = await gimnasioConSesiones();
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    await migrador.prisma.usuario.update({
      where: { id: superadmin.id },
      data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
    });
    const tokenSuper = accessTokenDe(await login(prueba.app, superadmin.email));

    expect((await prueba.app.inject({ method: 'GET', url: '/v1/morosos' })).statusCode).toBe(401);
    expect((await pedir('/v1/morosos', tokenSuper)).statusCode).toBe(403);
    expect((await pedir('/v1/morosos?pagina=0', g.tokenAdmin)).statusCode).toBe(400);
    // Un número enorme desbordaría el OFFSET (500).
    for (const pagina of ['999999999999999999', '1e300']) {
      expect((await pedir(`/v1/morosos?pagina=${pagina}`, g.tokenAdmin)).statusCode).toBe(400);
      expect((await pedir(`/v1/socios?pagina=${pagina}`, g.tokenAdmin)).statusCode).toBe(400);
    }
  });
});
