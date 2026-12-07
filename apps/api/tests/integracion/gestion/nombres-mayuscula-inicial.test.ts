import { readFileSync } from 'node:fs';
import { tituloDePersona, tituloDePlan } from '@corexa/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio, rutFicticio } from '../../apoyo/fabricas.js';

/**
 * La migración que pone mayúscula inicial a lo ya guardado (diseño 2026-12-07) repite en SQL la
 * regla de `packages/shared`: aquí se ejecuta su archivo y se comparan ambas.
 */
const SQL = readFileSync(
  new URL(
    '../../../prisma/migrations/20261216000000_nombres_con_mayuscula_inicial/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

const PERSONAS = [
  'JUAN PÉREZ',
  'MARÍA DE LOS ÁNGELES',
  'de la fuente',
  'MUÑOZ',
  'ñandú',
  'JEAN-PIERRE',
  "o'higgins",
  'J.P.',
  '  ana    maría  ',
  'ANA MARÍA',
  'McDonald DeLuca',
  'Juan PABLO',
  'Ya Está',
];
const PLANES = [
  'PLAN ESPECIAL',
  'Full estudiante media',
  '2x semana',
  '3X SEMANA',
  'plan de 3 meses',
  'Pase VIP',
  'pase VIP (mañana)',
  'PLAN VIP',
];

const migrador = conectarComoMigrador();

afterAll(async () => {
  await migrador.cerrar();
});

async function migrar(): Promise<void> {
  const cliente = new pg.Client({ connectionString: process.env.TEST_DATABASE_MIGRATION_URL });
  await cliente.connect();
  try {
    await cliente.query(SQL);
  } finally {
    await cliente.end();
  }
}

const socio = (gimnasioId: string, nombre: string, apellido: string, eliminadoEn?: Date) =>
  migrador.prisma.socio.create({
    data: {
      gimnasioId,
      rut: rutFicticio(),
      nombre,
      apellido,
      telefono: '+56912345678',
      ...(eliminadoEn === undefined ? {} : { eliminadoEn, activo: false }),
    },
  });

const plan = (gimnasioId: string, nombre: string) =>
  migrador.prisma.plan.create({
    data: { gimnasioId, nombre, precio: 25_000, duracionDias: 30 },
  });

const auditorias = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: 'datos.corregir_mayusculas' },
  });

describe('migración de mayúscula inicial', () => {
  let gimnasioId: string;
  const socios: { id: string; escrito: string }[] = [];
  const planes: { id: string; escrito: string }[] = [];
  let anonimizado: string;
  let repetidos: string[];

  beforeAll(async () => {
    gimnasioId = (await crearGimnasio(migrador.prisma)).id;
    for (const escrito of PERSONAS) {
      socios.push({ id: (await socio(gimnasioId, escrito, escrito)).id, escrito });
    }
    for (const escrito of PLANES) {
      planes.push({ id: (await plan(gimnasioId, escrito)).id, escrito });
    }
    anonimizado = (await socio(gimnasioId, 'Socio', 'eliminado', new Date())).id;
    // Los dos primeros quedarían iguales a otro plan; no se tocan.
    repetidos = [];
    for (const nombre of ['MENSUAL', 'mensual', 'ANUAL', 'Anual']) {
      repetidos.push((await plan(gimnasioId, nombre)).id);
    }
    await migrar();
  });

  it('corrige nombres y apellidos igual que la regla de la aplicación', async () => {
    for (const { id, escrito } of socios) {
      const guardado = await migrador.prisma.socio.findUniqueOrThrow({ where: { id } });
      expect(guardado.nombre).toBe(tituloDePersona(escrito));
      expect(guardado.apellido).toBe(tituloDePersona(escrito));
    }
  });

  it('corrige los planes igual que la regla de la aplicación', async () => {
    for (const { id, escrito } of planes) {
      const guardado = await migrador.prisma.plan.findUniqueOrThrow({ where: { id } });
      expect(guardado.nombre).toBe(tituloDePlan(escrito));
    }
  });

  it('no toca a los socios anonimizados', async () => {
    const guardado = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: anonimizado } });
    expect(guardado.apellido).toBe('eliminado');
  });

  it('deja como están los planes que chocarían con otro', async () => {
    const nombres = await Promise.all(
      repetidos.map(
        async (id) => (await migrador.prisma.plan.findUniqueOrThrow({ where: { id } })).nombre,
      ),
    );
    expect(nombres).toEqual(['MENSUAL', 'mensual', 'ANUAL', 'Anual']);
  });

  it('audita los ids cambiados sin nombres, y repetirla no cambia nada', async () => {
    const [registro] = await auditorias(gimnasioId);
    const datos = registro?.datos as { socios: string[]; planes: string[] };
    expect(datos.socios).toContain(socios[0]?.id);
    expect(datos.planes).toContain(planes[0]?.id);
    expect(datos.socios).not.toContain(anonimizado);
    expect(JSON.stringify(datos)).not.toMatch(/Juan|Plan/);

    await migrar();
    expect(await auditorias(gimnasioId)).toHaveLength(1);
  });
});
