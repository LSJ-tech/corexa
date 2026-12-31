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
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { alinearPrecio } from '../../../src/modules/cobro-automatico/precio.js';
import {
  refrescarDesdeProveedor,
  sincronizarSuscripcion,
  type DependenciasSincronizacion,
} from '../../../src/modules/cobro-automatico/sincronizar.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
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
  /** Si el socio aceptó recibir correos (por defecto sí, con su propio correo). */
  aceptaCorreo?: boolean;
  /** Sin correo propio (aunque el pagador sí tenga). */
  sinEmail?: boolean;
  /** No deja la marca de que la suscripción llegó a activarse. */
  sinActivacion?: boolean;
}

/** Un socio con su membresía mensual y, salvo `ninguna`, una suscripción de cobro (solo en Corexa). */
async function socio(g: Gimnasio, opciones: OpcionesSocio = {}) {
  const semilla = await crearSocio(migrador.prisma, g.gimnasio.id);
  const emailSocio = `${randomUUID()}@socio.cl`;
  const acepta = opciones.aceptaCorreo ?? true;
  const creado = await migrador.prisma.socio.update({
    where: { id: semilla.id },
    data: {
      email: opciones.sinEmail === true ? null : emailSocio,
      aceptaCorreo: acepta && opciones.sinEmail !== true,
      aceptaCorreoEn: acepta && opciones.sinEmail !== true ? new Date() : null,
    },
  });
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
    // Una suscripción que llegó a estar viva se activó alguna vez (queda en la auditoría).
    if (
      opciones.sinActivacion !== true &&
      (opciones.estado === undefined || ['activa', 'pausada'].includes(opciones.estado))
    ) {
      await marcarActivada(g, fila.id);
    }
  }
  return { socio: creado, membresia, enlace, id: id ?? '', dia, correo, emailSocio };
}
type Socio = Awaited<ReturnType<typeof socio>>;

/** Lo que deja `refrescarDesdeProveedor` al activar una inscripción. */
const marcarActivada = (g: Gimnasio, suscripcionId: string) =>
  migrador.prisma.auditoria.create({
    data: {
      gimnasioId: g.gimnasio.id,
      accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
      entidad: 'suscripcion_cobro',
      entidadId: suscripcionId,
    },
  });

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
    // Es un aviso que se le debe: no se puede dejar de recibir.
    expect(correo).not.toHaveProperty('baja');
    expect(correo?.html).not.toContain('/avisos-correo/');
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
  it('cancelar por un cambio de fechas manda un correo al socio, una sola vez', async () => {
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
    const [correo, ...otros] = correosA(s.emailSocio);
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
    const { codigoAvisos } = await migrador.prisma.socio.findUniqueOrThrow({
      where: { id: s.socio.id },
    });
    expect(correo?.baja?.pagina).toBe(`${prueba.config.APP_URL}/avisos-correo/${codigoAvisos}`);
    // El correo del pagador es solo para los cambios de monto.
    expect(correosA(s.correo)).toHaveLength(0);
    expect((await fila(s.id)).avisoReinscripcionEn).not.toBeNull();
    const avisos = await auditoria(g.gimnasio.id, ACCIONES_AUDITORIA.COBRO_AUTOMATICO_AVISO);
    expect(avisos.map((a) => a.datos)).toEqual([{ tipo: 'reinscripcion', resultado: 'enviado' }]);

    // Volver a avisar la misma cancelación no lo repite.
    prueba.app.sincronizarSuscripciones(g.gimnasio.id, [s.id]);
    await prueba.esperarSegundoPlano();
    expect(correosA(s.emailSocio)).toHaveLength(1);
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
    expect(correosA(s.emailSocio)).toHaveLength(0);

    expect((await reactivar()).statusCode).toBe(200);
    const [correo, ...otros] = correosA(s.emailSocio);
    expect(otros).toEqual([]);
    expect(correo?.texto).toContain(
      `Hola Socia, tu plan en ${g.gimnasio.nombre} se reactivó. Tu cobro automático se había detenido al congelarlo; ` +
        'si quieres seguir pagando de forma automática, actívalo de nuevo aquí: ',
    );

    // Congelar y reactivar de nuevo: `debeReinscribir` sigue en verdad, pero no se reenvía.
    expect((await congelar()).statusCode).toBe(200);
    expect((await reactivar()).statusCode).toBe(200);
    expect(correosA(s.emailSocio)).toHaveLength(1);
  });

  it('un correo que falló lo reintenta la tarea pasada la reserva', async () => {
    const g = await gimnasio();
    const s = await socio(g);
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarFechas(g, s);
    expect(correosA(s.emailSocio)).toHaveLength(0);
    expect(await fila(s.id)).toMatchObject({ avisoReinscripcionEn: null });
    expect((await fila(s.id)).avisoReinscripcionReservadoEn).not.toBeNull();

    expect(await enviarAvisos(dependenciasAvisos(enOtroMomento(5)), g.gimnasio.id)).toBe(0);
    expect(
      await enviarAvisos(dependenciasAvisos(enOtroMomento(MINUTOS_RESERVA + 5)), g.gimnasio.id),
    ).toBe(1);
    expect(correosA(s.emailSocio)).toHaveLength(1);
    expect(
      await enviarAvisos(dependenciasAvisos(enOtroMomento(MINUTOS_RESERVA + 90)), g.gimnasio.id),
    ).toBe(0);
    expect(correosA(s.emailSocio)).toHaveLength(1);
  });

  it('sin consentimiento o sin correo propio no se manda nada, y el correo del pagador no se usa', async () => {
    const g = await gimnasio();
    const sinConsentimiento = await socio(g, { aceptaCorreo: false });
    const sinEmail = await socio(g, { sinEmail: true });
    await cambiarFechas(g, sinConsentimiento);
    await cambiarFechas(g, sinEmail);

    for (const s of [sinConsentimiento, sinEmail]) {
      expect(await fila(s.id)).toMatchObject({ estado: 'cancelada', avisoReinscripcionEn: null });
      expect(correosA(s.correo)).toHaveLength(0);
    }
    expect(correosA(sinConsentimiento.emailSocio)).toHaveLength(0);
    // Y la tarea tampoco los toma (no tienen a quién escribirle).
    expect(await enviarAvisos(dependenciasAvisos(enOtroMomento(60)), g.gimnasio.id)).toBe(0);
  });

  it('no manda nada si el socio ya se inscribió de nuevo', async () => {
    const g = await gimnasio();
    const vieja = await socio(g);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: vieja.id },
      data: { estado: 'cancelada', motivoCancelacion: 'reinscribir', canceladaEn: new Date() },
    });
    await crearSuscripcionCobro(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      membresiaId: vieja.membresia.id,
      enlaceId: vieja.enlace.id,
      estado: 'pendiente',
    });
    expect(await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [vieja.id])).toBe(0);
    expect(correosA(vieja.emailSocio)).toHaveLength(0);
  });

  it('una inscripción que nunca llegó a activarse no manda invitación', async () => {
    const g = await gimnasio();
    const nunca = await socio(g, { estado: 'pendiente', sinActivacion: true });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: nunca.id },
      data: { estado: 'cancelada', motivoCancelacion: 'reinscribir', canceladaEn: new Date() },
    });
    expect(await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [nunca.id])).toBe(0);
    expect(correosA(nunca.emailSocio)).toHaveLength(0);
  });

  it('editar la duración de un plan con más de 20 suscripciones manda un correo a cada socio, sin repetir en la tarea', async () => {
    const g = await gimnasio();
    const socios: Socio[] = [];
    for (let i = 0; i < 25; i += 1) socios.push(await socio(g));
    const respuesta = await pedir('PUT', `/v1/planes/${g.plan.id}`, g.token, {
      nombre: g.plan.nombre,
      precio: PRECIO,
      duracionDias: 60,
      duracionMeses: 2,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);

    const unoCadaUno = () =>
      socios.every((s) => correosA(s.emailSocio).length === 1 && correosA(s.correo).length === 0);
    expect(unoCadaUno()).toBe(true);
    // La tarea pasa después, incluso pasada la reserva: nadie recibe otro.
    expect(await enviarAvisos(dependenciasAvisos(enOtroMomento(120)), g.gimnasio.id)).toBe(0);
    await ejecutarRecordatorios({
      prisma: app.prisma,
      enlaces: prueba.config,
      canales: prueba.canales,
      ahora: enOtroMomento(180),
      bloquear: () => app.intentarBloqueo('prueba:avisos-plan'),
      pagos: { proveedor: prueba.pagos, config: prueba.config },
    });
    expect(unoCadaUno()).toBe(true);
  });

  it('la tarea recupera una invitación que nunca se intentó, si la cancelación es de la última semana', async () => {
    const g = await gimnasio();
    const reciente = await socio(g);
    const antigua = await socio(g);
    const dias = (n: number) => new Date(Date.now() - n * 86_400_000);
    for (const [s, canceladaEn] of [
      [reciente, dias(1)],
      [antigua, dias(10)],
    ] as const) {
      await migrador.prisma.suscripcionCobro.update({
        where: { id: s.id },
        data: { estado: 'cancelada', motivoCancelacion: 'reinscribir', canceladaEn },
      });
    }
    expect(await enviarAvisos(dependenciasAvisos(), g.gimnasio.id)).toBe(1);
    expect(correosA(reciente.emailSocio)).toHaveLength(1);
    expect(correosA(antigua.emailSocio)).toHaveLength(0);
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

/** Una subida anotada en la suscripción, sin enviar todavía. */
async function conSubidaAnotada(g: Gimnasio, s: Socio, montoNuevo = 30_000) {
  await migrador.prisma.suscripcionCobro.update({
    where: { id: s.id },
    data: { montoNuevo, rigeDesde: fechaADate(sumarDias(s.dia, 30)) },
  });
}

describe('avisos de subida con casos de borde', () => {
  it('si el envío cruza la medianoche no se anota; el reintento calcula la fecha desde el día en que sale', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await conSubidaAnotada(g, s);

    const alDiaSiguiente = () => new Date(Date.now() + 36 * 3_600_000);
    const resultado = await enviarAvisoSubida(
      { ...dependenciasAvisos(), reloj: alDiaSiguiente },
      g.gimnasio.id,
      s.id,
    );
    expect(resultado).toBe('fallido');
    expect(correosA(s.correo)).toHaveLength(1);
    const sinAnotar = await fila(s.id);
    expect(sinAnotar.avisoSubidaEn).toBeNull();
    expect(sinAnotar.avisoSubidaReservadoEn).not.toBeNull();

    // Pasada la reserva, el reintento vuelve a calcular y esta vez lo anota.
    const pasada = enOtroMomento(MINUTOS_RESERVA + 5);
    expect(await enviarAvisoSubida(dependenciasAvisos(pasada), g.gimnasio.id, s.id)).toBe(
      'enviado',
    );
    expect((await fila(s.id)).avisoSubidaEn).not.toBeNull();
  });

  it('si el monto cambió mientras se enviaba, no se anota ese envío y el monto más nuevo tiene su propio correo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    await conSubidaAnotada(g, s, 30_000);

    const cambiaMientrasEnvia = {
      ...prueba.canales,
      correo: {
        canal: 'correo' as const,
        enviar: prueba.canales.correo.enviar.bind(prueba.canales.correo),
        enviarCorreo: async (correo: Parameters<typeof prueba.canales.correo.enviarCorreo>[0]) => {
          // Entre reservar y anotar, el precio sube otra vez (como lo deja `alinearPrecio`).
          await migrador.prisma.suscripcionCobro.update({
            where: { id: s.id },
            data: {
              montoNuevo: 32_000,
              rigeDesde: fechaADate(sumarDias(s.dia, 31)),
              avisoSubidaReservadoEn: null,
              avisoSubidaEn: null,
            },
          });
          return prueba.canales.correo.enviarCorreo(correo);
        },
      },
    };
    await enviarAvisoSubida(
      { ...dependenciasAvisos(), canales: cambiaMientrasEnvia },
      g.gimnasio.id,
      s.id,
    );
    expect(await fila(s.id)).toMatchObject({ montoNuevo: 32_000, avisoSubidaEn: null });

    expect(await enviarAvisoSubida(dependenciasAvisos(), g.gimnasio.id, s.id)).toBe('enviado');
    const textos = correosA(s.correo).map((c) => c.texto);
    expect(textos).toHaveLength(2);
    expect(textos[0]).toContain('será de $30.000');
    expect(textos[1]).toContain('será de $32.000');
    expect((await fila(s.id)).avisoSubidaEn).not.toBeNull();
  });

  it('la tarea no manda ningún correo fuera de la ventana horaria (09:00 a 20:59 de Chile) y sí dentro', async () => {
    const g = await gimnasio();
    const s = await socio(g, { vencimientoEnDias: 2 });
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarEspecial(g, s, 30_000);
    const invitada = await socio(g);
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    await cambiarFechas(g, invitada);
    expect(correosA(s.correo)).toHaveLength(0);
    expect(correosA(invitada.emailSocio)).toHaveLength(0);

    const correr = (ahora: Date) =>
      ejecutarRecordatorios({
        prisma: app.prisma,
        enlaces: prueba.config,
        canales: prueba.canales,
        ahora,
        bloquear: () => app.intentarBloqueo('prueba:avisos-ventana'),
        pagos: { proveedor: prueba.pagos, config: prueba.config },
      });
    // La tarea recorre todos los gimnasios activos, y la base de pruebas acumula los de los demás
    // tests (casi 200): dos corridas pasaban los 30 s. Mientras dura, solo queda activo este.
    const otros = await migrador.prisma.gimnasio.findMany({
      where: { activo: true, id: { not: g.gimnasio.id } },
      select: { id: true },
    });
    const activar = (activo: boolean) =>
      migrador.prisma.gimnasio.updateMany({
        where: { id: { in: otros.map(({ id }) => id) } },
        data: { activo },
      });
    await activar(false);
    try {
      // 23:00 en Chile (invierno, UTC-4): fuera de la ventana.
      await correr(new Date('2027-06-15T03:00:00Z'));
      expect(correosA(s.correo)).toHaveLength(0);
      expect(correosA(invitada.emailSocio)).toHaveLength(0);

      // 12:00 en Chile: salen los dos.
      await correr(new Date('2027-06-15T16:00:00Z'));
      expect(correosA(s.correo)).toHaveLength(1);
      expect(correosA(invitada.emailSocio)).toHaveLength(1);
    } finally {
      await activar(true);
    }
  });
});

describe('inscripción que Mercado Pago ya autorizó y el precio sube', () => {
  it('se activa con el monto que el socio aceptó y la subida pasa por el aviso, sin que Mercado Pago reciba el monto más alto', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    // La inscripción llega a Mercado Pago, el socio la autoriza a 25.000 y el aviso se atrasa.
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { desalineada: true },
    });
    await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id);
    const creada = await fila(s.id);
    const proveedorId = creada.proveedorSuscripcionId;
    if (proveedorId === null) throw new Error('No se creó la suscripción en el proveedor.');
    prueba.pagos.autorizar(proveedorId);
    expect(creada.estado).toBe('pendiente');

    const espia = vi.spyOn(prueba.pagos, 'actualizarSuscripcion');
    try {
      // El administrador sube el precio especial antes de que Corexa se entere de la autorización.
      expect((await cambiarEspecial(g, s, 30_000)).statusCode).toBe(200);

      const despues = await fila(s.id);
      expect(despues).toMatchObject({ estado: 'activa', monto: PRECIO, montoNuevo: 30_000 });
      // El aviso de 7 días salió, y recién entonces puede regir el monto más alto.
      expect(despues.avisoSubidaEn).not.toBeNull();
      expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(PRECIO);
      expect(
        espia.mock.calls.some(
          ([, , cambio]) => cambio.monto !== undefined && cambio.monto > PRECIO,
        ),
      ).toBe(false);
      const [correo, ...otros] = correosA(s.correo);
      expect(otros).toEqual([]);
      expect(correo?.texto).toContain('será de $30.000 (antes $25.000)');
    } finally {
      espia.mockRestore();
    }
  });

  it('si el precio baja mientras estaba sin autorizar, se activa y la baja rige ya', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { desalineada: true },
    });
    await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id);
    const proveedorId = (await fila(s.id)).proveedorSuscripcionId;
    if (proveedorId === null) throw new Error('No se creó la suscripción en el proveedor.');
    prueba.pagos.autorizar(proveedorId);

    expect((await cambiarEspecial(g, s, 20_000)).statusCode).toBe(200);
    expect(await fila(s.id)).toMatchObject({ estado: 'activa', monto: 20_000, montoNuevo: null });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(20_000);
  });
});

/** La inscripción llega a Mercado Pago y el socio la autoriza; Corexa todavía no se entera. */
async function creadaYAutorizada(g: Gimnasio, s: Socio): Promise<string> {
  await migrador.prisma.suscripcionCobro.update({
    where: { id: s.id },
    data: { desalineada: true },
  });
  await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id);
  const proveedorId = (await fila(s.id)).proveedorSuscripcionId;
  if (proveedorId === null) throw new Error('No se creó la suscripción en el proveedor.');
  prueba.pagos.autorizar(proveedorId);
  return proveedorId;
}

const precioEspecial = (s: Socio, monto: number) =>
  migrador.prisma.membresia.update({
    where: { id: s.membresia.id },
    data: { precioEspecial: monto, motivoPrecioEspecial: 'Convenio' },
  });

describe('subida de precio que se cruza con una activación', () => {
  it('una fila leída como pendiente y activada después no recibe el monto más alto sin aviso', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    const proveedorId = await creadaYAutorizada(g, s);
    // La edición del plan lee la fila cuando todavía es `pendiente`...
    const vista = await fila(s.id);
    expect(vista.estado).toBe('pendiente');
    // ...y antes de que escriba, otra solicitud la activa con el monto que el socio aceptó.
    expect(await refrescarDesdeProveedor(dependenciasSinc(), g.gimnasio.id, s.id)).toBe('activada');
    await precioEspecial(s, 30_000);

    const espia = vi.spyOn(prueba.pagos, 'actualizarSuscripcion');
    try {
      await enContexto(app.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
        alinearPrecio(tx, vista, new Date()),
      );
      expect(await fila(s.id)).toMatchObject({
        estado: 'activa',
        monto: PRECIO,
        montoNuevo: 30_000,
      });

      await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [s.id]);
      await sincronizarPendientes(dependenciasSinc(), g.gimnasio.id, { ids: [s.id] });

      const despues = await fila(s.id);
      expect(despues).toMatchObject({ monto: PRECIO, montoNuevo: 30_000 });
      expect(despues.avisoSubidaEn).not.toBeNull();
      expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(PRECIO);
      expect(
        espia.mock.calls.some(
          ([, , cambio]) => cambio.monto !== undefined && cambio.monto > PRECIO,
        ),
      ).toBe(false);
      const [correo, ...otros] = correosA(s.correo);
      expect(otros).toEqual([]);
      expect(correo?.texto).toContain('será de $30.000 (antes $25.000)');
    } finally {
      espia.mockRestore();
    }
  });

  it('una activa con un monto más alto que el de Mercado Pago y sin aviso vuelve a su monto y la subida pasa por el aviso', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    const proveedorId = await creadaYAutorizada(g, s);
    expect(await refrescarDesdeProveedor(dependenciasSinc(), g.gimnasio.id, s.id)).toBe('activada');
    // Una escritura con la fila vieja dejó el monto más alto, sin monto nuevo ni aviso.
    await precioEspecial(s, 30_000);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { monto: 30_000, desalineada: true },
    });

    const espia = vi.spyOn(prueba.pagos, 'actualizarSuscripcion');
    try {
      await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id);
      await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [s.id]);
      expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: 30_000 });
      expect((await fila(s.id)).avisoSubidaEn).not.toBeNull();
      expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(PRECIO);
      expect(
        espia.mock.calls.some(
          ([, , cambio]) => cambio.monto !== undefined && cambio.monto > PRECIO,
        ),
      ).toBe(false);
      expect(correosA(s.correo)).toHaveLength(1);
    } finally {
      espia.mockRestore();
    }
  });

  it('un monto más alto sin aviso sobre un precio que ya no sube se devuelve al de Mercado Pago, sin monto nuevo', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    const proveedorId = await creadaYAutorizada(g, s);
    expect(await refrescarDesdeProveedor(dependenciasSinc(), g.gimnasio.id, s.id)).toBe('activada');
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: { monto: 30_000, desalineada: true },
    });
    await sincronizarSuscripcion(dependenciasSinc(), g.gimnasio.id, s.id);
    expect(await fila(s.id)).toMatchObject({ monto: PRECIO, montoNuevo: null, desalineada: false });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(PRECIO);
    expect(correosA(s.correo)).toHaveLength(0);
  });

  it('un aumento que ya cumplió su aviso sí llega a Mercado Pago', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    const proveedorId = await creadaYAutorizada(g, s);
    expect(await refrescarDesdeProveedor(dependenciasSinc(), g.gimnasio.id, s.id)).toBe('activada');
    await precioEspecial(s, 30_000);
    await migrador.prisma.suscripcionCobro.update({
      where: { id: s.id },
      data: {
        montoNuevo: 30_000,
        rigeDesde: fechaADate(hoy()),
        avisoSubidaReservadoEn: new Date(),
        avisoSubidaEn: new Date(),
        desalineada: false,
      },
    });
    await sincronizarPendientes(dependenciasSinc(), g.gimnasio.id);
    expect(await fila(s.id)).toMatchObject({ monto: 30_000, montoNuevo: null });
    expect(prueba.pagos.suscripciones.get(proveedorId)?.monto).toBe(30_000);
  });

  it('al activar una inscripción se vuelve a alinear el precio aunque el monto de Mercado Pago coincida con el de la fila', async () => {
    const g = await gimnasio();
    const s = await socio(g, { estado: 'pendiente', vencimientoEnDias: 3 });
    await creadaYAutorizada(g, s);
    // El precio subió entre la lectura de la fila y la activación: la fila sigue en 25.000.
    await precioEspecial(s, 30_000);

    expect(await refrescarDesdeProveedor(dependenciasSinc(), g.gimnasio.id, s.id)).toBe('activada');
    expect(await fila(s.id)).toMatchObject({ estado: 'activa', monto: PRECIO, montoNuevo: 30_000 });
    await enviarAvisos(dependenciasAvisos(), g.gimnasio.id, [s.id]);
    expect(correosA(s.correo)).toHaveLength(1);
  });
});

describe('aviso de subida en lote que cruza la medianoche', () => {
  it('el tiempo de los envíos anteriores cuenta para el siguiente', async () => {
    const g = await gimnasio();
    const a = await socio(g, { vencimientoEnDias: 2 });
    const b = await socio(g, { vencimientoEnDias: 2 });
    await conSubidaAnotada(g, a);
    await conSubidaAnotada(g, b);

    // 10:00 en Chile: cada envío tarda 8 horas, el primero termina a las 18:00 y el segundo ya es
    // del día siguiente aunque, medido solo, tardó lo mismo que el primero.
    const inicio = new Date(`${hoy()}T13:00:00Z`);
    const lento = {
      ...prueba.canales,
      correo: {
        canal: 'correo' as const,
        enviar: prueba.canales.correo.enviar.bind(prueba.canales.correo),
        enviarCorreo: async (correo: Parameters<typeof prueba.canales.correo.enviarCorreo>[0]) => {
          vi.setSystemTime(new Date(Date.now() + 8 * 3_600_000));
          return prueba.canales.correo.enviarCorreo(correo);
        },
      },
    };
    vi.useFakeTimers({ toFake: ['Date'], now: inicio });
    let enviados: number;
    try {
      enviados = await enviarAvisos(
        { ...dependenciasAvisos(inicio), canales: lento },
        g.gimnasio.id,
      );
    } finally {
      vi.useRealTimers();
    }
    const [primero, segundo] = [a.id, b.id].sort();
    expect(enviados).toBe(1);
    expect((await fila(primero ?? '')).avisoSubidaEn).not.toBeNull();
    expect((await fila(segundo ?? '')).avisoSubidaEn).toBeNull();
  });
});
