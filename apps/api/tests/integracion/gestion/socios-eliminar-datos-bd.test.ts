import { randomUUID } from 'node:crypto';
import { ACCIONES_AUDITORIA, esRutValido, fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasioCompleto,
  crearMembresia,
  crearSocio,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Eliminar los datos de un socio (diseño 2026-12-03): las funciones de la base anonimizan o
 * borran, guardan los datos reales en una papelera que la aplicación no puede leer, y solo el
 * rol de migraciones restaura.
 */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

type Resultado = 'borrado' | 'anonimizado' | 'ya_eliminado' | 'no_existe';

const eliminar = async (g: GimnasioCompleto, socioId: string): Promise<Resultado> => {
  const filas = await enContexto(
    bdApp.prisma,
    contextoDe(g.admin.id, g.gimnasio.id),
    (tx) => tx.$queryRaw<{ r: Resultado }[]>`SELECT eliminar_datos_socio(${socioId}::uuid) AS r`,
  );
  return filas[0]?.r ?? 'no_existe';
};

const papelera = (socioId: string) =>
  migrador.prisma.$queryRaw<
    {
      id: string;
      tipo: string;
      socio: Record<string, unknown>;
      membresias: Record<string, unknown>[];
      redactados: { t: string; id: string; c: string; v: unknown }[];
    }[]
  >`SELECT id::text, tipo, socio, membresias, redactados FROM socios_papelera WHERE socio_id = ${socioId}::uuid`;

/** Agrega un pago al socio (da "historial": el socio ya no se puede borrar del todo). */
async function conPago(g: GimnasioCompleto, referencia: string | null = null) {
  const hoy = hoyEnChile();
  return migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoy),
      referencia,
      registradoPorId: g.admin.id,
      vencimientoAnterior: g.membresia.vencimiento,
      vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 30 * 86_400_000),
    },
  });
}

describe('eliminar_datos_socio', () => {
  it('anonimiza al socio que tiene historial y guarda los datos reales en la papelera', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await migrador.prisma.socio.update({
      where: { id: g.socio.id },
      data: {
        email: 'real@example.com',
        fechaNacimiento: new Date('1990-05-05T00:00:00Z'),
        sexo: 'femenino',
        aceptaWhatsapp: true,
        aceptaWhatsappEn: new Date(),
        aceptaCorreo: true,
        aceptaCorreoEn: new Date(),
      },
    });
    await conPago(g);

    expect(await eliminar(g, g.socio.id)).toBe('anonimizado');

    const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: g.socio.id } });
    expect(socio).toMatchObject({
      nombre: 'Socio',
      apellido: 'eliminado',
      email: null,
      fechaNacimiento: null,
      fechaIngreso: null,
      sexo: null,
      aceptaWhatsapp: false,
      aceptaWhatsappEn: null,
      aceptaCorreo: false,
      aceptaCorreoEn: null,
      activo: false,
    });
    expect(socio.rut).not.toBe(g.socio.rut);
    expect(socio.telefono).not.toBe(g.socio.telefono);
    expect(socio.eliminadoEn).not.toBeNull();
    expect(socio.codigoAcceso).not.toBe(g.socio.codigoAcceso);
    expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(1);
    expect(
      (await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: g.membresia.id } })).estado,
    ).toBe('terminada');

    const [fila] = await papelera(g.socio.id);
    expect(fila?.tipo).toBe('anonimizado');
    expect(fila?.socio).toMatchObject({ rut: g.socio.rut, nombre: g.socio.nombre });
  });

  it('borra del todo al socio sin pagos ni ingresos, con sus membresías y avisos', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        tipo: 'preventivo',
        fechaObjetivo: g.membresia.vencimiento,
        cicloVencimiento: g.membresia.vencimiento,
        numero: 1,
        claveIdempotencia: `borrar-${randomUUID()}`,
      },
    });

    expect(await eliminar(g, g.socio.id)).toBe('borrado');

    expect(await migrador.prisma.socio.count({ where: { id: g.socio.id } })).toBe(0);
    expect(await migrador.prisma.membresia.count({ where: { socioId: g.socio.id } })).toBe(0);
    expect(await migrador.prisma.recordatorio.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(
      0,
    );
    const [fila] = await papelera(g.socio.id);
    expect(fila?.tipo).toBe('borrado');
    expect(fila?.socio).toMatchObject({ rut: g.socio.rut });
    expect(fila?.membresias).toHaveLength(1);
  });

  it('anonimiza al socio cuyo único historial es un cambio de vencimiento, y redacta el motivo', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const motivo = 'Avisó que Camila Ficticia no vendría';
    const ajuste = await migrador.prisma.ajusteVencimiento.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        tipo: 'correccion',
        vencimientoAnterior: g.membresia.vencimiento,
        vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 86_400_000),
        ingresos: 0,
        motivo,
        registradoPorId: g.admin.id,
      },
    });
    const motivoGuardado = async () =>
      (await migrador.prisma.ajusteVencimiento.findUniqueOrThrow({ where: { id: ajuste.id } }))
        .motivo;

    expect(await eliminar(g, g.socio.id)).toBe('anonimizado');
    expect(await motivoGuardado()).toBe('(eliminado)');

    const [fila] = await papelera(g.socio.id);
    expect(fila?.redactados).toContainEqual({
      t: 'ajustes_vencimiento',
      id: ajuste.id,
      c: 'motivo',
      v: motivo,
    });
    await migrador.prisma.$queryRaw`SELECT restaurar_socio(${fila?.id}::uuid)`;
    expect(await motivoGuardado()).toBe(motivo);
  });

  it('deja un RUT de reemplazo único, con formato válido para la base y dígito incorrecto', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const otro = await crearSocio(migrador.prisma, g.gimnasio.id);
    const otraMembresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      socioId: otro.id,
      planId: g.plan.id,
      creadoPorId: g.admin.id,
    });
    await migrador.prisma.pago.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: otraMembresia.id,
        monto: 1000,
        medio: 'efectivo',
        fechaPago: fechaADate(hoyEnChile()),
        registradoPorId: g.admin.id,
        vencimientoAnterior: otraMembresia.vencimiento,
        vencimientoNuevo: new Date(otraMembresia.vencimiento.getTime() + 86_400_000),
      },
    });
    await conPago(g);

    await eliminar(g, g.socio.id);
    await eliminar(g, otro.id);

    const filas = await migrador.prisma.socio.findMany({
      where: { id: { in: [g.socio.id, otro.id] } },
    });
    const ruts = filas.map((s) => s.rut);
    expect(new Set(ruts).size).toBe(2);
    for (const rut of ruts) {
      expect(rut).toMatch(/^[1-9][0-9]{0,7}-[0-9K]$/);
      expect(esRutValido(rut)).toBe(false);
    }
  });

  it('permite volver a inscribir a la persona con su RUT real', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await eliminar(g, g.socio.id);

    const nueva = await migrador.prisma.socio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        rut: g.socio.rut,
        nombre: 'Vuelve',
        apellido: 'Otra vez',
        telefono: '+56912345678',
      },
    });
    expect(nueva.rut).toBe(g.socio.rut);
  });

  it('deja omitidos los avisos pendientes del socio', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    const aviso = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        tipo: 'vencido',
        fechaObjetivo: g.membresia.vencimiento,
        cicloVencimiento: g.membresia.vencimiento,
        numero: 1,
        claveIdempotencia: `aviso-${randomUUID()}`,
        error: 'falló el envío a real@example.com',
      },
    });

    await eliminar(g, g.socio.id);

    const despues = await migrador.prisma.recordatorio.findUniqueOrThrow({
      where: { id: aviso.id },
    });
    expect(despues.estado).toBe('omitido');
    expect(despues.motivoOmision).toBe('socio eliminado');
    expect(despues.error).toBeNull();
  });

  it('vacía los textos libres y los guarda en la papelera', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const pago = await conPago(g, 'Transferencia de Juan Pérez');
    await migrador.prisma.membresia.update({
      where: { id: g.membresia.id },
      data: { motivoPrecioEspecial: 'Amigo de Juan Pérez', precioEspecial: 20_000 },
    });
    const ingreso = await migrador.prisma.asistencia.create({
      data: {
        gimnasioId: g.gimnasio.id,
        socioId: g.socio.id,
        membresiaId: g.membresia.id,
        registradoEn: new Date(),
        fecha: fechaADate(hoyEnChile()),
        origen: 'recepcion',
        registradoPorId: g.admin.id,
        estadoCobranza: 'al_dia',
        anuladaEn: new Date(),
        anuladaPorId: g.admin.id,
        motivoAnulacion: 'Era Juan Pérez, no entró',
      },
    });

    await eliminar(g, g.socio.id);

    expect(
      (await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } })).referencia,
    ).toBe('(eliminado)');
    expect(
      (await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: g.membresia.id } }))
        .motivoPrecioEspecial,
    ).toBe('(eliminado)');
    expect(
      (await migrador.prisma.asistencia.findUniqueOrThrow({ where: { id: ingreso.id } }))
        .motivoAnulacion,
    ).toBe('(eliminado)');
    const [fila] = await papelera(g.socio.id);
    expect(fila?.redactados).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ t: 'pagos', id: pago.id, c: 'referencia' }),
      ]),
    );
  });

  it('borra el id del mensaje de Meta, que lleva el teléfono, y la papelera lo conserva', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    const idDeMeta = 'wamid.HBgLNTY5MTIzNDU2NzgVAgARGBI';
    const aviso = await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        tipo: 'vencido',
        canal: 'whatsapp',
        estado: 'enviado',
        cicloVencimiento: g.membresia.vencimiento,
        fechaObjetivo: g.membresia.vencimiento,
        numero: 1,
        claveIdempotencia: `prueba-${randomUUID()}`,
        proveedorMensajeId: idDeMeta,
        enviadoEn: new Date(),
      },
    });
    const enBase = () =>
      migrador.prisma.recordatorio.findUniqueOrThrow({ where: { id: aviso.id } });

    expect(await eliminar(g, g.socio.id)).toBe('anonimizado');
    expect((await enBase()).proveedorMensajeId).toBeNull();

    const [guardado] = await papelera(g.socio.id);
    await migrador.prisma.$queryRaw`SELECT restaurar_socio(${guardado?.id}::uuid)::text`;
    expect((await enBase()).proveedorMensajeId).toBe(idDeMeta);
  });

  it('la BAJA de WhatsApp sobrevive a eliminar y restaurar, con o sin historial', async () => {
    for (const historial of [true, false]) {
      const g = await crearGimnasioCompleto(migrador.prisma);
      const baja = new Date('2026-05-05T15:00:00Z');
      await migrador.prisma.socio.update({
        where: { id: g.socio.id },
        data: { whatsappBajaEn: baja },
      });
      if (historial) await conPago(g);

      await eliminar(g, g.socio.id);
      const [guardado] = await papelera(g.socio.id);
      await migrador.prisma.$queryRaw`SELECT restaurar_socio(${guardado?.id}::uuid)::text`;

      const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: g.socio.id } });
      expect(socio.whatsappBajaEn).toEqual(baja);
    }
  });

  it.each([
    ['con historial', 'completa'],
    ['sin historial', 'completa'],
    ['con historial', 'sin la clave codigo_avisos'],
    ['sin historial', 'sin la clave codigo_avisos'],
  ])('la baja de correo sobrevive a eliminar y restaurar %s, papelera %s', async (caso, forma) => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const baja = new Date('2026-05-05T15:00:00Z');
    const antes = await migrador.prisma.socio.update({
      where: { id: g.socio.id },
      data: { correoBajaEn: baja },
    });
    const conHistorial = caso === 'con historial';
    if (conHistorial) await conPago(g);
    await eliminar(g, g.socio.id);
    // Como la que quedó guardada de un socio eliminado antes de publicar la baja.
    if (forma !== 'completa') {
      await migrador.prisma.$executeRaw`
        UPDATE socios_papelera SET socio = socio - 'codigo_avisos' - 'correo_baja_en'
        WHERE socio_id = ${g.socio.id}::uuid`;
    }

    const [guardado] = await papelera(g.socio.id);
    await migrador.prisma.$queryRaw`SELECT restaurar_socio(${guardado?.id}::uuid)::text`;

    const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: g.socio.id } });
    // La fila anonimizada nunca perdió sus columnas; la borrada sale de la papelera.
    const salioDeLaPapelera = !conHistorial && forma !== 'completa';
    expect(socio.correoBajaEn).toEqual(salioDeLaPapelera ? null : baja);
    expect(socio.codigoAvisos).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(socio.codigoAvisos === antes.codigoAvisos).toBe(!salioDeLaPapelera);
  });

  it('no deja el RUT ni el nombre en la auditoría ni en el detalle de las importaciones', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    const nombreReal = `${g.socio.nombre} ${g.socio.apellido}`;
    await migrador.prisma.auditoria.createMany({
      data: [
        {
          gimnasioId: g.gimnasio.id,
          usuarioId: g.admin.id,
          accion: ACCIONES_AUDITORIA.SOCIO_CREAR,
          entidad: 'socio',
          entidadId: g.socio.id,
          datos: { rut: g.socio.rut, nombre: nombreReal },
        },
        {
          gimnasioId: g.gimnasio.id,
          usuarioId: g.admin.id,
          accion: ACCIONES_AUDITORIA.SOCIO_EDITAR,
          entidad: 'socio',
          entidadId: g.socio.id,
          datos: { telefono: { antes: g.socio.telefono, despues: '+56999999999' } },
        },
      ],
    });
    await migrador.prisma.importacion.create({
      data: {
        gimnasioId: g.gimnasio.id,
        archivo: 'socios.xlsx',
        filasOk: 0,
        filasError: 1,
        filasOmitidas: 0,
        detalleErrores: [{ fila: 2, mensaje: `El RUT ${g.socio.rut} ya existe` }],
        creadoPorId: g.admin.id,
      },
    });

    await eliminar(g, g.socio.id);

    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.gimnasio.id, entidad: 'socio', entidadId: g.socio.id },
    });
    expect(auditoria.length).toBeGreaterThanOrEqual(2);
    expect(auditoria.every((fila) => JSON.stringify(fila.datos) === '{"redactado":true}')).toBe(
      true,
    );
    const todo = JSON.stringify([
      await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.gimnasio.id } }),
      await migrador.prisma.importacion.findMany({ where: { gimnasioId: g.gimnasio.id } }),
    ]);
    expect(todo).not.toContain(g.socio.rut);
    expect(todo).not.toContain(nombreReal);
    expect(todo).toContain('ELIMINADO');
  });

  it('no toca a un socio de otro gimnasio', async () => {
    const a = await crearGimnasioCompleto(migrador.prisma);
    const b = await crearGimnasioCompleto(migrador.prisma);

    expect(await eliminar(a, b.socio.id)).toBe('no_existe');

    const intacto = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: b.socio.id } });
    expect(intacto.rut).toBe(b.socio.rut);
    expect(intacto.eliminadoEn).toBeNull();
    expect(await papelera(b.socio.id)).toHaveLength(0);
  });

  it('responde ya_eliminado la segunda vez y serializa dos llamadas simultáneas', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);

    const resultados = await Promise.all([eliminar(g, g.socio.id), eliminar(g, g.socio.id)]);

    expect([...resultados].sort()).toEqual(['anonimizado', 'ya_eliminado']);
    expect(await papelera(g.socio.id)).toHaveLength(1);
    expect(await eliminar(g, g.socio.id)).toBe('ya_eliminado');
  });

  it('la aplicación no puede leer la papelera ni restaurar', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await eliminar(g, g.socio.id);
    const [fila] = await papelera(g.socio.id);

    await expect(
      enContexto(
        bdApp.prisma,
        contextoDe(g.admin.id, g.gimnasio.id),
        (tx) => tx.$queryRaw`SELECT * FROM socios_papelera`,
      ),
    ).rejects.toThrow();
    await expect(
      enContexto(
        bdApp.prisma,
        contextoDe(g.admin.id, g.gimnasio.id),
        (tx) => tx.$queryRaw`SELECT restaurar_socio(${fila?.id ?? ''}::uuid)`,
      ),
    ).rejects.toThrow();
  });
});

describe('purgar_papelera_socios', () => {
  it('borra solo lo vencido y lo deja auditado sin datos personales', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const h = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await conPago(h);
    await eliminar(g, g.socio.id);
    await eliminar(h, h.socio.id);
    await migrador.prisma.$executeRaw`
      UPDATE socios_papelera SET purgar_en = now() - interval '1 minute'
      WHERE socio_id = ${g.socio.id}::uuid`;

    const filas = await bdApp.prisma.$queryRaw<{ n: number }[]>`
      SELECT purgar_papelera_socios()::int AS n`;

    expect(filas[0]?.n).toBeGreaterThanOrEqual(1);
    expect(await papelera(g.socio.id)).toHaveLength(0);
    expect(await papelera(h.socio.id)).toHaveLength(1);
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { accion: ACCIONES_AUDITORIA.SOCIO_PAPELERA_PURGAR, entidadId: g.socio.id },
    });
    expect(auditoria?.datos).toEqual({ socioId: g.socio.id });
  });
});

describe('revisión final: plazo y bloqueos', () => {
  it('la papelera vence antes de los 7 días, para que la purga horaria no los pase', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await eliminar(g, g.socio.id);

    const filas = await migrador.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT (purgar_en <= eliminado_en + interval '7 days' - interval '1 hour') AS ok
      FROM socios_papelera WHERE socio_id = ${g.socio.id}::uuid`;

    expect(filas[0]?.ok).toBe(true);
  });

  /** Mantiene tomado un bloqueo en otra conexión y mide si eliminar espera a que se suelte. */
  async function eliminarConBloqueoAjeno(
    g: GimnasioCompleto,
    tomar: (
      tx: Parameters<Parameters<typeof migrador.prisma.$transaction>[0]>[0],
    ) => Promise<unknown>,
  ): Promise<boolean> {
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
        await tomar(tx);
        tomado();
        await suelto;
      },
      { timeout: 20_000 },
    );
    await listo;
    let termino = false;
    const eliminando = eliminar(g, g.socio.id).then(() => {
      termino = true;
    });
    await new Promise((r) => setTimeout(r, 700));
    const esperaba = !termino;
    soltar();
    await ajena;
    await eliminando;
    return esperaba;
  }

  it('espera a un pago que se está registrando (bloqueo de membresías)', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const esperaba = await eliminarConBloqueoAjeno(
      g,
      (tx) =>
        tx.$queryRaw`SELECT id FROM membresias WHERE socio_id = ${g.socio.id}::uuid FOR UPDATE`,
    );
    expect(esperaba).toBe(true);
  });

  it('espera a un ingreso que se está registrando (mismo bloqueo del ingreso)', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const esperaba = await eliminarConBloqueoAjeno(
      g,
      (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${g.socio.id}, 0))`,
    );
    expect(esperaba).toBe(true);
  });
});

describe('restaurar_socio', () => {
  const restaurar = (id: string) =>
    migrador.prisma.$queryRaw<{ r: string }[]>`SELECT restaurar_socio(${id}::uuid) AS r`;

  it('devuelve los datos de un socio anonimizado, también los textos y la auditoría', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    const pago = await conPago(g, 'Transferencia 123');
    await migrador.prisma.auditoria.create({
      data: {
        gimnasioId: g.gimnasio.id,
        usuarioId: g.admin.id,
        accion: ACCIONES_AUDITORIA.SOCIO_CREAR,
        entidad: 'socio',
        entidadId: g.socio.id,
        datos: { rut: g.socio.rut },
      },
    });
    await eliminar(g, g.socio.id);
    const [fila] = await papelera(g.socio.id);

    expect((await restaurar(fila?.id ?? ''))[0]?.r).toBe('restaurado');

    const socio = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: g.socio.id } });
    expect(socio).toMatchObject({
      rut: g.socio.rut,
      nombre: g.socio.nombre,
      apellido: g.socio.apellido,
      telefono: g.socio.telefono,
      eliminadoEn: null,
      activo: false,
    });
    expect(
      (await migrador.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } })).referencia,
    ).toBe('Transferencia 123');
    const auditoria = await migrador.prisma.auditoria.findFirst({
      where: { entidad: 'socio', entidadId: g.socio.id, accion: ACCIONES_AUDITORIA.SOCIO_CREAR },
    });
    expect(auditoria?.datos).toEqual({ rut: g.socio.rut });
    expect(
      (await migrador.prisma.membresia.findUniqueOrThrow({ where: { id: g.membresia.id } })).estado,
    ).toBe('activa');
    expect(await papelera(g.socio.id)).toHaveLength(0);
    const huella = await migrador.prisma.auditoria.findFirst({
      where: { entidadId: g.socio.id, accion: ACCIONES_AUDITORIA.SOCIO_RESTAURAR },
    });
    expect(huella?.datos).toEqual({ socioId: g.socio.id });
  });

  it('al restaurar el QR es uno nuevo, no el que pudo quedar impreso o filtrado', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await eliminar(g, g.socio.id);
    const [fila] = await papelera(g.socio.id);
    await restaurar(fila?.id ?? '');
    const anonimizado = await migrador.prisma.socio.findUniqueOrThrow({
      where: { id: g.socio.id },
    });

    const h = await crearGimnasioCompleto(migrador.prisma);
    await eliminar(h, h.socio.id);
    const [fila2] = await papelera(h.socio.id);
    await restaurar(fila2?.id ?? '');
    const borrado = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: h.socio.id } });

    expect(anonimizado.codigoAcceso).not.toBe(g.socio.codigoAcceso);
    expect(borrado.codigoAcceso).not.toBe(h.socio.codigoAcceso);
  });

  it('reinserta al socio, sus membresías y sus avisos cuando fue borrado del todo', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        membresiaId: g.membresia.id,
        tipo: 'preventivo',
        fechaObjetivo: g.membresia.vencimiento,
        cicloVencimiento: g.membresia.vencimiento,
        numero: 1,
        claveIdempotencia: `restaurar-${randomUUID()}`,
      },
    });
    await eliminar(g, g.socio.id);
    const [fila] = await papelera(g.socio.id);

    expect((await restaurar(fila?.id ?? ''))[0]?.r).toBe('restaurado');

    expect((await migrador.prisma.socio.findUniqueOrThrow({ where: { id: g.socio.id } })).rut).toBe(
      g.socio.rut,
    );
    expect(await migrador.prisma.membresia.count({ where: { socioId: g.socio.id } })).toBe(1);
    expect(await migrador.prisma.recordatorio.count({ where: { gimnasioId: g.gimnasio.id } })).toBe(
      1,
    );
  });

  it('no restaura si el RUT ya lo usa otro socio, y no pierde la papelera', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    await conPago(g);
    await eliminar(g, g.socio.id);
    await migrador.prisma.socio.create({
      data: {
        gimnasioId: g.gimnasio.id,
        rut: g.socio.rut,
        nombre: 'Otra',
        apellido: 'Persona',
        telefono: '+56912345678',
      },
    });
    const [fila] = await papelera(g.socio.id);

    expect((await restaurar(fila?.id ?? ''))[0]?.r).toBe('rut_ocupado');
    expect(await papelera(g.socio.id)).toHaveLength(1);
  });

  it('responde no_existe con una papelera inexistente', async () => {
    expect((await restaurar(randomUUID()))[0]?.r).toBe('no_existe');
  });
});
