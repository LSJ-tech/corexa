import { randomUUID } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  dateAFecha,
  diaDe,
  fechaADate,
  formatearFecha,
  hoyEnChile,
  rigeDesdeSubida,
  sumarDias,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cifrar } from '../../../src/lib/cifrado.js';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  alinearMembresia,
  alinearPlan,
  revisarSuscripciones,
  sincronizarPendientes,
} from '../../../src/modules/cobro-automatico/alinear.js';
import {
  enviarAvisos,
  enviarAvisoSubida,
  MINUTOS_RESERVA,
  type DependenciasAvisos,
} from '../../../src/modules/cobro-automatico/avisos.js';
import { tocadasEn } from '../../../src/modules/cobro-automatico/cancelacion.js';
import {
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
import { generarAvisos } from '../../../src/modules/recordatorios/generar.js';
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
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { CLAVE_CIFRADO_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearEnlacePago,
  crearMembresia,
  crearSocio,
  crearSuscripcionCobro,
} from '../../apoyo/fabricas.js';

/**
 * Los avisos del cobro automático al socio: el correo de la subida de monto (sin él no rige el monto
 * nuevo), la invitación a volver a inscribirse tras una cancelación por fechas, y el aviso
 * preventivo que no le llega a quien tiene el cobro automático activo.
 */

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

const PRECIO = 25_000;
const hoy = () => hoyEnChile();

const dependenciasSinc = (extra: Partial<DependenciasSincronizacion> = {}) =>
  ({
    prisma: app.prisma,
    proveedor: prueba.pagos,
    config: prueba.config,
    ahora: new Date(),
    ...extra,
  }) satisfies DependenciasSincronizacion;

const dependenciasAvisos = (
  ahora: Date = new Date(),
  fallas: unknown[] = [],
): DependenciasAvisos => ({
  prisma: app.prisma,
  canales: prueba.canales,
  config: prueba.config,
  ahora,
  alFallar: (error) => fallas.push(error),
});

async function gimnasio(opciones: { diasAviso?: number } = {}) {
  const { gimnasio: g, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  if (opciones.diasAviso !== undefined) {
    await migrador.prisma.gimnasio.update({
      where: { id: g.id },
      data: { diasAviso: opciones.diasAviso },
    });
  }
  const comercial = await migrador.prisma.planComercial.create({
    data: {
      nombre: `Plan ${randomUUID().slice(0, 8)}`,
      precioMensual: 30_000,
      funciones: ['cobro_en_linea', 'cobro_automatico'],
    },
  });
  await migrador.prisma.suscripcion.create({
    data: { gimnasioId: g.id, planId: comercial.id, precioMensual: 30_000 },
  });
  const cuenta = await crearCuentaCobro(migrador.prisma, g.id, {
    encendido: true,
    vendedorId: prueba.pagos.vendedorId,
  });
  await migrador.prisma.cuentaCobro.update({
    where: { id: cuenta.id },
    data: {
      accessTokenCifrado: cifrar('token-de-prueba', CLAVE_CIFRADO_PRUEBA),
      refreshTokenCifrado: cifrar('refresco-de-prueba', CLAVE_CIFRADO_PRUEBA),
      tokenExpiraEn: new Date(Date.now() + 30 * 24 * 3_600_000),
      automaticoEncendido: true,
    },
  });
  const plan = await migrador.prisma.plan.create({
    data: {
      gimnasioId: g.id,
      nombre: `Mensual ${randomUUID().slice(0, 6)}`,
      precio: PRECIO,
      duracionDias: 30,
      duracionMeses: 1,
    },
  });
  const token = accessTokenDe(await login(prueba.app, admin.email, PASSWORD_DE_PRUEBA, ipNueva()));
  return { gimnasio: g, admin, plan, token };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

interface OpcionesSocio {
  /** Días que faltan para el vencimiento (el próximo cargo). */
  vencimientoEnDias?: number;
  estado?: 'pendiente' | 'activa' | 'pausada' | 'cancelada' | 'ninguna';
  correoPagador?: string;
}

/** Un socio con su membresía mensual y, salvo `ninguna`, una suscripción de cobro (solo en Corexa). */
async function socio(g: Gimnasio, opciones: OpcionesSocio = {}) {
  const creado = await crearSocio(migrador.prisma, g.gimnasio.id);
  const membresia = await crearMembresia(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    socioId: creado.id,
    planId: g.plan.id,
    creadoPorId: g.admin.id,
  });
  const dia = sumarDias(hoy(), opciones.vencimientoEnDias ?? 30);
  await migrador.prisma.membresia.update({
    where: { id: membresia.id },
    data: {
      inicio: fechaADate(sumarDias(dia, -30)),
      vencimiento: fechaADate(dia),
      diaPago: diaDe(dia),
    },
  });
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, creado.id);
  const correo = opciones.correoPagador ?? `${randomUUID()}@ejemplo.cl`;
  let id: string | null = null;
  if (opciones.estado !== 'ninguna') {
    const fila = await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: membresia.id,
      enlaceId: enlace.id,
      estado: opciones.estado ?? 'activa',
      correoPagador: correo,
    });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: fila.id },
      data: { proximoCargo: fechaADate(dia) },
    });
    id = fila.id;
  }
  return { socio: creado, membresia, enlace, id: id ?? '', dia, correo };
}
type Socio = Awaited<ReturnType<typeof socio>>;

const pedir = async (metodo: 'POST' | 'PUT', url: string, token: string, payload?: object) => {
  const respuesta = await prueba.app.inject({
    method: metodo,
    url,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });
  await prueba.esperarSegundoPlano();
  return respuesta;
};

const cambiarEspecial = (g: Gimnasio, s: Socio, monto: number) =>
  pedir('PUT', `/v1/socios/${s.socio.id}/precio-especial`, g.token, { monto, motivo: 'Convenio' });

const fila = (id: string) => migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });
const correosA = (correo: string) =>
  prueba.canales.correo.correos.filter((c) => c.destino === correo);
const auditoria = (gimnasioId: string, accion: string) =>
  migrador.prisma.auditoria.findMany({ where: { gimnasioId, accion }, orderBy: { id: 'asc' } });

const enOtroMomento = (minutos: number) => new Date(Date.now() + minutos * 60_000);

describe('aviso de subida de monto', () => {
  it('subir el precio manda un correo al pagador con el monto, la fecha y el enlace, y anota que salió', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    expect((await cambiarEspecial(g, s, 30_000)).statusCode).toBe(200);

    const siguiente = rigeDesdeSubida({
      aviso: hoy(),
      proximoCargo: s.dia,
      periodoMeses: 1,
      diaPago: diaDe(s.dia),
    });
    const despues = await fila(s.id);
    expect(despues).toMatchObject({
      monto: PRECIO,
      montoNuevo: 30_000,
      rigeDesde: fechaADate(siguiente),
    });
    expect(despues.avisoSubidaEn).not.toBeNull();

    const [correo, ...otros] = correosA(s.correo);
    expect(otros).toEqual([]);
    const enlace = await migrador.prisma.enlacePago.findUniqueOrThrow({
      where: { id: s.enlace.id },
    });
    expect(correo?.texto).toBe(
      `Hola Socia, desde el ${formatearFecha(siguiente)} tu cobro automático en ` +
        `${g.gimnasio.nombre} será de $30.000 (antes $25.000). ` +
        `Si no estás de acuerdo, puedes cancelarlo en: ${prueba.config.APP_URL}/pagar/${enlace.codigo}`,
    );
    expect(correo?.html).toContain(`${prueba.config.APP_URL}/pagar/${enlace.codigo}`);
    // Sin RUT ni teléfono, ni en el texto ni en el HTML.
    for (const texto of [correo?.texto, correo?.html]) {
      expect(texto).not.toContain(s.socio.rut);
      expect(texto).not.toContain(s.socio.telefono ?? 'sin-telefono');
      expect(texto).not.toContain('56912345678');
    }
    const avisos = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_AVISO);
    expect(avisos.map((a) => a.datos)).toEqual([
      { tipo: 'subida', resultado: 'enviado', rigeDesde: siguiente },
    ]);
    expect(JSON.stringify(avisos)).not.toContain(s.correo);
  });

  it('subir dos veces al mismo monto el mismo día manda un solo correo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await cambiarEspecial(g, s, 30_000);
    await cambiarEspecial(g, s, 30_000);
    expect(correosA(s.correo)).toHaveLength(1);
  });

  it('dos envíos a la vez de la misma subida mandan un solo correo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { montoNuevo: 30_000, rigeDesde: fechaADate(sumarDias(s.dia, 30)) },
    });
    const resultados = await Promise.all([
      enviarAvisoSubida(dependenciasAvisos(), g.gimnasio.id, s.id),
      enviarAvisoSubida(dependenciasAvisos(), g.gimnasio.id, s.id),
    ]);
    expect([...resultados].sort()).toEqual(['enviado', 'omitido']);
    expect(correosA(s.correo)).toHaveLength(1);
    // Y volver a pedirlo con el correo ya enviado no manda otro.
    expect(await enviarAvisoSubida(dependenciasAvisos(), g.gimnasio.id, s.id)).toBe('omitido');
    expect(correosA(s.correo)).toHaveLength(1);
  });

  it('subir a otro monto es otro aviso, con el monto más reciente', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await cambiarEspecial(g, s, 30_000);
    await cambiarEspecial(g, s, 32_000);
    const correos = correosA(s.correo);
    expect(correos).toHaveLength(2);
    expect(correos[1]?.texto).toContain('será de $32.000 (antes $25.000)');
    expect(await fila(s.id)).toMatchObject({ montoNuevo: 32_000 });
  });

  it('sin el correo enviado el monto nuevo no rige, aunque el cargo ya haya llegado a la fecha', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarEspecial(g, s, 30_000);
    expect(correosA(s.correo)).toHaveLength(0);
    const sinAviso = await fila(s.id);
    expect(sinAviso).toMatchObject({ monto: PRECIO, montoNuevo: 30_000, avisoSubidaEn: null });
    expect(sinAviso.avisoSubidaReservadoEn).not.toBeNull();

    // El cargo llega a la fecha de la subida: igual no rige.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proximoCargo: sinAviso.rigeDesde },
    });
    await sincronizarPendientes(dependenciasSinc(), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: 30_000 });
  });

  it('la tarea reintenta el correo pasada la reserva, recalcula rige_desde desde el día en que sale y entonces rige', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarEspecial(g, s, 30_000);
    const original = await fila(s.id);

    // Dentro de la reserva no se reintenta.
    expect(
      await enviarAvisos(dependenciasAvisos(enOtroMomento(MINUTOS_RESERVA - 5)), g.gimnasio.id),
    ).toBe(0);
    expect(correosA(s.correo)).toHaveLength(0);

    // Cuarenta días después: sale, y los 7 días se cuentan desde ese día.
    const cuarentaDias = new Date(Date.now() + 40 * 24 * 3_600_000);
    const esperado = rigeDesdeSubida({
      aviso: hoyEnChile(cuarentaDias),
      proximoCargo: s.dia,
      periodoMeses: 1,
      diaPago: diaDe(s.dia),
    });
    expect(esperado > dateAFecha(original.rigeDesde ?? new Date())).toBe(true);
    await revisarSuscripciones(
      dependenciasSinc({ ahora: cuarentaDias, canales: prueba.canales }),
      g.gimnasio.id,
    );
    const [correo, ...otros] = correosA(s.correo);
    expect(otros).toEqual([]);
    expect(correo?.texto).toContain(`desde el ${formatearFecha(esperado)}`);
    const despues = await fila(s.id);
    expect(despues.rigeDesde).toEqual(fechaADate(esperado));
    expect(despues.avisoSubidaEn).not.toBeNull();

    // Con el correo enviado, al llegar la fecha el monto nuevo rige.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { proximoCargo: fechaADate(esperado) },
    });
    await sincronizarPendientes(dependenciasSinc({ ahora: cuarentaDias }), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({
      monto: 30_000,
      montoNuevo: null,
      rigeDesde: null,
      avisoSubidaEn: null,
      avisoSubidaReservadoEn: null,
    });
  });

  it('sin correo del pagador no se manda nada y la subida se deshace: sigue el monto de siempre', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { correoPagador: '' },
    });
    await cambiarEspecial(g, s, 30_000);
    expect(prueba.canales.correo.correos.some((c) => c.destino === '')).toBe(false);
    expect(await fila(s.id)).toMatchObject({
      monto: PRECIO,
      montoNuevo: null,
      rigeDesde: null,
      avisoSubidaEn: null,
    });
    const avisos = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_AVISO);
    expect(avisos.map((a) => a.datos)).toEqual([{ tipo: 'subida', resultado: 'cancelada' }]);
  });

  it('editar el precio de un plan devuelve las subidas que anotó', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { precio: 28_000 } });
    const subidas = await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
      alinearPlan(tx, g.plan.id, new Date()),
    );
    expect(subidas).toEqual([
      {
        suscripcionId: s.id,
        montoNuevo: 28_000,
        rigeDesde: rigeDesdeSubida({
          aviso: hoy(),
          proximoCargo: s.dia,
          periodoMeses: 1,
          diaPago: diaDe(s.dia),
        }),
      },
    ]);
  });
});

/** Cambia el vencimiento de la membresía como si se hubiera anulado un pago, y avisa a la ruta. */
async function cambiarFechas(g: Gimnasio, s: Socio) {
  let tocadas: string[] = [];
  await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), async (tx) => {
    await alinearMembresia(tx, s.membresia.id, 'vencimiento', new Date());
    tocadas = tocadasEn(tx);
  });
  prueba.app.sincronizarSuscripciones(g.gimnasio.id, tocadas);
  await prueba.esperarSegundoPlano();
}

describe('invitación a volver a inscribirse', () => {
  it('cancelar por un cambio de fechas manda un correo, una sola vez', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    await cambiarFechas(g, s);

    expect(await fila(s.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelacion: 'reinscribir',
    });
    const enlace = await migrador.prisma.enlacePago.findUniqueOrThrow({
      where: { id: s.enlace.id },
    });
    const [correo, ...otros] = correosA(s.correo);
    expect(otros).toEqual([]);
    expect(correo?.texto).toBe(
      `Hola Socia, tu cobro automático en ${g.gimnasio.nombre} se detuvo porque cambió la fecha de tu plan. ` +
        `Si quieres seguir pagando de forma automática, actívalo de nuevo aquí: ${prueba.config.APP_URL}/pagar/${enlace.codigo}`,
    );
    expect(correo?.html).toContain(`${prueba.config.APP_URL}/pagar/${enlace.codigo}`);
    for (const texto of [correo?.texto, correo?.html]) {
      expect(texto).not.toContain(s.socio.rut);
      expect(texto).not.toContain('56912345678');
    }
    expect((await fila(s.id)).avisoReinscripcionEn).not.toBeNull();
    const avisos = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_AVISO);
    expect(avisos.map((a) => a.datos)).toEqual([{ tipo: 'reinscripcion', resultado: 'enviado' }]);

    // Volver a avisar la misma cancelación no lo repite.
    prueba.app.sincronizarSuscripciones(g.gimnasio.id, [s.id]);
    await prueba.esperarSegundoPlano();
    expect(correosA(s.correo)).toHaveLength(1);
  });

  it('congelar no manda nada; al reactivar sale el correo, y reactivar otra vez no lo repite', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    const congelar = () =>
      pedir('POST', `/v1/socios/${s.socio.id}/congelar`, g.token, {
        desde: hoy(),
        motivo: 'Viaje',
      });
    const reactivar = () => pedir('POST', `/v1/socios/${s.socio.id}/reactivar`, g.token);

    expect((await congelar()).statusCode).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', motivoCancelacion: 'congelar' });
    expect(correosA(s.correo)).toHaveLength(0);

    expect((await reactivar()).statusCode).toBe(200);
    const [correo, ...otros] = correosA(s.correo);
    expect(otros).toEqual([]);
    expect(correo?.texto).toContain(
      `Hola Socia, tu plan en ${g.gimnasio.nombre} se reactivó. Tu cobro automático se había detenido al congelarlo; ` +
        'si quieres seguir pagando de forma automática, actívalo de nuevo aquí: ',
    );

    // Congelar y reactivar de nuevo: `debeReinscribir` sigue en verdad, pero no se reenvía.
    expect((await congelar()).statusCode).toBe(200);
    expect((await reactivar()).statusCode).toBe(200);
    expect(correosA(s.correo)).toHaveLength(1);
  });

  it('un correo que falló lo reintenta la tarea pasada la reserva', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarFechas(g, s);
    expect(correosA(s.correo)).toHaveLength(0);
    expect(await fila(s.id)).toMatchObject({ avisoReinscripcionEn: null });
    expect((await fila(s.id)).avisoReinscripcionReservadoEn).not.toBeNull();

    expect(await enviarAvisos(dependenciasAvisos(enOtroMomento(5)), g.gimnasio.id)).toBe(0);
    expect(
      await enviarAvisos(dependenciasAvisos(enOtroMomento(MINUTOS_RESERVA + 5)), g.gimnasio.id),
    ).toBe(1);
    expect(correosA(s.correo)).toHaveLength(1);
    expect(
      await enviarAvisos(dependenciasAvisos(enOtroMomento(MINUTOS_RESERVA + 90)), g.gimnasio.id),
    ).toBe(0);
    expect(correosA(s.correo)).toHaveLength(1);
  });

  it('no manda nada si el socio ya se inscribió de nuevo o no dio correo', async () => {
    const g = await gimnasio();
    const inscrito = await socio(g);
    await cambiarFechas(g, inscrito);
    expect(correosA(inscrito.correo)).toHaveLength(1);

    const sinCorreo = await socio(g, { correoPagador: '' });
    await cambiarFechas(g, sinCorreo);
    expect(await fila(sinCorreo.id)).toMatchObject({
      estado: 'cancelada',
      avisoReinscripcionEn: null,
    });
    expect(prueba.canales.correo.correos.some((c) => c.destino === '')).toBe(false);

    // Una suscripción nueva vigente: la cancelada vieja ya no pide nada.
    const vieja = await socio(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: vieja.id },
      data: { estado: 'cancelada', motivoCancelacion: 'reinscribir' },
    });
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: vieja.membresia.id,
      enlaceId: vieja.enlace.id,
      estado: 'pendiente',
    });
    expect(await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [vieja.id])).toBe(0);
    expect(correosA(vieja.correo)).toHaveLength(0);
  });
});

describe('aviso preventivo con cobro automático', () => {
  const preventivos = async (g: Gimnasio, s: Socio) => {
    await generarAvisos(app.prisma, g.gimnasio.id, new Date());
    return migrador.prisma.recordatorio.findMany({ where: { membresiaId: s.membresia.id } });
  };

  it('con la suscripción activa no hay preventivo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2, estado: 'activa' });
    expect(await preventivos(g, s)).toEqual([]);
  });

  it.each(['ninguna', 'pausada', 'pendiente', 'cancelada'] as const)(
    'con la suscripción %s sí hay preventivo, como siempre',
    async (estado) => {
      const g = await gimnasio();
      const s = await socio(g, { vencimientoEnDias: 2, estado });
      const filas = await preventivos(g, s);
      expect(filas.map((r) => r.tipo)).toEqual(['preventivo']);
    },
  );

  it('el vencido sale igual con la suscripción activa: el cargo falló', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: -1, estado: 'activa' });
    expect((await preventivos(g, s)).map((r) => r.tipo)).toEqual(['vencido']);
  });

  it('el moroso sale igual con la suscripción activa', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: -20, estado: 'activa' });
    expect((await preventivos(g, s)).map((r) => r.tipo)).toEqual(['moroso']);
  });
});

describe('promoción del monto nuevo', () => {
  it('rige solo si el correo salió', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    const llego = fechaADate(s.dia);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { montoNuevo: 30_000, rigeDesde: llego },
    });
    await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id).catch(() => undefined);
    await sincronizarPendientes(dependenciasSinc(), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: 30_000 });

    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { avisoSubidaReservadoEn: new Date(), avisoSubidaEn: new Date() },
    });
    await sincronizarPendientes(dependenciasSinc(), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({ monto: 30_000, montoNuevo: null });
  });
});
