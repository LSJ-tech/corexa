import {
  ACCIONES_AUDITORIA,
  CODIGOS_ERROR,
  dateAFecha,
  type ImportacionRealizada,
  type VistaPreviaImportacion,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { leerExcel } from '../../../src/modules/importaciones/excel.js';
import { hashearPassword } from '../../../src/lib/password.js';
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
import { armarExcel, ENCABEZADOS, type Celda } from '../../apoyo/excel.js';
import { crearPlan, crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

/** Gimnasio nuevo con un plan de 30 días y sesiones de admin y staff. */
async function nuevoGimnasio() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'staff' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    id: gimnasio.id,
    admin,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

/** Fila válida con un RUT nuevo, en el orden de la plantilla. */
function fila(plan: string, cambios: Record<string, Celda> = {}): Celda[] {
  const base: Record<string, Celda> = {
    RUT: rutFicticio(),
    Nombre: 'Socia',
    Apellido: 'Importada',
    Teléfono: '9 1234 5678',
    Correo: null,
    Plan: plan,
    'Fecha de vencimiento': new Date(Date.UTC(2027, 0, 31)),
    'Acepta WhatsApp': 'No',
    'Acepta correo': null,
    ...cambios,
  };
  return ENCABEZADOS.map((columna) => base[columna] ?? null);
}

const excel = (...filas: Celda[][]) => armarExcel([ENCABEZADOS, ...filas]);

interface Envio {
  archivo: Buffer;
  nombre?: string;
  campo?: string;
}

async function subir(
  url: string,
  token: string,
  { archivo, nombre = 'socios.xlsx', campo = 'archivo' }: Envio,
) {
  const formulario = new FormData();
  formulario.set(campo, new Blob([new Uint8Array(archivo)]), nombre);
  const peticion = new Response(formulario);
  return prueba.app.inject({
    method: 'POST',
    url,
    headers: {
      ...conToken(token),
      'content-type': peticion.headers.get('content-type') ?? '',
    },
    payload: Buffer.from(await peticion.arrayBuffer()),
  });
}

const vistaPrevia = (token: string, envio: Envio) =>
  subir('/v1/importaciones/vista-previa', token, envio);
const importar = (token: string, envio: Envio) => subir('/v1/importaciones', token, envio);

type Respuesta = Awaited<ReturnType<typeof subir>>;
const errorDe = (respuesta: Respuesta) =>
  respuesta.json<{ error: { codigo: string; mensaje: string } }>().error;

const sociosDe = (gimnasioId: string) =>
  migrador.prisma.socio.findMany({
    where: { gimnasioId },
    include: { membresias: true },
    orderBy: { rut: 'asc' },
  });

const importacionesDe = (gimnasioId: string) =>
  migrador.prisma.importacion.findMany({ where: { gimnasioId } });

describe('plantilla', () => {
  it('se descarga como .xlsx con los 9 encabezados', async () => {
    const g = await nuevoGimnasio();
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: '/v1/importaciones/plantilla',
      headers: conToken(g.tokenAdmin),
    });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(respuesta.headers['content-disposition']).toContain('.xlsx');
    expect(await leerExcel(respuesta.rawPayload)).toEqual([ENCABEZADOS]);
  });
});

describe('vista previa', () => {
  it('separa válidas, con error y existentes, sin guardar nada', async () => {
    const g = await nuevoGimnasio();
    const existente = await crearSocio(migrador.prisma, g.id);
    const archivo = await excel(
      fila(g.plan.nombre),
      fila('Plan que no existe'),
      fila(g.plan.nombre, { RUT: existente.rut }),
    );

    const respuesta = await vistaPrevia(g.tokenAdmin, { archivo, nombre: 'socios año.xlsx' });

    expect(respuesta.statusCode).toBe(200);
    const vista = respuesta.json<VistaPreviaImportacion>();
    expect(vista.archivo).toBe('socios año.xlsx');
    expect(vista.errorArchivo).toBeNull();
    expect(vista.resumen).toEqual({ validas: 1, errores: 1, existentes: 1 });
    expect(vista.filas.map((f) => [f.fila, f.estado])).toEqual([
      [2, 'valida'],
      [3, 'error'],
      [4, 'existente'],
    ]);
    expect(vista.filas[0]?.datos).toMatchObject({ plan: g.plan.nombre, vencimiento: '2027-01-31' });
    expect(vista.filas[1]?.errores[0]?.columna).toBe('Plan');
    expect(await sociosDe(g.id)).toHaveLength(1);
    expect(await importacionesDe(g.id)).toHaveLength(0);
  });

  it('un plan inactivo no sirve', async () => {
    const g = await nuevoGimnasio();
    await migrador.prisma.plan.update({ where: { id: g.plan.id }, data: { activo: false } });
    const respuesta = await vistaPrevia(g.tokenAdmin, {
      archivo: await excel(fila(g.plan.nombre)),
    });
    expect(respuesta.json<VistaPreviaImportacion>().filas[0]?.estado).toBe('error');
  });

  it('un archivo sin una columna se informa en errorArchivo y no se puede confirmar', async () => {
    const g = await nuevoGimnasio();
    const archivo = await armarExcel([ENCABEZADOS.slice(1), fila(g.plan.nombre).slice(1)]);

    const vista = await vistaPrevia(g.tokenAdmin, { archivo });
    expect(vista.statusCode).toBe(200);
    expect(vista.json()).toMatchObject({
      errorArchivo: 'Falta la columna "RUT".',
      resumen: { validas: 0, errores: 0, existentes: 0 },
      filas: [],
    });

    const confirmacion = await importar(g.tokenAdmin, { archivo });
    expect(confirmacion.statusCode).toBe(400);
    expect(errorDe(confirmacion).mensaje).toBe('Falta la columna "RUT".');
  });
});

describe('confirmar la importación', () => {
  it('importa solo las válidas, con sus membresías, el registro y la auditoría', async () => {
    const g = await nuevoGimnasio();
    const existente = await crearSocio(migrador.prisma, g.id);
    const rut = rutFicticio();
    const nombreLargo = `${'a'.repeat(300)}.xlsx`;
    const archivo = await excel(
      fila(g.plan.nombre, {
        RUT: rut,
        Correo: 'Socia@Example.com',
        'Acepta WhatsApp': 'Sí',
        'Acepta correo': 'si',
      }),
      fila(g.plan.nombre, { Teléfono: '123' }),
      fila(g.plan.nombre, { RUT: existente.rut, Nombre: 'Otro nombre' }),
      fila(g.plan.nombre, { 'Fecha de vencimiento': '15-03-2020' }),
    );

    const respuesta = await importar(g.tokenAdmin, { archivo, nombre: nombreLargo });

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json<ImportacionRealizada>()).toEqual({
      importados: 2,
      conError: 1,
      omitidos: 1,
    });

    const socios = await sociosDe(g.id);
    expect(socios).toHaveLength(3);
    // El socio que ya existía no se modifica ni recibe una membresía.
    const intacto = socios.find((s) => s.id === existente.id);
    expect(intacto).toMatchObject({ nombre: existente.nombre, membresias: [] });

    const nueva = socios.find((s) => s.rut === rut);
    expect(nueva).toMatchObject({
      telefono: '+56912345678',
      email: 'socia@example.com',
      aceptaWhatsapp: true,
      aceptaCorreo: true,
      activo: true,
    });
    expect(nueva?.aceptaWhatsappEn).toBeInstanceOf(Date);
    expect(nueva?.aceptaCorreoEn).toBeInstanceOf(Date);

    const membresias = socios
      .flatMap((s) => s.membresias)
      .map((m) => ({
        inicio: dateAFecha(m.inicio),
        vencimiento: dateAFecha(m.vencimiento),
        planId: m.planId,
        estado: m.estado,
        creadoPorId: m.creadoPorId,
      }))
      .sort((a, b) => a.vencimiento.localeCompare(b.vencimiento));
    const comun = { planId: g.plan.id, estado: 'activa', creadoPorId: g.admin.id };
    expect(membresias).toEqual([
      { ...comun, inicio: '2020-02-14', vencimiento: '2020-03-15' },
      { ...comun, inicio: '2027-01-01', vencimiento: '2027-01-31' },
    ]);
    expect(socios.find((s) => s.rut !== rut && s.id !== existente.id)).toMatchObject({
      aceptaWhatsapp: false,
      aceptaWhatsappEn: null,
      aceptaCorreo: false,
      aceptaCorreoEn: null,
    });

    // No se crean pagos: el historial parte desde la plataforma.
    expect(await migrador.prisma.pago.count({ where: { gimnasioId: g.id } })).toBe(0);

    const [registro, otro] = await importacionesDe(g.id);
    expect(otro).toBeUndefined();
    expect(registro).toMatchObject({
      archivo: 'a'.repeat(255),
      filasOk: 2,
      filasError: 1,
      filasOmitidas: 1,
      creadoPorId: g.admin.id,
      detalleErrores: [{ fila: 3, errores: [{ columna: 'Teléfono' }] }],
    });

    const auditoria = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.IMPORTACION_EJECUTAR },
    });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({
      usuarioId: g.admin.id,
      entidad: 'importacion',
      entidadId: registro?.id,
      datos: { importados: 2, conError: 1, omitidos: 1 },
    });
  });

  it('sin ninguna fila válida responde 400 y no registra nada', async () => {
    const g = await nuevoGimnasio();
    const respuesta = await importar(g.tokenAdmin, { archivo: await excel(fila('Otro plan')) });
    expect(respuesta.statusCode).toBe(400);
    expect(errorDe(respuesta).mensaje).toContain('No hay socios para importar');
    expect(await importacionesDe(g.id)).toHaveLength(0);
  });

  it('importa 2.000 socios en una sola operación', async () => {
    const g = await nuevoGimnasio();
    const ruts = new Set<string>();
    while (ruts.size < 2000) ruts.add(rutFicticio());
    const archivo = await excel(...[...ruts].map((rut) => fila(g.plan.nombre, { RUT: rut })));

    const respuesta = await importar(g.tokenAdmin, { archivo });

    expect(respuesta.statusCode).toBe(201);
    expect(respuesta.json()).toEqual({ importados: 2000, conError: 0, omitidos: 0 });
    expect(await migrador.prisma.membresia.count({ where: { gimnasioId: g.id } })).toBe(2000);
  });

  it('si alguien registra uno de esos RUT mientras tanto, responde 409 y no guarda nada', async () => {
    const g = await nuevoGimnasio();
    const disputado = rutFicticio();
    const archivo = await excel(fila(g.plan.nombre), fila(g.plan.nombre, { RUT: disputado }));

    const avisos = { insertado: () => {}, soltar: () => {} };
    const insertado = new Promise<void>((resolver) => (avisos.insertado = resolver));
    const retenido = new Promise<void>((resolver) => (avisos.soltar = resolver));
    // Otra transacción inserta el mismo RUT y aún no confirma: la importación no lo ve
    // al validar y queda esperando al guardar.
    const otra = migrador.prisma.$transaction(
      async (tx) => {
        await tx.socio.create({
          data: {
            gimnasioId: g.id,
            rut: disputado,
            nombre: 'Otra',
            apellido: 'Persona',
            telefono: '+56912345678',
          },
        });
        avisos.insertado();
        await retenido;
      },
      { timeout: 20_000 },
    );
    await insertado;
    const pedido = importar(g.tokenAdmin, { archivo });
    try {
      await esperarBloqueo();
    } finally {
      avisos.soltar();
    }
    await otra;
    const respuesta = await pedido;

    expect(respuesta.statusCode).toBe(409);
    expect(errorDe(respuesta)).toEqual({
      codigo: CODIGOS_ERROR.CONFLICTO,
      mensaje:
        'Mientras revisabas, alguien registró uno de estos socios. Vuelve a cargar el archivo',
    });
    expect((await sociosDe(g.id)).map((s) => s.rut)).toEqual([disputado]);
    expect(await migrador.prisma.membresia.count({ where: { gimnasioId: g.id } })).toBe(0);
    expect(await importacionesDe(g.id)).toHaveLength(0);
  });
});

async function esperarBloqueo(): Promise<void> {
  for (let intento = 0; intento < 200; intento += 1) {
    const [fila] = await migrador.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM pg_locks WHERE NOT granted`;
    if ((fila?.total ?? 0) > 0) return;
    await new Promise((resolver) => setTimeout(resolver, 25));
  }
  throw new Error('La importación no llegó a esperar el bloqueo.');
}

describe('archivos que se rechazan', () => {
  let token: string;
  let plan: string;

  beforeAll(async () => {
    const g = await nuevoGimnasio();
    token = g.tokenAdmin;
    plan = g.plan.nombre;
  });

  it.each(['/v1/importaciones/vista-previa', '/v1/importaciones'])(
    '%s responde 413 en español a un archivo de 2,1 MB',
    async (url) => {
      const archivo = Buffer.alloc(Math.ceil(2.1 * 1024 * 1024), 'a');
      const respuesta = await subir(url, token, { archivo });
      expect(respuesta.statusCode).toBe(413);
      expect(errorDe(respuesta)).toEqual({
        codigo: CODIGOS_ERROR.SOLICITUD_INVALIDA,
        mensaje: 'El archivo es demasiado grande. El máximo es 2 MB.',
      });
    },
  );

  it.each<[string, () => Promise<Envio>, RegExp]>([
    [
      'un .csv',
      () => Promise.resolve({ archivo: Buffer.from('RUT,Nombre'), nombre: 'socios.csv' }),
      /\.xlsx/,
    ],
    [
      'un .xlsx con otra extensión',
      async () => ({ archivo: await excel(fila(plan)), nombre: 'socios.zip' }),
      /\.xlsx/,
    ],
    [
      'un texto renombrado a .xlsx',
      () => Promise.resolve({ archivo: Buffer.from('RUT,Nombre\n'.repeat(10)) }),
      /No pudimos leer/,
    ],
    [
      'un archivo de más de 100 KB que no es Excel',
      () => Promise.resolve({ archivo: Buffer.alloc(1_500_000, 'a') }),
      /No pudimos leer/,
    ],
    [
      'un archivo de 0 bytes',
      () => Promise.resolve({ archivo: Buffer.alloc(0) }),
      /No pudimos leer/,
    ],
    ['una planilla solo con encabezados', async () => ({ archivo: await excel() }), /vacío/],
    [
      'más de 2.000 filas',
      async () => ({ archivo: await excel(...Array.from({ length: 2001 }, () => fila(plan))) }),
      /2\.000/,
    ],
    [
      'un archivo en otro campo',
      async () => ({ archivo: await excel(fila(plan)), campo: 'otro' }),
      /Adjunta/,
    ],
  ])('responde 400 a %s', async (_caso, envio, mensaje) => {
    for (const enviar of [vistaPrevia, importar]) {
      const respuesta = await enviar(token, await envio());
      expect(respuesta.statusCode).toBe(400);
      expect(errorDe(respuesta).mensaje).toMatch(mensaje);
    }
  });

  it.each([
    ['sin multipart', 'application/json', '{}'],
    ['sin archivo', 'multipart/form-data; boundary=x', '--x--\r\n'],
    ['con el cuerpo cortado', 'multipart/form-data; boundary=x', '--x\r\nContent-Disp'],
    [
      'con un campo de texto',
      'multipart/form-data; boundary=x',
      '--x\r\nContent-Disposition: form-data; name="gimnasioId"\r\n\r\n1\r\n--x--\r\n',
    ],
  ])('responde 400 a una solicitud %s', async (_caso, tipo, cuerpo) => {
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/importaciones',
      headers: { ...conToken(token), 'content-type': tipo },
      payload: cuerpo,
    });
    expect(respuesta.statusCode).toBe(400);
    expect(errorDe(respuesta).mensaje).toMatch(/Adjunta/);
  });
});

describe('lecturas simultáneas', () => {
  it('atiende una y responde 429 en español a la otra', async () => {
    const g = await nuevoGimnasio();
    const archivo = await excel(...Array.from({ length: 2000 }, () => fila(g.plan.nombre)));

    const respuestas = await Promise.all([
      vistaPrevia(g.tokenAdmin, { archivo }),
      vistaPrevia(g.tokenAdmin, { archivo }),
    ]);

    expect(respuestas.map((r) => r.statusCode).sort((a, b) => a - b)).toEqual([200, 429]);
    const ocupada = respuestas.find((r) => r.statusCode === 429);
    expect(ocupada && errorDe(ocupada)).toEqual({
      codigo: CODIGOS_ERROR.DEMASIADAS_SOLICITUDES,
      mensaje: 'Hay otra importación en curso, intenta en un momento.',
    });
  });
});

describe('permisos y aislamiento', () => {
  it('staff no puede ver la plantilla, revisar ni importar', async () => {
    const g = await nuevoGimnasio();
    const archivo = await excel(fila(g.plan.nombre));
    const plantilla = await prueba.app.inject({
      method: 'GET',
      url: '/v1/importaciones/plantilla',
      headers: conToken(g.tokenStaff),
    });
    expect(plantilla.statusCode).toBe(403);
    expect((await vistaPrevia(g.tokenStaff, { archivo })).statusCode).toBe(403);
    expect((await importar(g.tokenStaff, { archivo })).statusCode).toBe(403);
    expect(await sociosDe(g.id)).toHaveLength(0);
  });

  it('sin sesión responde 401', async () => {
    const respuesta = await importar('token-falso', { archivo: Buffer.from('x') });
    expect(respuesta.statusCode).toBe(401);
  });

  it('cada gimnasio importa en lo suyo: el A no ve los socios ni los planes del B', async () => {
    const a = await nuevoGimnasio();
    const b = await nuevoGimnasio();
    const rut = rutFicticio();
    const delB = await excel(fila(b.plan.nombre, { RUT: rut }));
    expect((await importar(b.tokenAdmin, { archivo: delB })).statusCode).toBe(201);

    const lista = await prueba.app.inject({
      method: 'GET',
      url: '/v1/socios?activo=todos',
      headers: conToken(a.tokenAdmin),
    });
    expect(lista.json()).toMatchObject({ total: 0 });
    expect(await sociosDe(a.id)).toHaveLength(0);

    // El plan del B no existe para el A.
    const conPlanAjeno = await vistaPrevia(a.tokenAdmin, { archivo: delB });
    expect(conPlanAjeno.json<VistaPreviaImportacion>().filas[0]?.estado).toBe('error');

    // El mismo RUT en el B no cuenta como existente en el A.
    const delA = await excel(fila(a.plan.nombre, { RUT: rut }));
    const respuesta = await importar(a.tokenAdmin, { archivo: delA });
    expect(respuesta.json()).toEqual({ importados: 1, conError: 0, omitidos: 0 });
    expect((await sociosDe(a.id)).map((s) => s.rut)).toEqual([rut]);
  });
});
