import { randomBytes } from 'node:crypto';
import { ACCIONES_AUDITORIA } from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto, type ClienteBD, type ContextoBD } from '../../../src/lib/db/index.js';
import { buscarCodigoDatos, purgarEnviosDatos } from '../../../src/lib/db/sin-contexto.js';
import { tomarEnvio } from '../../../src/modules/datos-socio/tomar-envio.js';
import { purgarYRegistrar, type NombrePurga } from '../../../src/modules/purgas/purgar.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { LARGO_EXCEDIDO, SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasio,
  crearGimnasioCompleto,
  crearUsuario,
  rutFicticio,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Actualiza tus datos: el código del QR, los envíos de los socios y el interruptor por gimnasio.
 * Se prueba con el rol de la aplicación y sin filtrar por gimnasio, para demostrar que protege
 * la base.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;
let superadminId: string;
let codigoA: { id: string; codigo: string };
let codigoB: { id: string; codigo: string };
let envioA: { id: string };
let envioB: { id: string };

/** 16 bytes en base64url son los 22 caracteres del código. */
const codigoNuevo = () => randomBytes(16).toString('base64url');

const datosCodigo = (g: GimnasioCompleto) => ({
  gimnasioId: g.gimnasio.id,
  codigo: codigoNuevo(),
  creadoPorId: g.admin.id,
});

const datosEnvio = (gimnasioId: string) => ({
  gimnasioId,
  rut: rutFicticio(),
  nombre: 'Persona',
  apellido: 'De Prueba',
  telefono: '+56987654321',
  aceptaWhatsapp: false,
  aceptaCorreo: false,
});

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
  superadminId = (await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' })).id;
  codigoA = await migrador.prisma.codigoDatos.create({ data: datosCodigo(a) });
  codigoB = await migrador.prisma.codigoDatos.create({ data: datosCodigo(b) });
  envioA = await migrador.prisma.envioDatos.create({ data: datosEnvio(a.gimnasio.id) });
  envioB = await migrador.prisma.envioDatos.create({ data: datosEnvio(b.gimnasio.id) });
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const como = <T>(contexto: ContextoBD, operacion: Operacion<T>) =>
  enContexto(app.prisma, contexto, operacion);
const comoAdminA = <T>(operacion: Operacion<T>) =>
  como(contextoDe(a.admin.id, a.gimnasio.id), operacion);
const comoSuperadmin = <T>(gimnasioId: string, operacion: Operacion<T>) =>
  como({ usuarioId: superadminId, gimnasioId, superadmin: true }, operacion);

const encendidoDe = async (gimnasioId: string) =>
  (await migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id: gimnasioId } })).actualizarDatos;

describe('envios_datos', () => {
  it('sin contexto no se ve nada', async () => {
    await expect(app.prisma.envioDatos.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio da de alta, lee, cambia y borra los suyos', async () => {
    const visto = await comoAdminA(async (tx) => {
      const creado = await tx.envioDatos.create({ data: datosEnvio(a.gimnasio.id) });
      const cambiado = await tx.envioDatos.update({
        where: { id: creado.id },
        data: {
          nombre: 'Otra',
          apellido: 'Persona',
          fechaNacimiento: new Date('2011-05-14T00:00:00Z'),
          telefono: '+56911112222',
          email: 'persona@example.com',
          aceptaWhatsapp: true,
          aceptaCorreo: true,
          veces: 2,
          enviadoEn: new Date('2026-01-02T00:00:00Z'),
        },
      });
      const ids = (await tx.envioDatos.findMany()).map((e) => e.id);
      const borrados = (await tx.envioDatos.deleteMany({ where: { id: creado.id } })).count;
      return { creado, cambiado, ids, borrados };
    });
    expect(visto.creado.veces).toBe(1);
    expect(visto.cambiado.veces).toBe(2);
    expect(visto.ids).toEqual(expect.arrayContaining([envioA.id, visto.creado.id]));
    expect(visto.ids).not.toContain(envioB.id);
    expect(visto.borrados).toBe(1);
  });

  it('un gimnasio no lee, crea, cambia ni borra envíos de otro', async () => {
    const visto = await comoAdminA(async (tx) => ({
      deB: await tx.envioDatos.findMany({ where: { gimnasioId: b.gimnasio.id } }),
      cambiados: (
        await tx.envioDatos.updateMany({ where: { id: envioB.id }, data: { nombre: 'Ajeno' } })
      ).count,
      borrados: (await tx.envioDatos.deleteMany({ where: { id: envioB.id } })).count,
    }));
    expect(visto).toEqual({ deB: [], cambiados: 0, borrados: 0 });
    await expect(
      comoAdminA((tx) => tx.envioDatos.create({ data: datosEnvio(b.gimnasio.id) })),
    ).rejects.toThrow(VIOLA_RLS);
    await expect(
      migrador.prisma.envioDatos.findUniqueOrThrow({ where: { id: envioB.id } }),
    ).resolves.toMatchObject({ nombre: 'Persona' });
  });

  it('un gimnasio no toma el envío de otro para crear o revisar', async () => {
    await expect(comoAdminA((tx) => tomarEnvio(tx, a.gimnasio.id, envioB.id, 1))).rejects.toThrow(
      'Este envío ya fue revisado.',
    );
  });

  it('la aplicación no cambia de quién es un envío, su RUT ni cuándo llegó primero', async () => {
    for (const data of [
      { gimnasioId: b.gimnasio.id },
      { rut: rutFicticio() },
      { creadoEn: new Date('2000-01-01') },
    ]) {
      await expect(
        comoAdminA((tx) => tx.envioDatos.updateMany({ where: { id: envioA.id }, data })),
      ).rejects.toThrow(SIN_PERMISO);
    }
  });

  it('hay un solo envío por RUT en cada gimnasio', async () => {
    const datos = datosEnvio(a.gimnasio.id);
    await migrador.prisma.envioDatos.create({ data: datos });
    await expect(migrador.prisma.envioDatos.create({ data: datos })).rejects.toThrow(
      /Unique constraint/,
    );
    await expect(
      migrador.prisma.envioDatos.create({ data: { ...datos, gimnasioId: b.gimnasio.id } }),
    ).resolves.toMatchObject({ rut: datos.rut });
  });

  it('admite un RUT de 9 cifras y no uno de 10', async () => {
    await expect(
      migrador.prisma.envioDatos.create({
        data: { ...datosEnvio(a.gimnasio.id), rut: '100123456-7' },
      }),
    ).resolves.toMatchObject({ rut: '100123456-7' });
    // Con 10 cifras ya no cabe en la columna: lo rechaza antes de llegar al CHECK.
    await expect(
      migrador.prisma.envioDatos.create({
        data: { ...datosEnvio(a.gimnasio.id), rut: '1234567890-3' },
      }),
    ).rejects.toThrow(LARGO_EXCEDIDO);
  });

  it.each([
    ['un RUT sin guion', { rut: '123456785' }, 'envios_datos_rut_check'],
    ['un teléfono fijo', { telefono: '+56221234567' }, 'envios_datos_telefono_check'],
    ['un nombre en blanco', { nombre: ' ' }, 'envios_datos_nombre_check'],
    ['un apellido en blanco', { apellido: '' }, 'envios_datos_nombre_check'],
    ['cero veces', { veces: 0 }, 'envios_datos_veces_check'],
    ['aceptar correo sin correo', { aceptaCorreo: true }, 'envios_datos_correo_check'],
    ['un correo en mayúsculas', { email: 'A@example.com' }, 'envios_datos_email_check'],
  ])('rechaza %s', async (_caso, cambio, restriccion) => {
    await expect(
      migrador.prisma.envioDatos.create({ data: { ...datosEnvio(a.gimnasio.id), ...cambio } }),
    ).rejects.toThrow(restriccion);
  });
});

describe('codigos_datos', () => {
  it('sin contexto no se ve nada', async () => {
    await expect(app.prisma.codigoDatos.findMany()).resolves.toEqual([]);
  });

  it('un gimnasio no lee, crea ni desactiva códigos de otro', async () => {
    const visto = await comoAdminA(async (tx) => ({
      ids: (await tx.codigoDatos.findMany()).map((c) => c.id),
      desactivados: (
        await tx.codigoDatos.updateMany({
          where: { id: codigoB.id },
          data: { desactivadoEn: new Date() },
        })
      ).count,
    }));
    expect(visto).toEqual({ ids: [codigoA.id], desactivados: 0 });
    await expect(
      comoAdminA((tx) =>
        tx.codigoDatos.create({ data: { ...datosCodigo(b), desactivadoEn: new Date() } }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('quien lo crea es del mismo gimnasio', async () => {
    await expect(
      comoAdminA((tx) =>
        tx.codigoDatos.create({
          data: { ...datosCodigo(a), creadoPorId: b.admin.id, desactivadoEn: new Date() },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('hay un solo código activo por gimnasio, con 22 caracteres y sin repetirse', async () => {
    await expect(migrador.prisma.codigoDatos.create({ data: datosCodigo(a) })).rejects.toThrow(
      /Unique constraint/,
    );
    const inactivo = { ...datosCodigo(a), desactivadoEn: new Date() };
    await expect(
      migrador.prisma.codigoDatos.create({ data: { ...inactivo, codigo: codigoB.codigo } }),
    ).rejects.toThrow(/Unique constraint/);
    await expect(
      migrador.prisma.codigoDatos.create({ data: { ...inactivo, codigo: 'corto' } }),
    ).rejects.toThrow('codigos_datos_codigo_check');
  });

  it('la aplicación no borra ni cambia otra cosa que la desactivación', async () => {
    await expect(comoAdminA((tx) => tx.codigoDatos.deleteMany())).rejects.toThrow(SIN_PERMISO);
    for (const data of [
      { gimnasioId: b.gimnasio.id },
      { codigo: codigoNuevo() },
      { creadoPorId: b.admin.id },
    ]) {
      await expect(
        comoAdminA((tx) => tx.codigoDatos.updateMany({ where: { id: codigoA.id }, data })),
      ).rejects.toThrow(SIN_PERMISO);
    }
  });
});

describe('codigo_datos_por_codigo', () => {
  /** Un gimnasio con la función encendida y su código activo. */
  async function conCodigo() {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await migrador.prisma.gimnasio.update({
      where: { id: g.gimnasio.id },
      data: { actualizarDatos: true },
    });
    const codigo = await migrador.prisma.codigoDatos.create({ data: datosCodigo(g) });
    return { g, codigo };
  }

  it('resuelve el código activo, sin sesión', async () => {
    const { g, codigo } = await conCodigo();
    await expect(buscarCodigoDatos(app.prisma, codigo.codigo)).resolves.toEqual({
      id: codigo.id,
      gimnasioId: g.gimnasio.id,
      creadoPorId: g.admin.id,
      gimnasio: g.gimnasio.nombre,
    });
  });

  it('no resuelve un código que no existe ni uno desactivado al cambiarlo', async () => {
    const { g, codigo } = await conCodigo();
    await expect(buscarCodigoDatos(app.prisma, codigoNuevo())).resolves.toBeNull();
    await migrador.prisma.codigoDatos.update({
      where: { id: codigo.id },
      data: { desactivadoEn: new Date() },
    });
    const nuevo = await migrador.prisma.codigoDatos.create({ data: datosCodigo(g) });
    await expect(buscarCodigoDatos(app.prisma, codigo.codigo)).resolves.toBeNull();
    await expect(buscarCodigoDatos(app.prisma, nuevo.codigo)).resolves.toMatchObject({
      id: nuevo.id,
    });
  });

  it.each([
    ['con la función apagada', { actualizarDatos: false }],
    ['con el gimnasio inactivo', { activo: false }],
  ])('no resuelve %s', async (_caso, data) => {
    const { g, codigo } = await conCodigo();
    await migrador.prisma.gimnasio.update({ where: { id: g.gimnasio.id }, data });
    await expect(buscarCodigoDatos(app.prisma, codigo.codigo)).resolves.toBeNull();
  });
});

/** Un envío que llegó hace ese tiempo según el reloj de la base. */
async function envioDeHace(dias: number, horas = 0, minutos = 0) {
  const g = await crearGimnasioCompleto(migrador.prisma);
  const envio = await migrador.prisma.envioDatos.create({ data: datosEnvio(g.gimnasio.id) });
  await migrador.prisma.$executeRaw`
    UPDATE envios_datos SET enviado_en = now() - make_interval(
      days => ${dias}::int, hours => ${horas}::int, mins => ${minutos}::int)
    WHERE id = ${envio.id}::uuid`;
  return envio;
}

const quedan = (id: string) => migrador.prisma.envioDatos.count({ where: { id } });
const huellasDe = (id: string) => migrador.prisma.auditoria.findMany({ where: { entidadId: id } });

describe('purgar_envios_datos', () => {
  it('borra a los 30 días del último envío, no a los 29, y deja solo ids', async () => {
    const vencido = await envioDeHace(30);
    // Se purga cada hora: vence una hora antes para no pasar nunca de los 30 días.
    const porVencer = await envioDeHace(29, 23, 30);
    const vigente = await envioDeHace(29);
    // Cuenta el último envío, no el primero.
    const reenviado = await envioDeHace(0);
    await migrador.prisma.$executeRaw`
      UPDATE envios_datos SET creado_en = now() - interval '90 days'
      WHERE id = ${reenviado.id}::uuid`;

    await expect(purgarEnviosDatos(app.prisma)).resolves.toBeGreaterThanOrEqual(1);

    expect(await quedan(vencido.id)).toBe(0);
    expect(await quedan(porVencer.id)).toBe(0);
    expect(await quedan(vigente.id)).toBe(1);
    expect(await quedan(reenviado.id)).toBe(1);
    const huellas = await huellasDe(vencido.id);
    expect(huellas).toHaveLength(1);
    expect(huellas[0]).toMatchObject({
      gimnasioId: vencido.gimnasioId,
      usuarioId: null,
      accion: ACCIONES_AUDITORIA.DATOS_SOCIO_PURGAR,
      entidad: 'envio_datos',
      datos: {},
    });
    expect(await huellasDe(vigente.id)).toEqual([]);
  });

  it('solo la ejecutan la aplicación y el dueño, no cualquiera', async () => {
    const [fila] = await migrador.prisma.$queryRaw<{ publico: boolean; aplicacion: boolean }[]>`
      SELECT EXISTS (
               SELECT 1 FROM pg_proc p, aclexplode(p.proacl) x
               WHERE p.proname IN ('purgar_envios_datos', 'codigo_datos_por_codigo')
                 AND x.grantee = 0
             ) AS "publico",
             has_function_privilege('corexa_aplicacion', 'purgar_envios_datos()', 'EXECUTE')
               AS "aplicacion"`;
    expect(fila).toEqual({ publico: false, aplicacion: true });
  });
});

describe('purgarYRegistrar con los envíos', () => {
  it('registra cuántos envíos borró, sin datos', async () => {
    await purgarYRegistrar(app.prisma, () => {});
    const envio = await envioDeHace(31);
    const eventos: Record<string, unknown>[] = [];

    await expect(purgarYRegistrar(app.prisma, (e) => eventos.push(e))).resolves.toEqual([]);

    expect(eventos).toEqual([{ evento: 'envios_datos_purgados', cantidad: 1 }]);
    expect(await quedan(envio.id)).toBe(0);
  });

  /** Las purgas, en el orden en que corren, con la función de la base que llama cada una. */
  const PURGAS: [NombrePurga, string][] = [
    ['papelera_socios', 'purgar_papelera_socios'],
    ['envios_datos', 'purgar_envios_datos'],
    ['sesiones', 'purgar_sesiones_antiguas'],
    ['auditoria', 'purgar_auditoria_antigua'],
    ['cuentas', 'purgar_cuentas_vencidas'],
    ['correos_cobro', 'purgar_correos_cobro'],
  ];
  const TODAS = PURGAS.map(([, funcion]) => funcion);

  /** La base de verdad, salvo las funciones nombradas, que fallan. Anota las que se llaman. */
  function sinFuncion(...rotas: string[]) {
    const llamadas: string[] = [];
    const prisma = {
      $queryRaw: (sql: TemplateStringsArray, ...valores: unknown[]) => {
        const texto = sql.join('');
        llamadas.push(...TODAS.filter((funcion) => texto.includes(funcion)));
        const rota = rotas.find((funcion) => texto.includes(funcion));
        return rota === undefined
          ? app.prisma.$queryRaw(sql, ...valores)
          : Promise.reject(new Error(`falló ${rota}`));
      },
    } as unknown as ClienteBD;
    return { prisma, llamadas };
  }

  it.each(PURGAS)('si falla la de %s, corren las otras cinco', async (purga, funcion) => {
    const { prisma, llamadas } = sinFuncion(funcion);
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(prisma, (e) => eventos.push(e));

    expect(fallas).toEqual([{ purga, error: 'Error' }]);
    expect(llamadas).toEqual(TODAS);
    // El mensaje del error puede traer datos: no sale en lo que se registra.
    expect(JSON.stringify({ fallas, eventos })).not.toContain(funcion);
  });

  it('dos fallas a la vez devuelven las dos y lo demás se purga', async () => {
    const envio = await envioDeHace(31);
    const { prisma } = sinFuncion('purgar_papelera_socios', 'purgar_cuentas_vencidas');
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(prisma, (e) => eventos.push(e));

    expect(fallas).toEqual([
      { purga: 'papelera_socios', error: 'Error' },
      { purga: 'cuentas', error: 'Error' },
    ]);
    expect(await quedan(envio.id)).toBe(0);
    expect(eventos).toContainEqual({ evento: 'envios_datos_purgados', cantidad: 1 });
  });
});

describe('eliminar un gimnasio vacío', () => {
  it('borra también su código y sus envíos', async () => {
    const gimnasio = await crearGimnasio(migrador.prisma);
    const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
    await migrador.prisma.codigoDatos.create({
      data: { gimnasioId: gimnasio.id, codigo: codigoNuevo(), creadoPorId: admin.id },
    });
    await migrador.prisma.envioDatos.create({ data: datosEnvio(gimnasio.id) });

    const filas = await comoSuperadmin(
      gimnasio.id,
      (tx) => tx.$queryRaw<{ resultado: string }[]>`SELECT eliminar_gimnasio_vacio() AS resultado`,
    );

    expect(filas[0]?.resultado).toBe('eliminado');
  });
});

describe('el interruptor actualizar_datos', () => {
  it('nace apagado', async () => {
    expect(await encendidoDe(a.gimnasio.id)).toBe(false);
  });

  it('el administrador no lo puede encender, ni por SQL en su contexto', async () => {
    const cambiados = await comoAdminA(async (tx) => ({
      porPrisma: (
        await tx.gimnasio.updateMany({
          where: { id: a.gimnasio.id },
          data: { actualizarDatos: true },
        })
      ).count,
      porSql: await tx.$executeRaw`
        UPDATE gimnasios SET actualizar_datos = true WHERE id = ${a.gimnasio.id}::uuid`,
    }));
    expect(cambiados).toEqual({ porPrisma: 0, porSql: 0 });
    expect(await encendidoDe(a.gimnasio.id)).toBe(false);
  });

  it('el superadmin lo enciende en el gimnasio de su contexto, y en ningún otro', async () => {
    const cambiados = await comoSuperadmin(a.gimnasio.id, async (tx) => ({
      propio: (
        await tx.gimnasio.updateMany({
          where: { id: a.gimnasio.id },
          data: { actualizarDatos: true },
        })
      ).count,
      ajeno: (
        await tx.gimnasio.updateMany({
          where: { id: b.gimnasio.id },
          data: { actualizarDatos: true },
        })
      ).count,
    }));
    expect(cambiados).toEqual({ propio: 1, ajeno: 0 });
    expect(await encendidoDe(a.gimnasio.id)).toBe(true);
    expect(await encendidoDe(b.gimnasio.id)).toBe(false);
  });
});
