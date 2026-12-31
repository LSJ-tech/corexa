import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { buscarSocioPorCodigoAvisos } from '../../../src/lib/db/sin-contexto.js';
import { darDeBajaCorreo } from '../../../src/modules/avisos-correo/baja.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/**
 * El código del enlace de baja y su búsqueda sin sesión. Se prueba con el rol de la aplicación y
 * sin filtrar por gimnasio, para demostrar que protege la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.socio.updateMany({
    where: { id: { in: [a.socio.id, b.socio.id] } },
    data: { email: 'mismo@example.com', aceptaCorreo: true, aceptaCorreoEn: new Date() },
  });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

const socioGuardado = (id: string) => migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
const comoAdminDeA = <T>(operacion: Parameters<typeof enContexto<T>>[2]) =>
  enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), operacion);

describe('socios.codigo_avisos', () => {
  it('cada socio nace con el suyo, distinto de sus otros códigos', async () => {
    const [deA, deB] = [await socioGuardado(a.socio.id), await socioGuardado(b.socio.id)];
    expect(deA.codigoAvisos).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(deA.codigoAvisos).not.toBe(deB.codigoAvisos);
    expect([deA.codigoAcceso, deA.codigoCarnet]).not.toContain(deA.codigoAvisos);
  });

  it('la aplicación no puede cambiarlo, ni el de sus propios socios', async () => {
    await expect(
      comoAdminDeA(
        (tx) => tx.$executeRaw`
          UPDATE socios SET codigo_avisos = generar_codigo_acceso()
          WHERE id = ${a.socio.id}::uuid`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('un gimnasio no anota la baja de un socio de otro', async () => {
    const cambiados = await comoAdminDeA(
      (tx) => tx.$executeRaw`
        UPDATE socios SET correo_baja_en = now(), acepta_correo = false
        WHERE id = ${b.socio.id}::uuid`,
    );
    expect(cambiados).toBe(0);
    await expect(socioGuardado(b.socio.id)).resolves.toMatchObject({
      aceptaCorreo: true,
      correoBajaEn: null,
    });
  });
});

describe('socio_por_codigo_avisos', () => {
  it('resuelve solo su socio, sin sesión, y la baja no toca al del otro gimnasio', async () => {
    const { codigoAvisos } = await socioGuardado(a.socio.id);
    await expect(buscarSocioPorCodigoAvisos(app.prisma, codigoAvisos)).resolves.toEqual({
      gimnasioId: a.gimnasio.id,
      socioId: a.socio.id,
      gimnasio: a.gimnasio.nombre,
    });

    await darDeBajaCorreo(app.prisma, codigoAvisos, new Date());

    expect((await socioGuardado(a.socio.id)).correoBajaEn).not.toBeNull();
    expect((await socioGuardado(b.socio.id)).correoBajaEn).toBeNull();
  });

  it('solo la ejecutan la aplicación y el dueño, no cualquiera', async () => {
    const [fila] = await migrador.prisma.$queryRaw<{ publico: boolean; aplicacion: boolean }[]>`
      SELECT EXISTS (
               SELECT 1 FROM pg_proc p, aclexplode(p.proacl) x
               WHERE p.proname = 'socio_por_codigo_avisos' AND x.grantee = 0
             ) AS "publico",
             has_function_privilege('corexa_aplicacion', 'socio_por_codigo_avisos(text)', 'EXECUTE')
               AS "aplicacion"`;
    expect(fila).toEqual({ publico: false, aplicacion: true });
  });
});
