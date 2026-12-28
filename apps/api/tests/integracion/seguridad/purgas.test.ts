import { randomBytes, randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import {
  purgarAuditoriaAntigua,
  purgarCorreosCobro,
  purgarSesionesAntiguas,
} from '../../../src/lib/db/sin-contexto.js';
import { activadasAlgunaVez } from '../../../src/modules/cobro-automatico/cancelacion.js';
import {
  cookieDe,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  refresh,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO } from '../../apoyo/errores.js';
import {
  crearEnlacePago,
  crearGimnasioCompleto,
  crearSuscripcionCobro,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Las purgas por antigüedad: sesiones e IP de la bitácora (6 meses), bitácora (2 años) y correo
 * del cobro automático (90 días). Se ejecutan con el rol de la aplicación; el del migrador solo
 * envejece las filas, con el reloj de la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();
let api: AppDePrueba;
let a: GimnasioCompleto;
let b: GimnasioCompleto;

beforeAll(async () => {
  api = await crearAppDePrueba();
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
});

afterAll(async () => {
  await api.cerrar();
  await app.cerrar();
  await migrador.cerrar();
});

/** La edad es un intervalo de PostgreSQL: '6 months -1 day' es seis meses menos un día. */
const envejecerSesion = (id: string, edad: string) =>
  migrador.prisma.$executeRaw`
    UPDATE sesiones SET creado_en = now() - ${edad}::interval WHERE id = ${id}::uuid`;

async function crearSesion(
  edad: string,
  opciones: { vigente?: boolean; revocada?: boolean; reemplazadaPorId?: string } = {},
) {
  const sesion = await migrador.prisma.sesion.create({
    data: {
      usuarioId: a.admin.id,
      familiaId: randomUUID(),
      refreshTokenHash: randomBytes(32).toString('hex'),
      expiraEn: new Date(Date.now() + (opciones.vigente === true ? 1 : -1) * 3_600_000),
      revocadaEn: opciones.revocada === true ? new Date() : null,
      motivoRevocacion: opciones.revocada === true ? 'rotacion' : null,
      reemplazadaPorId: opciones.reemplazadaPorId ?? null,
    },
  });
  await envejecerSesion(sesion.id, edad);
  return sesion.id;
}

const quedaSesion = (id: string) => migrador.prisma.sesion.count({ where: { id } });

async function crearAuditoria(
  edad: string,
  datos: {
    gimnasioId: string | null;
    accion?: string;
    entidad?: string;
    entidadId?: string;
    datos?: Record<string, string | number>;
  },
) {
  const fila = await migrador.prisma.auditoria.create({
    data: { accion: 'prueba.purga', entidad: 'prueba', ...datos },
  });
  await migrador.prisma.$executeRaw`
    UPDATE auditoria SET creado_en = now() - ${edad}::interval WHERE id = ${fila.id}::uuid`;
  return fila.id;
}

const auditoriaDe = (id: string) => migrador.prisma.auditoria.findUnique({ where: { id } });

describe('purgar_sesiones_antiguas', () => {
  it('borra a los 6 meses de creada, no antes', async () => {
    const reciente = await crearSesion('6 months -1 day');
    const vencida = await crearSesion('6 months 1 day');
    // Se purga cada hora: vence una hora antes para no pasarse nunca del plazo.
    const porVencer = await crearSesion('6 months -30 minutes');
    const revocada = await crearSesion('7 months', { vigente: true, revocada: true });

    const { sesiones } = await purgarSesionesAntiguas(app.prisma);

    expect(sesiones).toBeGreaterThanOrEqual(3);
    expect(await quedaSesion(reciente)).toBe(1);
    expect(await quedaSesion(vencida)).toBe(0);
    expect(await quedaSesion(porVencer)).toBe(0);
    expect(await quedaSesion(revocada)).toBe(0);
  });

  it('no toca una sesión antigua que sigue vigente', async () => {
    const vigente = await crearSesion('7 months', { vigente: true });

    await purgarSesionesAntiguas(app.prisma);

    expect(await quedaSesion(vigente)).toBe(1);
  });

  it('borra entera una cadena de rotaciones vencida', async () => {
    const c = await crearSesion('7 months', { revocada: true });
    const bb = await crearSesion('7 months', { revocada: true, reemplazadaPorId: c });
    const aa = await crearSesion('7 months', { revocada: true, reemplazadaPorId: bb });

    await purgarSesionesAntiguas(app.prisma);

    expect(await migrador.prisma.sesion.count({ where: { id: { in: [aa, bb, c] } } })).toBe(0);
  });

  it('de una cadena con la última vigente queda solo esa, y se puede seguir renovando', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const ingreso = await login(api.app, usuario.email);
    const primera = await refresh(api.app, cookieDe(ingreso));
    const segunda = await refresh(api.app, cookieDe(primera));
    expect(segunda.statusCode).toBe(200);
    const cadena = await migrador.prisma.sesion.findMany({ where: { usuarioId: usuario.id } });
    expect(cadena).toHaveLength(3);
    for (const sesion of cadena) await envejecerSesion(sesion.id, '7 months');

    await purgarSesionesAntiguas(app.prisma);

    const quedan = await migrador.prisma.sesion.findMany({ where: { usuarioId: usuario.id } });
    expect(quedan.map((s) => s.id)).toEqual(
      cadena.filter((s) => s.revocadaEn === null).map((s) => s.id),
    );
    expect((await refresh(api.app, cookieDe(segunda))).statusCode).toBe(200);
  });

  it.each([
    ACCIONES_AUDITORIA.LOGIN_FALLIDO_REPETIDO,
    ACCIONES_AUDITORIA.REUSO_REFRESH,
    ACCIONES_AUDITORIA.RESTABLECER_PASSWORD,
  ])('quita a los 6 meses la IP de %s y conserva el resto', async (accion) => {
    const datos = { ip: '203.0.113.7', intentos: 5 };
    const reciente = await crearAuditoria('6 months -1 day', {
      gimnasioId: a.gimnasio.id,
      accion,
      datos,
    });
    const vencida = await crearAuditoria('6 months 1 day', {
      gimnasioId: a.gimnasio.id,
      accion,
      datos,
    });
    const porVencer = await crearAuditoria('6 months -30 minutes', {
      gimnasioId: null,
      accion,
      datos,
    });

    const { ips } = await purgarSesionesAntiguas(app.prisma);

    expect(ips).toBeGreaterThanOrEqual(2);
    expect((await auditoriaDe(reciente))?.datos).toEqual(datos);
    expect((await auditoriaDe(vencida))?.datos).toEqual({ intentos: 5 });
    expect((await auditoriaDe(porVencer))?.datos).toEqual({ intentos: 5 });
  });
});

describe('purgar_auditoria_antigua', () => {
  it('borra a los 2 años en todos los gimnasios y en la plataforma, no antes', async () => {
    const recientes: string[] = [];
    const vencidas: string[] = [];
    for (const gimnasioId of [a.gimnasio.id, b.gimnasio.id, null]) {
      recientes.push(await crearAuditoria('2 years -1 day', { gimnasioId }));
      vencidas.push(await crearAuditoria('2 years 1 day', { gimnasioId }));
      vencidas.push(await crearAuditoria('2 years -30 minutes', { gimnasioId }));
    }

    await expect(purgarAuditoriaAntigua(app.prisma)).resolves.toBeGreaterThanOrEqual(6);

    const contar = (ids: string[]) =>
      migrador.prisma.auditoria.count({ where: { id: { in: ids } } });
    expect(await contar(recientes)).toBe(3);
    expect(await contar(vencidas)).toBe(0);
  });

  it('conserva la activación y el monto del cobro automático', async () => {
    const suscripcionId = randomUUID();
    const conservadas: string[] = [];
    for (const accion of [
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
      ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO,
    ]) {
      conservadas.push(
        await crearAuditoria('3 years', {
          gimnasioId: a.gimnasio.id,
          accion,
          entidad: 'suscripcion_cobro',
          entidadId: suscripcionId,
        }),
      );
    }
    const activadas = () =>
      enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), async (tx) => [
        ...(await activadasAlgunaVez(tx, [suscripcionId])),
      ]);
    const antes = await activadas();

    await purgarAuditoriaAntigua(app.prisma);

    expect(antes).toEqual([suscripcionId]);
    expect(await activadas()).toEqual(antes);
    expect(await migrador.prisma.auditoria.count({ where: { id: { in: conservadas } } })).toBe(2);
  });
});

/**
 * Una suscripción de cobro, en su propio gimnasio, con `actualizado_en` de esa edad. La cancelada
 * lleva la misma en `cancelada_en`, salvo que se pida otra.
 */
async function suscripcion(
  estado: 'pendiente' | 'activa' | 'pausada' | 'cancelada',
  edad: string,
  edadCancelada = edad,
) {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const enlace = await crearEnlacePago(migrador.prisma, g.gimnasio.id, g.socio.id);
  const { id } = await crearSuscripcionCobro(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    membresiaId: g.membresia.id,
    enlaceId: enlace.id,
    estado: estado === 'cancelada' ? 'activa' : estado,
  });
  await migrador.prisma.$executeRaw`
    UPDATE suscripciones_cobro SET actualizado_en = now() - ${edad}::interval
    WHERE id = ${id}::uuid`;
  if (estado === 'cancelada') {
    await migrador.prisma.$executeRaw`
      UPDATE suscripciones_cobro
      SET estado = 'cancelada', motivo_cancelacion = 'gimnasio',
          cancelada_en = now() - ${edadCancelada}::interval
      WHERE id = ${id}::uuid`;
  }
  return migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });
}

const leerSuscripcion = (id: string) =>
  migrador.prisma.suscripcionCobro.findUniqueOrThrow({ where: { id } });

describe('purgar_correos_cobro', () => {
  it('vacía el correo a los 90 días de cancelada, sin tocar nada más', async () => {
    // `actualizado_en` va al revés que `cancelada_en`: el plazo se cuenta desde la cancelación.
    const reciente = await suscripcion('cancelada', '1 year', '89 days');
    const vencida = await suscripcion('cancelada', '1 day', '91 days');
    const porVencer = await suscripcion('cancelada', '89 days 23 hours 30 minutes');
    const activa = await suscripcion('activa', '1 year');
    const pausada = await suscripcion('pausada', '1 year');
    // Una activa con fecha de cancelación antigua, puesta a mano: manda el estado.
    const { id: conFecha } = await suscripcion('activa', '1 year');
    await migrador.prisma.$executeRaw`
      UPDATE suscripciones_cobro SET cancelada_en = now() - interval '1 year'
      WHERE id = ${conFecha}::uuid`;
    const noCancelada = await leerSuscripcion(conFecha);

    await expect(purgarCorreosCobro(app.prisma)).resolves.toBeGreaterThanOrEqual(2);

    expect(await leerSuscripcion(reciente.id)).toEqual(reciente);
    expect(await leerSuscripcion(vencida.id)).toEqual({ ...vencida, correoPagador: '' });
    expect(await leerSuscripcion(porVencer.id)).toEqual({ ...porVencer, correoPagador: '' });
    expect(await leerSuscripcion(activa.id)).toEqual(activa);
    expect(await leerSuscripcion(pausada.id)).toEqual(pausada);
    expect(noCancelada.canceladaEn).not.toBeNull();
    expect(await leerSuscripcion(noCancelada.id)).toEqual(noCancelada);
  });

  it('vacía el de una inscripción sin terminar a los 90 días de creada', async () => {
    const crear = async (estado: 'pendiente' | 'activa' | 'pausada', edad: string) => {
      const { id } = await suscripcion(estado, '1 day');
      await migrador.prisma.$executeRaw`
        UPDATE suscripciones_cobro SET creado_en = now() - ${edad}::interval
        WHERE id = ${id}::uuid`;
      return leerSuscripcion(id);
    };
    const reciente = await crear('pendiente', '89 days');
    const vencida = await crear('pendiente', '91 days');
    // Se purga cada hora: vence una hora antes para no pasarse nunca del plazo.
    const porVencer = await crear('pendiente', '89 days 23 hours 30 minutes');
    const activa = await crear('activa', '200 days');
    const pausada = await crear('pausada', '200 days');

    await purgarCorreosCobro(app.prisma);

    expect(await leerSuscripcion(reciente.id)).toEqual(reciente);
    expect(await leerSuscripcion(vencida.id)).toEqual({ ...vencida, correoPagador: '' });
    expect(await leerSuscripcion(porVencer.id)).toEqual({ ...porVencer, correoPagador: '' });
    expect(await leerSuscripcion(activa.id)).toEqual(activa);
    expect(await leerSuscripcion(pausada.id)).toEqual(pausada);
  });
});

describe('las purgas por antigüedad', () => {
  it('en la segunda pasada no queda nada por purgar', async () => {
    const purgar = async () => ({
      sesiones: await purgarSesionesAntiguas(app.prisma),
      auditoria: await purgarAuditoriaAntigua(app.prisma),
      correos: await purgarCorreosCobro(app.prisma),
    });
    await purgar();

    await expect(purgar()).resolves.toEqual({
      sesiones: { sesiones: 0, ips: 0 },
      auditoria: 0,
      correos: 0,
    });
  });

  it('la aplicación sigue sin poder borrar sesiones, bitácora ni usuarios', async () => {
    const { id } = await crearUsuario(migrador.prisma, {
      gimnasioId: a.gimnasio.id,
      rol: 'staff',
    });
    await expect(app.prisma.sesion.deleteMany()).rejects.toThrow(SIN_PERMISO);
    await expect(app.prisma.auditoria.deleteMany()).rejects.toThrow(SIN_PERMISO);
    await expect(app.prisma.usuario.deleteMany({ where: { id } })).rejects.toThrow(SIN_PERMISO);
  });

  it('solo las ejecutan la aplicación y el dueño, no cualquiera', async () => {
    const filas = await migrador.prisma.$queryRaw<
      { nombre: string; publico: boolean; aplicacion: boolean }[]
    >`
      SELECT p.proname::text AS "nombre",
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0)
               OR p.proacl IS NULL AS "publico",
             has_function_privilege('corexa_aplicacion', p.oid, 'EXECUTE') AS "aplicacion"
      FROM pg_proc p
      WHERE p.proname IN
        ('purgar_sesiones_antiguas', 'purgar_auditoria_antigua', 'purgar_correos_cobro')
      ORDER BY 1`;
    expect(filas).toEqual(
      ['purgar_auditoria_antigua', 'purgar_correos_cobro', 'purgar_sesiones_antiguas'].map(
        (nombre) => ({ nombre, publico: false, aplicacion: true }),
      ),
    );
  });
});
