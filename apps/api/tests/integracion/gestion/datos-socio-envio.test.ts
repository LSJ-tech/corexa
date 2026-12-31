import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  MENSAJE_DATOS_ENVIADOS,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { crearSocio, crearUsuario, rutFicticio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let origen: string;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  [origen = ''] = prueba.config.CORS_ORIGINS;
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const INACTIVO = 'Este código ya no está activo. Acércate a recepción.';
const DEMASIADOS = 'Demasiados intentos. Espera un momento y vuelve a intentarlo.';
const LLENO = 'El gimnasio tiene muchos datos por revisar. Avisa en recepción.';
const APAGADA = 'La actualización de datos no está activada en tu gimnasio.';

let direccion = 0;
/** Cada escenario usa su propia IP: así no comparten los límites. */
const otraIp = () => {
  direccion += 1;
  return `10.30.${String(Math.floor(direccion / 250))}.${String((direccion % 250) + 1)}`;
};

async function gimnasio(encendida = true) {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  await migrador.prisma.gimnasio.update({
    where: { id: gimnasio.id },
    data: { actualizarDatos: encendida },
  });
  return {
    id: gimnasio.id,
    nombre: gimnasio.nombre,
    admin,
    ip: otraIp(),
    token: accessTokenDe(await login(prueba.app, admin.email)),
  };
}
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;

async function tokenDe(g: Gimnasio, rol: 'staff' | 'entrenador') {
  const usuario = await crearUsuario(migrador.prisma, { gimnasioId: g.id, rol });
  await migrador.prisma.usuario.update({
    where: { id: usuario.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return accessTokenDe(await login(prueba.app, usuario.email));
}

function panel(g: Gimnasio, method: 'GET' | 'POST', ruta = '', token = g.token) {
  return prueba.app.inject({
    method,
    url: `/v1/datos-socio/codigo${ruta}`,
    headers: conToken(token),
  });
}

async function crearCodigo(g: Gimnasio): Promise<string> {
  const respuesta = await panel(g, 'POST');
  expect(respuesta.statusCode).toBe(201);
  return respuesta.json<{ codigo: { codigo: string } }>().codigo.codigo;
}

function datos(cambios: Record<string, unknown> = {}) {
  return {
    rut: rutFicticio(),
    nombre: 'ana',
    apellido: 'ejemplo',
    fechaNacimiento: '2011-05-14',
    telefono: '+56 9 1111 2222',
    email: 'ana@ejemplo.cl',
    aceptaWhatsapp: true,
    aceptaCorreo: true,
    confirmaEdad: true,
    ...cambios,
  };
}

function enviar(
  codigo: string,
  cuerpo: Record<string, unknown>,
  ip: string,
  desde: string | undefined = origen,
) {
  return prueba.app.inject({
    method: 'POST',
    url: `/v1/mis-datos/${codigo}`,
    remoteAddress: ip,
    headers: { origin: desde },
    payload: cuerpo,
  });
}

function ver(codigo: string, ip: string, desde: string = origen) {
  return prueba.app.inject({
    method: 'GET',
    url: `/v1/mis-datos/${codigo}`,
    remoteAddress: ip,
    headers: { origin: desde },
  });
}

const mensajeDe = (respuesta: { body: string }) =>
  (JSON.parse(respuesta.body) as { error: { mensaje: string } }).error.mensaje;

const enviosDe = (gimnasioId: string) =>
  migrador.prisma.envioDatos.findMany({ where: { gimnasioId }, orderBy: { id: 'asc' } });

/** Envíos pendientes puestos directo en la base, con RUT que las pruebas no repiten. */
const llenar = (gimnasioId: string, cantidad: number) =>
  migrador.prisma.envioDatos.createMany({
    data: Array.from({ length: cantidad }, (_, i) => ({
      gimnasioId,
      rut: `${String(1_000_000 + i)}-0`,
      nombre: 'Pendiente',
      apellido: 'De Prueba',
      telefono: '+56911112222',
      aceptaWhatsapp: false,
      aceptaCorreo: false,
    })),
  });

const rutsDistintos = (cantidad: number) =>
  Array.from(new Set(Array.from({ length: cantidad * 2 }, rutFicticio))).slice(0, cantidad);

describe('enviar los datos', () => {
  it('muestra el gimnasio y guarda con mayúscula inicial y RUT normalizado', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);

    expect((await ver(codigo, g.ip)).json()).toEqual({ gimnasio: g.nombre });
    const respuesta = await enviar(
      codigo,
      datos({ rut: ' 12.345.678-5 ', nombre: 'ana maría', apellido: 'DE PRUEBA' }),
      g.ip,
    );

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ mensaje: MENSAJE_DATOS_ENVIADOS });
    const envios = await enviosDe(g.id);
    expect(envios).toHaveLength(1);
    expect(envios[0]).toMatchObject({
      rut: '12345678-5',
      nombre: 'Ana María',
      apellido: 'De Prueba',
      fechaNacimiento: fechaADate('2011-05-14' as FechaISO),
      telefono: '+56911112222',
      email: 'ana@ejemplo.cl',
      aceptaWhatsapp: true,
      aceptaCorreo: true,
      veces: 1,
    });
  });

  it('responde igual a un socio, a quien no lo es y al reenviar, sin tocar la ficha', async () => {
    const g = await gimnasio();
    const socio = await crearSocio(migrador.prisma, g.id);
    const antes = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } });
    const codigo = await crearCodigo(g);

    const respuestas = [
      await enviar(codigo, datos({ rut: socio.rut }), g.ip),
      await enviar(codigo, datos({ rut: '11111111-1' }), g.ip),
      await enviar(codigo, datos({ rut: socio.rut }), g.ip),
    ];

    for (const respuesta of respuestas) {
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.body).toBe(respuestas[0]?.body);
    }
    await expect(
      migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } }),
    ).resolves.toEqual(antes);
  });

  it('reenviar reemplaza datos y permisos, suma veces y conserva el primer envío', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const rut = rutFicticio();
    await enviar(codigo, datos({ rut }), g.ip);
    const haceDias = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    await migrador.prisma.envioDatos.updateMany({
      where: { gimnasioId: g.id },
      data: { creadoEn: haceDias, enviadoEn: haceDias },
    });

    await enviar(
      codigo,
      {
        rut,
        nombre: 'berta',
        apellido: 'prueba',
        fechaNacimiento: '1987-03-21',
        telefono: '+56933334444',
        email: 'berta@ejemplo.cl',
        aceptaWhatsapp: false,
        aceptaCorreo: true,
        confirmaEdad: true,
      },
      g.ip,
    );

    const envios = await enviosDe(g.id);
    expect(envios).toHaveLength(1);
    expect(envios[0]).toMatchObject({
      nombre: 'Berta',
      apellido: 'Prueba',
      fechaNacimiento: fechaADate('1987-03-21' as FechaISO),
      telefono: '+56933334444',
      email: 'berta@ejemplo.cl',
      aceptaWhatsapp: false,
      aceptaCorreo: true,
      veces: 2,
      creadoEn: haceDias,
    });
    expect(envios[0]?.enviadoEn.getTime()).toBeGreaterThan(haceDias.getTime());
  });

  it('dos envíos a la vez del mismo RUT dejan uno', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const cuerpo = datos();

    const respuestas = await Promise.all([
      enviar(codigo, cuerpo, g.ip),
      enviar(codigo, cuerpo, g.ip),
    ]);

    expect(respuestas.map((r) => r.statusCode)).toEqual([200, 200]);
    const envios = await enviosDe(g.id);
    expect(envios).toHaveLength(1);
    expect(envios[0]?.veces).toBe(2);
  });

  it('el gimnasio sale del código: lo que mande el celular se ignora', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const codigo = await crearCodigo(g);

    const respuesta = await enviar(
      codigo,
      datos({ gimnasioId: otro.id, socioId: otro.admin.id, veces: 9 }),
      g.ip,
    );

    expect(respuesta.statusCode).toBe(200);
    expect(await enviosDe(g.id)).toHaveLength(1);
    expect((await enviosDe(g.id))[0]?.veces).toBe(1);
    expect(await enviosDe(otro.id)).toHaveLength(0);
  });

  it.each([
    ['un teléfono fijo', { telefono: '+56221234567' }, 'telefono'],
    ['sin fecha de nacimiento', { fechaNacimiento: undefined }, 'fechaNacimiento'],
    ['una fecha de nacimiento nula', { fechaNacimiento: null }, 'fechaNacimiento'],
    ['una fecha de nacimiento en blanco', { fechaNacimiento: '  ' }, 'fechaNacimiento'],
    ['una fecha de nacimiento que no existe', { fechaNacimiento: '2011-02-30' }, 'fechaNacimiento'],
    [
      'una fecha de nacimiento futura',
      { fechaNacimiento: sumarDias(hoyEnChile(), 1) },
      'fechaNacimiento',
    ],
    ['un RUT inválido', { rut: '12.345.678-9' }, 'rut'],
    ['sin correo', { email: null }, 'email'],
    ['un correo vacío', { email: '' }, 'email'],
    ['sin aceptar los avisos por correo', { aceptaCorreo: false }, 'aceptaCorreo'],
    ['a un menor sin la autorización de un adulto', { confirmaEdad: false }, 'confirmaEdad'],
    ['a un menor sin esa declaración', { confirmaEdad: undefined }, 'confirmaEdad'],
    ['un carácter nulo en el nombre', { nombre: 'Ana\u0000' }, 'nombre'],
    ['un apellido que al guardarse crece sobre 80', { apellido: `ß${'a'.repeat(79)}` }, 'apellido'],
  ])('rechaza %s', async (_caso, cambios, campo) => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);

    const respuesta = await enviar(codigo, datos(cambios), g.ip);

    expect(respuesta.statusCode).toBe(400);
    const { error } = respuesta.json<{ error: { detalles: { campo: string }[] } }>();
    expect(error.detalles.map((d) => d.campo)).toContain(campo);
    expect(await enviosDe(g.id)).toHaveLength(0);
  });

  it('a un mayor de edad no le pide declararla', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);

    const respuesta = await enviar(
      codigo,
      datos({ fechaNacimiento: '1987-03-21', confirmaEdad: undefined }),
      g.ip,
    );

    expect(respuesta.statusCode).toBe(200);
    expect(await enviosDe(g.id)).toHaveLength(1);
  });

  it('un código reemplazado, desactivado, apagado o de un gimnasio inactivo no guarda', async () => {
    const g = await gimnasio();
    const antiguo = await crearCodigo(g);
    const vigente = await crearCodigo(g);
    const noSirve = async (codigo: string) => {
      for (const respuesta of [await ver(codigo, g.ip), await enviar(codigo, datos(), g.ip)]) {
        expect(respuesta.statusCode).toBe(404);
        expect(mensajeDe(respuesta)).toBe(INACTIVO);
      }
    };
    const cambiar = (data: { actualizarDatos?: boolean; activo?: boolean }) =>
      migrador.prisma.gimnasio.update({ where: { id: g.id }, data });

    for (const codigo of [antiguo, 'noesuncodigo', 'A'.repeat(22)]) await noSirve(codigo);
    await cambiar({ actualizarDatos: false });
    await noSirve(vigente);
    await cambiar({ actualizarDatos: true, activo: false });
    await noSirve(vigente);
    await cambiar({ activo: true });
    expect((await panel(g, 'POST', '/desactivar')).json()).toEqual({ codigo: null });
    await noSirve(vigente);
    expect(await enviosDe(g.id)).toHaveLength(0);
  });

  it('exige un origen permitido', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const ajeno = 'https://otro-sitio.example';

    expect((await enviar(codigo, datos(), g.ip, ajeno)).statusCode).toBe(403);
    expect((await ver(codigo, g.ip, ajeno)).statusCode).toBe(403);
    expect(await enviosDe(g.id)).toHaveLength(0);
  });

  it('tarda al menos 400 ms al guardar y también al responder 404 o 429', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const cuerpo = datos();
    const medir = async (destino: string, estado: number) => {
      const inicio = performance.now();
      const respuesta = await enviar(destino, cuerpo, g.ip);
      expect(respuesta.statusCode).toBe(estado);
      expect(performance.now() - inicio).toBeGreaterThanOrEqual(390);
    };

    await medir(codigo, 200);
    await medir('A'.repeat(22), 404);
    await Promise.all(Array.from({ length: 4 }, () => enviar(codigo, cuerpo, g.ip)));
    await medir(codigo, 429);
  });
});

describe('límites del envío', () => {
  it('admite 5 envíos por hora por código y RUT; los inválidos no cuentan', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const rut = rutFicticio();
    expect((await enviar(codigo, datos({ rut, nombre: '' }), g.ip)).statusCode).toBe(400);

    for (let i = 0; i < 5; i += 1) {
      expect((await enviar(codigo, datos({ rut }), g.ip)).statusCode).toBe(200);
    }
    // Cuenta por código y RUT, no por IP.
    const sexto = await enviar(codigo, datos({ rut }), otraIp());

    expect(sexto.statusCode).toBe(429);
    expect(mensajeDe(sexto)).toBe(DEMASIADOS);
    expect((await enviosDe(g.id))[0]?.veces).toBe(5);
    expect((await enviar(codigo, datos(), g.ip)).statusCode).toBe(200);
    const nuevo = await crearCodigo(g);
    expect((await enviar(nuevo, datos({ rut }), g.ip)).statusCode).toBe(200);
  });

  it('limita a 40 RUT distintos cada 15 minutos por IP', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const ruts = rutsDistintos(41);
    const [primero = ''] = ruts;
    const ultimo = ruts[40] ?? '';

    for (const rut of ruts.slice(0, 40)) {
      expect((await enviar(codigo, datos({ rut }), g.ip)).statusCode).toBe(200);
    }
    expect((await enviar(codigo, datos({ rut: ultimo }), g.ip)).statusCode).toBe(429);
    expect((await enviar(codigo, datos({ rut: primero }), g.ip)).statusCode).toBe(200);
    expect((await enviar(codigo, datos({ rut: ultimo }), otraIp())).statusCode).toBe(200);
  });

  it('limita a 200 solicitudes cada 15 minutos por IP', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);

    const permitidas = await Promise.all(
      Array.from({ length: 200 }, () => enviar(codigo, {}, g.ip)),
    );

    expect(permitidas.every((r) => r.statusCode === 400)).toBe(true);
    expect((await enviar(codigo, datos(), g.ip)).statusCode).toBe(429);
    expect((await enviar(codigo, datos(), otraIp())).statusCode).toBe(200);
  });

  it('no pasa de 500 pendientes, ni con envíos a la vez; reemplazar el propio sí se puede', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    await llenar(g.id, 499);
    const ruts = rutsDistintos(5);

    const respuestas = await Promise.all(ruts.map((rut) => enviar(codigo, datos({ rut }), g.ip)));

    expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 429, 429, 429, 429]);
    const rechazada = respuestas.find((r) => r.statusCode === 429);
    expect(rechazada && mensajeDe(rechazada)).toBe(LLENO);
    expect(await enviosDe(g.id)).toHaveLength(500);

    const propio = ruts[respuestas.findIndex((r) => r.statusCode === 200)] ?? '';
    expect((await enviar(codigo, datos({ rut: propio }), g.ip)).statusCode).toBe(200);
    expect(await enviosDe(g.id)).toHaveLength(500);
  });
});

describe('registros', () => {
  it('ni el código ni los datos quedan en los registros ni en la auditoría', async () => {
    const g = await gimnasio();
    const codigo = await crearCodigo(g);
    const cuerpo = datos({
      rut: '12345678-5',
      nombre: 'Zacarias',
      apellido: 'Irrepetible',
      fechaNacimiento: '1973-08-19',
      telefono: '+56987654321',
      email: 'zacarias@ejemplo.cl',
    });
    prueba.lineasLog.length = 0;

    await ver(codigo, g.ip);
    await enviar(codigo, cuerpo, g.ip);
    await enviar(codigo, { ...cuerpo, rut: '12345678-9' }, g.ip);
    for (let i = 0; i < 5; i += 1) await enviar(codigo, cuerpo, g.ip);

    const registros = prueba.lineasLog.join('');
    expect(registros).toContain('/v1/mis-datos/:codigo');
    const auditoria = await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id } });
    for (const secreto of [
      codigo,
      '12345678',
      'Zacarias',
      'Irrepetible',
      '1973-08-19',
      '987654321',
      'zacarias@',
    ]) {
      expect(registros).not.toContain(secreto);
      expect(JSON.stringify(auditoria)).not.toContain(secreto);
    }
    // El envío no tiene usuario: no se audita.
    expect(auditoria.filter((a) => a.entidad === 'envio_datos')).toHaveLength(0);
  });
});

describe('administrar el código', () => {
  const RUTAS = [
    ['GET', ''],
    ['POST', ''],
    ['POST', '/desactivar'],
  ] as const;

  it('lo manejan el admin y el staff, no el entrenador, y queda auditado', async () => {
    const g = await gimnasio();
    const staff = await tokenDe(g, 'staff');
    const entrenador = await tokenDe(g, 'entrenador');
    for (const [method, ruta] of RUTAS) {
      expect((await panel(g, method, ruta, entrenador)).statusCode).toBe(403);
    }

    expect((await panel(g, 'GET', '', staff)).json()).toEqual({ codigo: null });
    const primero = await crearCodigo(g);
    const creado = await panel(g, 'POST', '', staff);
    expect(creado.statusCode).toBe(201);
    const { codigo } = creado.json<{ codigo: { id: string; codigo: string; creadoEn: string } }>();
    expect(codigo.codigo).not.toBe(primero);
    expect((await panel(g, 'GET')).json()).toEqual({ codigo });
    await panel(g, 'POST', '/desactivar');
    // Desactivar de nuevo no falla ni se audita otra vez.
    expect((await panel(g, 'POST', '/desactivar')).statusCode).toBe(200);

    const acciones = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.id, entidad: 'codigo_datos' },
      orderBy: { id: 'asc' },
    });
    expect(acciones.map((a) => a.accion)).toEqual([
      ACCIONES_AUDITORIA.DATOS_SOCIO_CREAR_CODIGO,
      ACCIONES_AUDITORIA.DATOS_SOCIO_CREAR_CODIGO,
      ACCIONES_AUDITORIA.DATOS_SOCIO_DESACTIVAR_CODIGO,
    ]);
    expect(acciones[2]?.entidadId).toBe(codigo.id);
    expect(JSON.stringify(acciones)).not.toContain(codigo.codigo);
    expect(JSON.stringify(acciones)).not.toContain(primero);
  });

  it('con la función apagada responde 403', async () => {
    const g = await gimnasio(false);
    for (const [method, ruta] of RUTAS) {
      const respuesta = await panel(g, method, ruta);
      expect(respuesta.statusCode).toBe(403);
      expect(mensajeDe(respuesta)).toBe(APAGADA);
    }
    await expect(migrador.prisma.codigoDatos.count({ where: { gimnasioId: g.id } })).resolves.toBe(
      0,
    );
  });

  it('otro gimnasio no ve, no desactiva ni recibe lo de este código', async () => {
    const a = await gimnasio();
    const b = await gimnasio();
    const codigo = await crearCodigo(a);

    expect((await panel(b, 'GET')).json()).toEqual({ codigo: null });
    expect((await panel(b, 'POST', '/desactivar')).statusCode).toBe(200);
    await crearCodigo(b);
    await enviar(codigo, datos(), a.ip);

    expect((await panel(a, 'GET')).json()).toMatchObject({ codigo: { codigo } });
    expect(await enviosDe(a.id)).toHaveLength(1);
    expect(await enviosDe(b.id)).toHaveLength(0);
  });
});
