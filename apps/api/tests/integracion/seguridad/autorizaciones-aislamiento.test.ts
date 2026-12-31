import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { buscarAutorizacionPorCodigo } from '../../../src/lib/db/sin-contexto.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { SIN_PERMISO, VIOLA_RLS } from '../../apoyo/errores.js';
import {
  crearGimnasioCompleto,
  crearSocio,
  rutFicticio,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Las autorizaciones de un adulto: aislamiento por gimnasio y la constancia que no se cambia. Se
 * prueba con el rol de la aplicación y sin filtrar por gimnasio.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

let a: GimnasioCompleto;
let b: GimnasioCompleto;

const envio = (gimnasioId: string) =>
  migrador.prisma.envioDatos.create({
    data: {
      gimnasioId,
      rut: rutFicticio(),
      nombre: 'Persona',
      apellido: 'De Prueba',
      telefono: '+56987654321',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
    },
  });

const datos = (gimnasioId: string, envioId: string) => ({
  gimnasioId,
  envioId,
  adultoNombre: 'Adulto de Prueba',
  adultoCorreo: 'adulto@example.com',
  relacion: 'mama',
  expiraEn: new Date(Date.now() + 60_000),
});

const peticion = async (gimnasioId: string) =>
  migrador.prisma.autorizacion.create({
    data: datos(gimnasioId, (await envio(gimnasioId)).id),
  });

/** Una constancia: aceptada y ya del socio. */
async function constancia(g: GimnasioCompleto) {
  const { id } = await peticion(g.gimnasio.id);
  const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
  return migrador.prisma.autorizacion.update({
    where: { id },
    data: {
      envioId: null,
      socioId: socio.id,
      estado: 'aceptada',
      via: 'enlace',
      adultoRut: '11111111-1',
      texto: 'Texto de prueba',
      versionTexto: '2026-12-31',
      respondidaEn: new Date(),
    },
  });
}

beforeAll(async () => {
  a = await crearGimnasioCompleto(migrador.prisma);
  b = await crearGimnasioCompleto(migrador.prisma);
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

type Operacion<T> = Parameters<typeof enContexto<T>>[2];
const comoA = <T>(operacion: Operacion<T>) =>
  enContexto(app.prisma, contextoDe(a.admin.id, a.gimnasio.id), operacion);

describe('autorizaciones', () => {
  it('sin contexto no se ve nada', async () => {
    await peticion(a.gimnasio.id);
    await expect(app.prisma.autorizacion.findMany()).resolves.toEqual([]);
  });

  it('cada gimnasio ve, cambia y borra solo las suyas', async () => {
    const ajena = await peticion(b.gimnasio.id);

    const vistas = await comoA((tx) => tx.autorizacion.findMany());
    expect(vistas.every((f) => f.gimnasioId === a.gimnasio.id)).toBe(true);
    const cambiadas = await comoA((tx) =>
      tx.autorizacion.updateMany({ where: { id: ajena.id }, data: { rutEquivocados: 3 } }),
    );
    const borradas = await comoA((tx) => tx.autorizacion.deleteMany({ where: { id: ajena.id } }));
    expect([cambiadas.count, borradas.count]).toEqual([0, 0]);
  });

  it('no se puede crear para otro gimnasio ni directamente en un socio', async () => {
    const { id: envioDeB } = await envio(b.gimnasio.id);
    await expect(
      comoA((tx) => tx.autorizacion.create({ data: datos(b.gimnasio.id, envioDeB) })),
    ).rejects.toThrow(VIOLA_RLS);
    const socio = await crearSocio(migrador.prisma, a.gimnasio.id);
    await expect(
      comoA((tx) =>
        tx.autorizacion.create({
          data: {
            ...datos(a.gimnasio.id, ''),
            envioId: null,
            socioId: socio.id,
            estado: 'aceptada',
            via: 'enlace',
            adultoRut: '11111111-1',
            texto: 'x',
            versionTexto: '2026-12-31',
            respondidaEn: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(VIOLA_RLS);
  });

  it('las llaves no cruzan gimnasios', async () => {
    const { id: envioDeB } = await envio(b.gimnasio.id);
    await expect(
      migrador.prisma.autorizacion.create({ data: datos(a.gimnasio.id, envioDeB) }),
    ).rejects.toThrow();
  });

  it('la constancia no se cambia ni se borra desde la aplicación', async () => {
    const fila = await constancia(a);

    const cambiadas = await comoA((tx) =>
      tx.autorizacion.updateMany({ where: { id: fila.id }, data: { adultoNombre: 'Otro' } }),
    );
    const borradas = await comoA((tx) => tx.autorizacion.deleteMany({ where: { id: fila.id } }));

    expect([cambiadas.count, borradas.count]).toEqual([0, 0]);
    await expect(
      migrador.prisma.autorizacion.findUniqueOrThrow({ where: { id: fila.id } }),
    ).resolves.toEqual(fila);
  });

  it.each(['id', 'gimnasio_id', 'creado_en', 'conservar_hasta'])(
    'la aplicación no puede cambiar %s',
    async (columna) => {
      await expect(
        comoA((tx) => tx.$executeRawUnsafe(`UPDATE autorizaciones SET ${columna} = ${columna}`)),
      ).rejects.toThrow(SIN_PERMISO);
    },
  );

  it.each([
    ['una pendiente con socio', { envioId: null, socio: true }],
    ['sin envío ni socio', { envioId: null }],
    ['aceptada sin texto', { estado: 'aceptada' }],
    ['de recepción sin quién la registró', { via: 'recepcion' }],
    ['con seis RUT equivocados', { rutEquivocados: 6 }],
  ])('la base rechaza %s', async (_caso, cambio) => {
    const fila = await peticion(a.gimnasio.id);
    const { socio, ...data } = { socio: false, ...cambio };
    const socioId = socio ? (await crearSocio(migrador.prisma, a.gimnasio.id)).id : null;
    await expect(
      migrador.prisma.autorizacion.update({ where: { id: fila.id }, data: { ...data, socioId } }),
    ).rejects.toThrow();
  });

  it('el código solo resuelve una petición que se puede responder', async () => {
    const gimnasioId = a.gimnasio.id;
    await migrador.prisma.gimnasio.update({
      where: { id: gimnasioId },
      data: { actualizarDatos: true },
    });
    const fila = await peticion(gimnasioId);
    const buscar = () => buscarAutorizacionPorCodigo(app.prisma, fila.codigo);

    await expect(buscar()).resolves.toMatchObject({ id: fila.id, gimnasioId });
    await expect(
      buscarAutorizacionPorCodigo(app.prisma, randomBytes(16).toString('base64url')),
    ).resolves.toBeNull();
    for (const data of [
      { expiraEn: new Date(Date.now() - 1000) },
      { rutEquivocados: 5 },
      { estado: 'rechazada' },
    ]) {
      await migrador.prisma.autorizacion.update({ where: { id: fila.id }, data });
      await expect(buscar()).resolves.toBeNull();
      await migrador.prisma.autorizacion.update({
        where: { id: fila.id },
        data: { expiraEn: fila.expiraEn, rutEquivocados: 0, estado: 'pendiente' },
      });
    }
    await migrador.prisma.gimnasio.update({
      where: { id: gimnasioId },
      data: { actualizarDatos: false },
    });
    await expect(buscar()).resolves.toBeNull();
  });
});
