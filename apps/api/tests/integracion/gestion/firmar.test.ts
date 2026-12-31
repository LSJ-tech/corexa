import {
  ACCIONES_AUDITORIA,
  MENSAJE_ACEPTA_CORREO,
  textoAutorizacionDatos,
  VERSION_AUTORIZACION_DATOS,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apoyoAutorizaciones, NACIMIENTO_MENOR } from '../../apoyo/autorizaciones.js';
import { crearAppDePrueba, ipNueva, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { rutFicticio } from '../../apoyo/fabricas.js';

/** La página del adulto: `/v1/firmar/<código>`. */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const { gimnasio, pedido, firmar, autorizacionDe, autorizado, origen } = apoyoAutorizaciones(
  migrador,
  () => prueba,
);

const NO_DISPONIBLE = '{"tipo":"no_disponible"}';

const peticionEnBase = (id: string) =>
  migrador.prisma.autorizacion.findUniqueOrThrow({ where: { id } });
const cambiar = (id: string, data: object) =>
  migrador.prisma.autorizacion.update({ where: { id }, data });

/** Las tres rutas de un enlace, con un RUT que sería el correcto. */
async function lasTres(codigo: string, rut: string) {
  return [
    await firmar(codigo),
    await firmar(`${codigo}/ver`, { rut }),
    await firmar(`${codigo}/responder`, autorizacionDe(rut)),
    await firmar(`${codigo}/responder`, { rut, decision: 'rechazar' }),
  ];
}

describe('abrir el enlace', () => {
  it('antes del RUT solo dice el gimnasio, sin caché', async () => {
    const g = await gimnasio();
    const { peticion } = await pedido(g);

    const respuesta = await firmar(peticion.codigo);

    expect(respuesta.json()).toEqual({ tipo: 'pide_rut', gimnasio: g.nombre });
    expect(respuesta.headers['cache-control']).toBe('no-store');
  });

  it('con el RUT del menor muestra los datos, quién autorizaría y el texto', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g);

    const respuesta = await firmar(`${peticion.codigo}/ver`, { rut: envio.rut });

    expect(respuesta.json()).toEqual({
      tipo: 'datos',
      gimnasio: g.nombre,
      menor: {
        nombre: 'Juanito',
        apellido: 'Zamorano',
        fechaNacimiento: NACIMIENTO_MENOR,
        telefono: '+56911112222',
        correo: null,
      },
      adulto: { nombre: 'Rosalinda Quiroga', relacion: 'mama' },
      texto: textoAutorizacionDatos({ menor: 'Juanito Zamorano', gimnasio: g.nombre }),
    });
    expect(respuesta.headers['cache-control']).toBe('no-store');
  });

  it('muestra el correo del menor, si lo escribió', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g, { email: 'menor@example.com' });

    const respuesta = await firmar(`${peticion.codigo}/ver`, { rut: envio.rut });

    expect(respuesta.json()).toMatchObject({ menor: { correo: 'menor@example.com' } });
  });

  it('exige un origen permitido', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g);
    const ajeno = 'https://otro-sitio.example';
    const ip = ipNueva();

    for (const respuesta of [
      await firmar(peticion.codigo, undefined, ip, ajeno),
      await firmar(`${peticion.codigo}/ver`, { rut: envio.rut }, ip, ajeno),
      await firmar(`${peticion.codigo}/responder`, autorizacionDe(envio.rut), ip, ajeno),
    ]) {
      expect(respuesta.statusCode).toBe(403);
    }
    expect((await peticionEnBase(peticion.id)).estado).toBe('pendiente');
  });

  it('todo enlace que no sirve responde exactamente lo mismo', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g);
    const noSirve = async (codigo = peticion.codigo) => {
      for (const respuesta of await lasTres(codigo, envio.rut)) {
        expect(respuesta.statusCode).toBe(200);
        expect(respuesta.body).toBe(NO_DISPONIBLE);
      }
    };
    const enGimnasio = (data: { activo?: boolean; actualizarDatos?: boolean }) =>
      migrador.prisma.gimnasio.update({ where: { id: g.id }, data });

    await noSirve('A'.repeat(22));
    await noSirve('noesuncodigo');
    await cambiar(peticion.id, { expiraEn: new Date(Date.now() - 1000) });
    await noSirve();
    await cambiar(peticion.id, { expiraEn: peticion.expiraEn, rutEquivocados: 5 });
    await noSirve();
    await cambiar(peticion.id, { rutEquivocados: 0, estado: 'rechazada' });
    await noSirve();
    await cambiar(peticion.id, { estado: 'pendiente' });
    await enGimnasio({ activo: false });
    await noSirve();
    await enGimnasio({ activo: true, actualizarDatos: false });
    await noSirve();
    await enGimnasio({ actualizarDatos: true });
    expect((await firmar(peticion.codigo)).json()).toMatchObject({ tipo: 'pide_rut' });
  });

  it('limita a 30 intentos cada 15 minutos por IP al ver y al responder, y a 300 al abrir', async () => {
    const ip = ipNueva();
    const codigo = 'A'.repeat(22);
    const veces = (cantidad: number, ruta: string, cuerpo?: Record<string, unknown>) =>
      Promise.all(Array.from({ length: cantidad }, () => firmar(ruta, cuerpo, ip)));

    for (const [ruta, cuerpo, maximo] of [
      [`${codigo}/ver`, { rut: '11.111.111-1' }, 30],
      [`${codigo}/responder`, { rut: '11.111.111-1', decision: 'rechazar' }, 30],
      [codigo, undefined, 300],
    ] as const) {
      const permitidas = await veces(maximo, ruta, cuerpo);
      expect(permitidas.every((r) => r.statusCode === 200)).toBe(true);
      expect((await firmar(ruta, cuerpo, ip)).statusCode).toBe(429);
    }
  });
});

describe('el RUT equivocado', () => {
  it('se cuenta y al quinto el enlace se bloquea', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g);
    const otro = rutFicticio();

    for (let intento = 1; intento <= 5; intento += 1) {
      const respuesta =
        intento % 2 === 0
          ? await firmar(`${peticion.codigo}/responder`, autorizacionDe(otro))
          : await firmar(`${peticion.codigo}/ver`, { rut: otro });
      expect(respuesta.json()).toEqual({ tipo: 'rut_equivocado' });
      expect((await peticionEnBase(peticion.id)).rutEquivocados).toBe(intento);
    }

    expect((await firmar(`${peticion.codigo}/ver`, { rut: envio.rut })).body).toBe(NO_DISPONIBLE);
    expect((await peticionEnBase(peticion.id)).estado).toBe('pendiente');
  });

  it('cinco a la vez se cuentan todos', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g);
    const otro = rutFicticio();

    const respuestas = await Promise.all(
      Array.from({ length: 8 }, () => firmar(`${peticion.codigo}/ver`, { rut: otro })),
    );

    expect(respuestas.filter((r) => r.body === NO_DISPONIBLE)).toHaveLength(3);
    expect((await peticionEnBase(peticion.id)).rutEquivocados).toBe(5);
    expect((await firmar(`${peticion.codigo}/ver`, { rut: envio.rut })).body).toBe(NO_DISPONIBLE);
  });
});

describe('autorizar', () => {
  it('guarda lo que aceptó y deja en el envío el correo del adulto y sus permisos', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    const antes = new Date();

    const respuesta = await firmar(
      `${p.peticion.codigo}/responder`,
      autorizacionDe(p.envio.rut, { nombre: 'rosa quiroga', relacion: 'tutor' }),
    );

    expect(respuesta.json()).toEqual({ tipo: 'autorizada', nombre: 'Juanito' });
    const fila = await peticionEnBase(p.peticion.id);
    expect(fila).toMatchObject({
      estado: 'aceptada',
      via: 'enlace',
      registradaPorId: null,
      adultoNombre: 'Rosa Quiroga',
      adultoRut: '11111111-1',
      adultoCorreo: p.cuerpo.adulto.correo,
      relacion: 'tutor',
      versionTexto: VERSION_AUTORIZACION_DATOS,
      texto: textoAutorizacionDatos({ menor: 'Juanito Zamorano', gimnasio: g.nombre }).join('\n\n'),
      envioId: p.envio.id,
      socioId: null,
    });
    expect(fila.respondidaEn?.getTime()).toBeGreaterThanOrEqual(antes.getTime());
    await expect(
      migrador.prisma.envioDatos.findUnique({ where: { id: p.envio.id } }),
    ).resolves.toMatchObject({
      email: p.cuerpo.adulto.correo,
      aceptaCorreo: true,
      aceptaWhatsapp: true,
      veces: 1,
    });
    // Respondido, el enlace deja de servir.
    expect((await firmar(p.peticion.codigo)).body).toBe(NO_DISPONIBLE);
  });

  it('le manda una copia, sin enlace de baja y con lo escrito escapado', async () => {
    const g = await gimnasio();
    const p = await pedido(g, { email: 'menor@example.com' });
    const antes = prueba.canales.correo.correos.length;

    await autorizado(p, { nombre: '<b>rosa</b>', aceptaWhatsapp: false });

    const [copia, ...otros] = prueba.canales.correo.correos.slice(antes);
    expect(otros).toEqual([]);
    expect(copia).toMatchObject({ destino: p.cuerpo.adulto.correo });
    expect(copia?.baja).toBeUndefined();
    for (const parte of [
      'menor@example.com',
      'Juanito Zamorano',
      p.envio.rut,
      '11111111-1',
      '+56911112222',
      'mamá',
      'Autorizo a que',
      'dejar constancia',
    ]) {
      expect(copia?.texto).toContain(parte);
      expect(copia?.html).toContain(parte);
    }
    expect(copia?.texto).toMatch(/Fecha: \d{2}-\d{2}-\d{4} \d{2}:\d{2}/);
    expect(copia?.html).toContain('&lt;');
    expect(copia?.html?.toLowerCase()).not.toContain('<b>');
  });

  it('la casilla del correo es obligatoria en el enlace, también directo a la API', async () => {
    const g = await gimnasio();
    const p = await pedido(g);

    for (const aceptaCorreo of [false, undefined]) {
      const respuesta = await firmar(
        `${p.peticion.codigo}/responder`,
        autorizacionDe(p.envio.rut, { aceptaCorreo }),
      );
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json()).toMatchObject({
        error: { detalles: [{ campo: 'aceptaCorreo', mensaje: MENSAJE_ACEPTA_CORREO }] },
      });
    }
    expect((await peticionEnBase(p.peticion.id)).estado).toBe('pendiente');
  });

  it.each([
    ['sin decir que es mayor', { mayorDeEdad: false }, 'mayorDeEdad'],
    ['con el RUT del menor como propio', null, 'rutAdulto'],
  ])('rechaza %s, sin cambiar nada', async (_caso, cambios, campo) => {
    const g = await gimnasio();
    const p = await pedido(g);

    const respuesta = await firmar(
      `${p.peticion.codigo}/responder`,
      autorizacionDe(p.envio.rut, cambios ?? { rutAdulto: p.envio.rut }),
    );

    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toMatchObject({ error: { detalles: [{ campo }] } });
    await expect(peticionEnBase(p.peticion.id)).resolves.toEqual(p.peticion);
    await expect(
      migrador.prisma.envioDatos.findUnique({ where: { id: p.envio.id } }),
    ).resolves.toEqual(p.envio);
  });

  it('dos respuestas a la vez: vale una', async () => {
    const g = await gimnasio();
    const p = await pedido(g);

    const respuestas = await Promise.all([
      firmar(`${p.peticion.codigo}/responder`, autorizacionDe(p.envio.rut)),
      firmar(`${p.peticion.codigo}/responder`, { rut: p.envio.rut, decision: 'rechazar' }),
    ]);

    const tipos = respuestas.map((r) => r.json<{ tipo: string }>().tipo);
    expect(tipos.filter((t) => t === 'no_disponible')).toHaveLength(1);
  });

  it('el fallo de la copia no rompe la respuesta', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    prueba.canales.correo.programarFallo({ error: 'rechazado', reintentable: false });

    await autorizado(p);

    expect((await peticionEnBase(p.peticion.id)).estado).toBe('aceptada');
  });
});

describe('no autorizar', () => {
  it('queda rechazada, sin tocar el envío ni mandar nada', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    const antes = prueba.canales.correo.correos.length;

    const respuesta = await firmar(`${p.peticion.codigo}/responder`, {
      rut: p.envio.rut,
      decision: 'rechazar',
    });
    await prueba.esperarSegundoPlano();

    expect(respuesta.json()).toEqual({ tipo: 'rechazada' });
    await expect(peticionEnBase(p.peticion.id)).resolves.toMatchObject({
      estado: 'rechazada',
      via: 'enlace',
      adultoRut: null,
      texto: null,
    });
    await expect(
      migrador.prisma.envioDatos.findUnique({ where: { id: p.envio.id } }),
    ).resolves.toEqual(p.envio);
    expect(prueba.canales.correo.correos).toHaveLength(antes);
    expect((await firmar(p.peticion.codigo)).body).toBe(NO_DISPONIBLE);
  });
});

describe('rastro', () => {
  it('la bitácora lleva ids, vía y resultado; los registros, nada de la persona', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    const q = await pedido(g);
    await autorizado(p);
    await firmar(`${q.peticion.codigo}/responder`, { rut: q.envio.rut, decision: 'rechazar' });

    const filas = await migrador.prisma.auditoria.findMany({
      where: { gimnasioId: g.id, entidad: 'autorizacion' },
    });
    expect(filas.map((f) => [f.accion, f.usuarioId, f.entidadId, f.datos])).toEqual(
      expect.arrayContaining([
        [ACCIONES_AUDITORIA.AUTORIZACION_PEDIR, null, p.peticion.id, { envioId: p.envio.id }],
        [
          ACCIONES_AUDITORIA.AUTORIZACION_ACEPTAR,
          null,
          p.peticion.id,
          { envioId: p.envio.id, via: 'enlace' },
        ],
        [
          ACCIONES_AUDITORIA.AUTORIZACION_RECHAZAR,
          null,
          q.peticion.id,
          { envioId: q.envio.id, via: 'enlace' },
        ],
      ]),
    );
    const rastro = JSON.stringify(filas) + prueba.lineasLog.join('');
    for (const secreto of [
      p.envio.rut,
      p.cuerpo.adulto.correo,
      p.peticion.codigo,
      'Zamorano',
      'Quiroga',
      '911112222',
    ]) {
      expect(rastro).not.toContain(secreto);
    }
    expect(origen()).not.toBe('');
  });
});
