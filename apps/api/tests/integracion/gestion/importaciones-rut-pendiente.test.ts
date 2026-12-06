import {
  ACCIONES_AUDITORIA,
  esRutValido,
  type ImportacionRealizada,
  type VistaPreviaImportacion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { armarExcel, ENCABEZADOS, type Celda } from '../../apoyo/excel.js';
import { crearPlan, rutFicticio } from '../../apoyo/fabricas.js';

/** Importar socios sin RUT (diseño 2026-12-06). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function nuevoGimnasio() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  return {
    id: gimnasio.id,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    token: accessTokenDe(await login(prueba.app, usuario.email)),
  };
}

type Gimnasio = Awaited<ReturnType<typeof nuevoGimnasio>>;

/** Fila sin RUT, salvo que se indique uno. */
function fila(g: Gimnasio, nombre: string, cambios: Record<string, Celda> = {}): Celda[] {
  const base: Record<string, Celda> = {
    Nombre: nombre,
    Apellido: 'Importada',
    Teléfono: '9 1234 5678',
    Plan: g.plan.nombre,
    'Fecha de vencimiento': new Date(Date.UTC(2027, 0, 31)),
    ...cambios,
  };
  return ENCABEZADOS.map((columna) => base[columna] ?? null);
}

const excel = (...filas: Celda[][]) => armarExcel([ENCABEZADOS, ...filas]);

async function subir(url: string, token: string, archivo: Buffer) {
  const formulario = new FormData();
  formulario.set('archivo', new Blob([new Uint8Array(archivo)]), 'socios.xlsx');
  const peticion = new Response(formulario);
  return prueba.app.inject({
    method: 'POST',
    url,
    headers: { ...conToken(token), 'content-type': peticion.headers.get('content-type') ?? '' },
    payload: Buffer.from(await peticion.arrayBuffer()),
  });
}

const vistaPrevia = async (g: Gimnasio, archivo: Buffer) =>
  (await subir('/v1/importaciones/vista-previa', g.token, archivo)).json<VistaPreviaImportacion>();

const importar = (g: Gimnasio, archivo: Buffer, validas: number, errores = 0, existentes = 0) =>
  subir(
    `/v1/importaciones?validas=${validas}&errores=${errores}&existentes=${existentes}`,
    g.token,
    archivo,
  );

const sociosDe = (gimnasioId: string) =>
  migrador.prisma.socio.findMany({
    where: { gimnasioId },
    include: { membresias: true },
    orderBy: { nombre: 'asc' },
  });

describe('importar socios sin RUT', () => {
  it('quedan con rut_pendiente, un RUT provisorio y su membresía', async () => {
    const g = await nuevoGimnasio();

    const respuesta = await importar(g, await excel(fila(g, 'Ana'), fila(g, 'Berta')), 2);

    expect(respuesta.statusCode).toBe(201);
    const socios = await sociosDe(g.id);
    expect(socios).toHaveLength(2);
    expect(new Set(socios.map((s) => s.rut)).size).toBe(2);
    for (const socio of socios) {
      expect(socio.rutPendiente).toBe(true);
      expect(socio.rut).toMatch(/^8\d{7}-[0-9K]$/);
      expect(esRutValido(socio.rut)).toBe(false);
      expect(socio.membresias).toHaveLength(1);
    }
  });

  it('la vista previa los informa con rut nulo, sin mostrar ningún provisorio', async () => {
    const g = await nuevoGimnasio();

    const vista = await vistaPrevia(g, await excel(fila(g, 'Ana')));

    expect(vista.resumen).toEqual({ validas: 1, errores: 0, existentes: 0 });
    expect(vista.filas[0]?.datos?.rut).toBeNull();
    expect(await sociosDe(g.id)).toHaveLength(0);
  });

  it('mezcla de filas con y sin RUT: se importan todas', async () => {
    const g = await nuevoGimnasio();
    const real = rutFicticio();

    const respuesta = await importar(
      g,
      await excel(fila(g, 'Ana', { RUT: real }), fila(g, 'Berta')),
      2,
    );

    expect(respuesta.json<ImportacionRealizada>()).toMatchObject({ importados: 2 });
    const [ana, berta] = await sociosDe(g.id);
    expect(ana).toMatchObject({ rut: real, rutPendiente: false });
    expect(berta?.rutPendiente).toBe(true);
  });

  it('subir el mismo archivo dos veces: la segunda todas existen y no se crea nada', async () => {
    const g = await nuevoGimnasio();
    const archivo = await excel(fila(g, 'Ana'), fila(g, 'Berta'));
    await importar(g, archivo, 2);

    const vista = await vistaPrevia(g, archivo);
    const otra = await importar(g, archivo, 0, 0, 2);

    expect(vista.resumen).toEqual({ validas: 0, errores: 0, existentes: 2 });
    expect(otra.statusCode).toBe(400);
    expect(await sociosDe(g.id)).toHaveLength(2);
  });

  it('dos importaciones simultáneas del mismo archivo no duplican socios', async () => {
    const g = await nuevoGimnasio();
    const archivo = await excel(fila(g, 'Ana'), fila(g, 'Berta'));

    const respuestas = await Promise.all([importar(g, archivo, 2), importar(g, archivo, 2)]);

    // La otra pierde: la revisión cambió (409) o la lectura de planillas estaba ocupada (429).
    const estados = respuestas.map((r) => r.statusCode).sort((a, b) => a - b);
    expect(estados[0]).toBe(201);
    expect([409, 429]).toContain(estados[1]);
    expect(await sociosDe(g.id)).toHaveLength(2);
  });

  it('espera a otra importación del mismo gimnasio antes de revisar', async () => {
    const g = await nuevoGimnasio();
    const archivo = await excel(fila(g, 'Ana'));
    let soltar: () => void = () => undefined;
    const suelto = new Promise<void>((resolve) => {
      soltar = resolve;
    });
    let tomado: () => void = () => undefined;
    const listo = new Promise<void>((resolve) => {
      tomado = resolve;
    });
    const ajena = migrador.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${`importacion:${g.id}`}, 0))`;
        tomado();
        await suelto;
      },
      { timeout: 20_000 },
    );
    await listo;

    let termino = false;
    const importando = importar(g, archivo, 1).then((respuesta) => {
      termino = true;
      return respuesta;
    });
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const esperaba = !termino;
    soltar();
    await ajena;

    expect((await importando).statusCode).toBe(201);
    expect(esperaba).toBe(true);
  });

  it('una fila con RUT de alguien que está pendiente da error y no se importa', async () => {
    const g = await nuevoGimnasio();
    await importar(g, await excel(fila(g, 'Ana')), 1);
    const conRut = await excel(fila(g, 'Ana', { RUT: rutFicticio() }));

    const vista = await vistaPrevia(g, conRut);
    const respuesta = await importar(g, conRut, 0, 1);

    expect(vista.filas[0]).toMatchObject({ estado: 'error', errores: [{ columna: 'RUT' }] });
    expect(respuesta.statusCode).toBe(400);
    expect(await sociosDe(g.id)).toHaveLength(1);
  });

  it('un socio eliminado no cuenta como existente: su "nombre" no bloquea la carga', async () => {
    const g = await nuevoGimnasio();
    await migrador.prisma.socio.create({
      data: {
        gimnasioId: g.id,
        rut: rutFicticio(),
        nombre: 'Ana',
        apellido: 'Importada',
        telefono: '+56912345678',
        eliminadoEn: new Date(),
      },
    });

    const vista = await vistaPrevia(g, await excel(fila(g, 'Ana')));

    expect(vista.resumen).toEqual({ validas: 1, errores: 0, existentes: 0 });
  });

  it('la auditoría de la importación no contiene RUT', async () => {
    const g = await nuevoGimnasio();
    await importar(g, await excel(fila(g, 'Ana')), 1);
    const [socio] = await sociosDe(g.id);

    const auditoria = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.IMPORTACION_EJECUTAR },
    });

    expect(JSON.stringify(auditoria.datos)).not.toContain(socio?.rut);
    expect(JSON.stringify(auditoria.datos)).toContain(socio?.id);
  });
});
