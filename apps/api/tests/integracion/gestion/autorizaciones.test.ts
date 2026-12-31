import {
  ACCIONES_AUDITORIA,
  hoyEnChile,
  MENSAJE_DATOS_ENVIADOS,
  MENSAJE_DATOS_ENVIADOS_MENOR,
  MENSAJE_CORREO_DEL_ADULTO,
  MENSAJE_CORREO_DEL_ADULTO_EN_RECEPCION,
  MENSAJE_FALTA_AUTORIZACION,
  sumarDias,
  type EnvioDatos,
  type ListaEnvios,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgarAutorizaciones } from '../../../src/lib/db/sin-contexto.js';
import { apoyoAutorizaciones, correoNuevo, NACIMIENTO_MENOR } from '../../apoyo/autorizaciones.js';
import { crearAppDePrueba, type AppDePrueba } from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio, rutFicticio } from '../../apoyo/fabricas.js';

/** El adulto que autoriza los datos de un menor: el formulario y lo que hace recepción. */
const migrador = conectarComoMigrador();
const app = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
  await app.cerrar();
});

const {
  gimnasio,
  datosDeMenor,
  enviar,
  envioDe,
  pedido,
  firmar,
  autorizado,
  autorizacionDe,
  panel,
} = apoyoAutorizaciones(migrador, () => prueba);
type Gimnasio = Awaited<ReturnType<typeof gimnasio>>;
type Pedido = Awaited<ReturnType<typeof pedido>>;

const NO_DISPONIBLE = '{"tipo":"no_disponible"}';
const ADULTO_EN_RECEPCION = {
  nombre: 'rosalinda quiroga',
  rut: '11.111.111-1',
  relacion: 'mama',
  aceptaCorreo: true,
  aceptaWhatsapp: false,
};

const correosDesde = async (desde: number) => {
  await prueba.esperarSegundoPlano();
  return prueba.canales.correo.correos.slice(desde);
};
const peticiones = (g: Gimnasio) =>
  migrador.prisma.autorizacion.findMany({ where: { gimnasioId: g.id }, orderBy: { id: 'asc' } });
const peticionEnBase = (id: string) => migrador.prisma.autorizacion.findUnique({ where: { id } });
const cambiar = (id: string, data: object) =>
  migrador.prisma.autorizacion.update({ where: { id }, data });
const mensajeDe = (r: { body: string }) =>
  (JSON.parse(r.body) as { error: { mensaje: string } }).error.mensaje;

async function lista(g: Gimnasio): Promise<EnvioDatos[]> {
  return (await panel(g, 'GET', '/v1/datos-socio')).json<ListaEnvios>().envios;
}
const enLaLista = async (g: Gimnasio, id: string) =>
  (await lista(g)).find((e) => e.id === id)?.autorizacion;

async function fichaDe(g: Gimnasio, datos: Record<string, unknown> = {}) {
  const creado = await crearSocio(migrador.prisma, g.id);
  return migrador.prisma.socio.update({ where: { id: creado.id }, data: datos });
}

const aprobar = (g: Gimnasio, envioId: string, socioId: string, veces = 1) =>
  panel(g, 'POST', `/v1/datos-socio/${envioId}/aprobar`, { veces, socioId });

const crearDesde = (g: Gimnasio, p: Pedido, cambios: Record<string, unknown> = {}) =>
  panel(g, 'POST', '/v1/socios', {
    rut: p.envio.rut,
    nombre: p.envio.nombre,
    apellido: p.envio.apellido,
    telefono: p.envio.telefono,
    email: p.cuerpo.adulto.correo,
    fechaNacimiento: NACIMIENTO_MENOR,
    aceptaWhatsapp: true,
    aceptaCorreo: true,
    membresia: { planId: g.plan.id, inicio: hoyEnChile() },
    envio: { id: p.envio.id, veces: p.envio.veces },
    ...cambios,
  });

const presencial = (g: Gimnasio, envioId: string, cambios: Record<string, unknown> = {}) =>
  panel(g, 'POST', `/v1/datos-socio/${envioId}/autorizacion/presencial`, {
    veces: 1,
    correo: correoNuevo(),
    ...ADULTO_EN_RECEPCION,
    ...cambios,
  });
const reenviar = (g: Gimnasio, envioId: string, correo: string, veces = 1) =>
  panel(g, 'POST', `/v1/datos-socio/${envioId}/autorizacion/enviar`, { veces, correo });

describe('el formulario de un menor', () => {
  it('guarda el envío sin correo ni permisos y le escribe al adulto', async () => {
    const g = await gimnasio('Gimnasio Ejemplo');
    const antes = prueba.canales.correo.correos.length;
    const cuerpo = datosDeMenor({
      email: 'propio@example.com',
      aceptaCorreo: true,
      aceptaWhatsapp: true,
    });

    const respuesta = await enviar(g, cuerpo);

    expect(respuesta.json()).toEqual({ mensaje: MENSAJE_DATOS_ENVIADOS_MENOR });
    const [correo, ...otros] = await correosDesde(antes);
    expect(otros).toEqual([]);
    await expect(envioDe(g, cuerpo.rut)).resolves.toMatchObject({
      email: null,
      aceptaCorreo: false,
      aceptaWhatsapp: false,
    });
    const [fila] = await peticiones(g);
    expect(fila).toMatchObject({
      adultoNombre: 'Rosalinda Quiroga',
      adultoCorreo: cuerpo.adulto.correo,
      menorCorreo: 'propio@example.com',
      relacion: 'mama',
      estado: 'pendiente',
      rutEquivocados: 0,
      socioId: null,
    });
    expect(fila?.correoEnviadoEn).not.toBeNull();
    const plazo = (fila?.expiraEn.getTime() ?? 0) - (fila?.creadoEn.getTime() ?? 0);
    expect(plazo).toBe(7 * 24 * 60 * 60_000);
    expect(correo).toMatchObject({
      destino: cuerpo.adulto.correo,
      asunto: 'Autoriza los datos de una persona menor de edad en Gimnasio Ejemplo',
    });
    expect(correo?.texto).toContain(`${prueba.config.APP_URL}/firmar/${String(fila?.codigo)}`);
    // Nada de lo que escribió quien llenó el formulario.
    const todo =
      `${correo?.asunto ?? ''} ${correo?.texto ?? ''} ${correo?.html ?? ''}`.toLowerCase();
    for (const escrito of [
      'juanito',
      'zamorano',
      'rosalinda',
      'quiroga',
      '911112222',
      cuerpo.rut,
    ]) {
      expect(todo).not.toContain(escrito.toLowerCase());
    }
    expect(correo?.baja).toBeUndefined();
  });

  it('el correo del menor no puede ser el del adulto', async () => {
    const g = await gimnasio();
    const cuerpo = datosDeMenor();

    const respuesta = await enviar(g, { ...cuerpo, email: cuerpo.adulto.correo.toUpperCase() });

    expect(respuesta.statusCode).toBe(400);
    expect(respuesta.json()).toMatchObject({
      error: { detalles: [{ campo: 'adulto.correo', mensaje: MENSAJE_CORREO_DEL_ADULTO }] },
    });
    expect(await peticiones(g)).toEqual([]);
  });

  it('un mayor sigue igual que antes: sin petición ni correo', async () => {
    const g = await gimnasio();
    const antes = prueba.canales.correo.correos.length;
    const cuerpo = datosDeMenor({
      fechaNacimiento: '1987-03-21',
      email: 'mayor@example.com',
      aceptaCorreo: true,
      aceptaWhatsapp: true,
    });

    const respuesta = await enviar(g, cuerpo);

    expect(respuesta.json()).toEqual({ mensaje: MENSAJE_DATOS_ENVIADOS });
    expect(await correosDesde(antes)).toEqual([]);
    expect(await peticiones(g)).toEqual([]);
    await expect(envioDe(g, cuerpo.rut)).resolves.toMatchObject({
      email: 'mayor@example.com',
      aceptaCorreo: true,
    });
    expect((await lista(g))[0]?.autorizacion).toBeNull();
  });

  it('sin el adulto no se guarda', async () => {
    const g = await gimnasio();

    const respuesta = await enviar(g, datosDeMenor({ adulto: undefined }));

    expect(respuesta.statusCode).toBe(400);
    const { error } = respuesta.json<{ error: { detalles: { campo: string }[] } }>();
    expect(error.detalles.map((d) => d.campo)).toEqual([
      'adulto.nombre',
      'adulto.relacion',
      'adulto.correo',
    ]);
    expect(await peticiones(g)).toEqual([]);
  });

  it('reenviar anula la petición anterior, también con la página abierta', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    expect((await firmar(`${p.peticion.codigo}/ver`, { rut: p.envio.rut })).statusCode).toBe(200);

    const nuevo = await pedido(g, { rut: p.envio.rut, nombre: 'otro' });
    const respuesta = await firmar(`${p.peticion.codigo}/responder`, autorizacionDe(p.envio.rut));

    expect(respuesta.body).toBe(NO_DISPONIBLE);
    expect(nuevo.peticion.codigo).not.toBe(p.peticion.codigo);
    expect(await peticiones(g)).toEqual([nuevo.peticion]);
    expect((await envioDe(g, p.envio.rut))?.email).toBeNull();
  });

  it('reenviar y responder a la vez: la respuesta nunca vale para los datos nuevos', async () => {
    const g = await gimnasio();
    for (let vuelta = 0; vuelta < 3; vuelta += 1) {
      const p = await pedido(g);

      const [reenvio] = await Promise.all([
        enviar(g, datosDeMenor({ rut: p.envio.rut, nombre: 'otro' })),
        firmar(`${p.peticion.codigo}/responder`, autorizacionDe(p.envio.rut)),
      ]);
      await prueba.esperarSegundoPlano();

      expect(reenvio.statusCode).toBe(200);
      const actual = await migrador.prisma.autorizacion.findUnique({
        where: { envioId: p.envio.id },
      });
      expect(actual?.estado).toBe('pendiente');
      expect((await envioDe(g, p.envio.rut))?.email).toBeNull();
    }
  });

  it('corregir la fecha y reenviar como mayor borra la petición y apaga el enlace', async () => {
    const g = await gimnasio();
    const p = await pedido(g);

    await enviar(
      g,
      datosDeMenor({
        rut: p.envio.rut,
        fechaNacimiento: '1987-03-21',
        email: 'mayor@example.com',
        aceptaCorreo: true,
        aceptaWhatsapp: false,
      }),
    );

    expect(await peticiones(g)).toEqual([]);
    expect((await firmar(p.peticion.codigo)).body).toBe(NO_DISPONIBLE);
  });

  it('dos hermanos con el mismo adulto tienen enlaces que no se mezclan', async () => {
    const g = await gimnasio();
    const adulto = { nombre: 'rosalinda', relacion: 'mama', correo: correoNuevo() };
    const uno = await pedido(g, { adulto, nombre: 'uno' });
    const dos = await pedido(g, { adulto, nombre: 'dos' });

    expect(uno.peticion.codigo).not.toBe(dos.peticion.codigo);
    const cruzado = await firmar(`${uno.peticion.codigo}/ver`, { rut: dos.envio.rut });
    expect(cruzado.json()).toEqual({ tipo: 'rut_equivocado' });
    await autorizado(uno);
    expect((await peticionEnBase(dos.peticion.id))?.estado).toBe('pendiente');
    expect((await envioDe(g, dos.envio.rut))?.email).toBeNull();
  });

  it('pasado el cupo por correo guarda igual, responde lo mismo y no escribe', async () => {
    const g = await gimnasio();
    const adulto = { nombre: 'rosalinda', relacion: 'mama', correo: correoNuevo() };
    const antes = prueba.canales.correo.correos.length;
    const cuerpos = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      const respuesta = await enviar(g, datosDeMenor({ adulto }));
      expect(respuesta.statusCode).toBe(200);
      cuerpos.add(respuesta.body);
      await prueba.esperarSegundoPlano();
    }

    expect(cuerpos.size).toBe(1);
    expect(await correosDesde(antes)).toHaveLength(5);
    const filas = await peticiones(g);
    expect(filas).toHaveLength(6);
    expect(filas.filter((f) => f.correoEnviadoEn === null)).toHaveLength(1);
  });

  it.each([
    [
      'el proveedor falla',
      () => {
        prueba.canales.correo.programarFallo({ error: 'rechazado', reintentable: false });
        return () => undefined;
      },
    ],
    [
      'la dirección no está permitida en el ambiente',
      () => {
        const antes = prueba.canales.correoPermitido;
        prueba.canales.correoPermitido = () => false;
        return () => {
          prueba.canales.correoPermitido = antes;
        };
      },
    ],
  ])('si %s, el envío se guarda y recepción lo ve', async (_caso, preparar) => {
    const g = await gimnasio();
    const deshacer = preparar();
    try {
      const p = await pedido(g);
      expect(p.peticion.correoEnviadoEn).toBeNull();
      expect(await enLaLista(g, p.envio.id)).toMatchObject({
        estado: 'pendiente',
        enviadoEn: null,
      });
    } finally {
      deshacer();
    }
  });
});

describe('recepción mientras falta la respuesta', () => {
  it('ve a quién se espera y no puede aprobar ni crear; descartar sí', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g);
    const p = await pedido(g, { rut: socio.rut });

    expect(await enLaLista(g, p.envio.id)).toEqual({
      estado: 'pendiente',
      adulto: 'Rosalinda Quiroga',
      relacion: 'mama',
      correoMenor: null,
      correo: p.cuerpo.adulto.correo,
      enviadoEn: p.peticion.correoEnviadoEn?.toISOString(),
      respondidaEn: null,
      via: null,
    });
    for (const respuesta of [await aprobar(g, p.envio.id, socio.id), await crearDesde(g, p)]) {
      expect(respuesta.statusCode).toBe(409);
      expect(mensajeDe(respuesta)).toBe(MENSAJE_FALTA_AUTORIZACION);
    }
    expect((await panel(g, 'DELETE', `/v1/datos-socio/${p.envio.id}?veces=1`)).statusCode).toBe(
      204,
    );
    expect(await peticiones(g)).toEqual([]);
  });

  it('muestra la vencida y la bloqueada, que tampoco dejan aprobar', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g);
    const p = await pedido(g, { rut: socio.rut });

    await cambiar(p.peticion.id, { expiraEn: new Date(Date.now() - 1000) });
    expect((await enLaLista(g, p.envio.id))?.estado).toBe('vencida');
    expect((await aprobar(g, p.envio.id, socio.id)).statusCode).toBe(409);
    await cambiar(p.peticion.id, { rutEquivocados: 5 });
    expect((await enLaLista(g, p.envio.id))?.estado).toBe('bloqueada');
    expect((await aprobar(g, p.envio.id, socio.id)).statusCode).toBe(409);
  });

  it('con un "no", solo queda descartar', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g);
    const p = await pedido(g, { rut: socio.rut });
    await firmar(`${p.peticion.codigo}/responder`, { rut: p.envio.rut, decision: 'rechazar' });

    expect(await enLaLista(g, p.envio.id)).toMatchObject({ estado: 'rechazada', via: 'enlace' });
    for (const respuesta of [await aprobar(g, p.envio.id, socio.id), await crearDesde(g, p)]) {
      expect(mensajeDe(respuesta)).toBe(MENSAJE_FALTA_AUTORIZACION);
    }
    for (const respuesta of [
      await presencial(g, p.envio.id),
      await reenviar(g, p.envio.id, correoNuevo()),
    ]) {
      expect(respuesta.statusCode).toBe(409);
    }
    expect((await panel(g, 'DELETE', `/v1/datos-socio/${p.envio.id}?veces=1`)).statusCode).toBe(
      204,
    );
  });

  it('quien cumplió 18 esperando deja de necesitarla', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g);
    const p = await pedido(g, { rut: socio.rut });
    await migrador.prisma.envioDatos.update({
      where: { id: p.envio.id },
      data: { fechaNacimiento: new Date('1987-03-21') },
    });

    expect(await enLaLista(g, p.envio.id)).toBeNull();
    expect((await aprobar(g, p.envio.id, socio.id)).statusCode).toBe(200);
    expect(await peticiones(g)).toEqual([]);
  });

  it('un envío de menor de antes, sin petición, se aprueba como hasta ahora', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g);
    const p = await pedido(g, { rut: socio.rut });
    await migrador.prisma.autorizacion.delete({ where: { id: p.peticion.id } });

    expect((await aprobar(g, p.envio.id, socio.id)).statusCode).toBe(200);
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR },
    });
    expect(evento.datos).toMatchObject({ declaroEdad: true });
    expect(evento.datos).not.toHaveProperty('autorizacionId');
  });
});

describe('con la autorización', () => {
  it('aprobar pasa el correo del adulto, con permisos desde su respuesta, y la constancia', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g, {
      telefono: '+56911112222',
      email: 'menor@example.com',
      aceptaCorreo: true,
      aceptaCorreoEn: new Date('2026-01-05T16:00:00Z'),
    });
    const p = await pedido(g, { rut: socio.rut });
    await migrador.prisma.envioDatos.update({
      where: { id: p.envio.id },
      data: { enviadoEn: new Date('2026-06-10T16:00:00Z') },
    });
    await autorizado(p);
    const { respondidaEn } = (await peticionEnBase(p.peticion.id)) ?? {};

    const respuesta = await aprobar(g, p.envio.id, socio.id);

    expect(respuesta.statusCode, respuesta.body).toBe(200);
    const ficha = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } });
    expect(ficha).toMatchObject({
      email: p.cuerpo.adulto.correo,
      telefono: '+56911112222',
      aceptaCorreo: true,
      aceptaCorreoEn: respondidaEn,
      aceptaWhatsapp: true,
      aceptaWhatsappEn: respondidaEn,
    });
    await expect(peticionEnBase(p.peticion.id)).resolves.toMatchObject({
      envioId: null,
      socioId: socio.id,
      estado: 'aceptada',
    });
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.autorizacionDatos).toEqual({
      adulto: 'Rosalinda Quiroga',
      relacion: 'mama',
      correoMenor: null,
      fecha: respondidaEn?.toISOString(),
      via: 'enlace',
    });
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.DATOS_SOCIO_APROBAR },
    });
    expect(evento.datos).toMatchObject({ autorizacionId: p.peticion.id });
    expect(evento.datos).not.toHaveProperty('declaroEdad');
  });

  it('crear al socio: permisos desde la respuesta y la constancia en su ficha', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    await autorizado(p);
    const { respondidaEn } = (await peticionEnBase(p.peticion.id)) ?? {};
    const actual = await envioDe(g, p.envio.rut);
    if (actual === null) throw new Error('Sin envío.');

    const respuesta = await crearDesde(g, p);

    expect(respuesta.statusCode, respuesta.body).toBe(201);
    const { socio } = respuesta.json<{ socio: SocioDetalle }>();
    expect(socio).toMatchObject({
      email: p.cuerpo.adulto.correo,
      aceptaCorreoEn: respondidaEn?.toISOString(),
      aceptaWhatsappEn: respondidaEn?.toISOString(),
      autorizacionDatos: { adulto: 'Rosalinda Quiroga', via: 'enlace' },
    });
    await expect(peticionEnBase(p.peticion.id)).resolves.toMatchObject({
      envioId: null,
      socioId: socio.id,
    });
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.SOCIO_CREAR },
    });
    expect(evento.datos).toMatchObject({ autorizacionId: p.peticion.id });
    expect(evento.datos).not.toHaveProperty('declaroEdad');
  });

  it('aprobar y responder a la vez nunca deja datos sin autorizar', async () => {
    const g = await gimnasio();
    for (let vuelta = 0; vuelta < 4; vuelta += 1) {
      const socio = await fichaDe(g);
      const p = await pedido(g, { rut: socio.rut });

      const [aprobacion, respuesta] = await Promise.all([
        aprobar(g, p.envio.id, socio.id),
        firmar(`${p.peticion.codigo}/responder`, autorizacionDe(p.envio.rut)),
      ]);
      await prueba.esperarSegundoPlano();

      expect(respuesta.json()).toMatchObject({ tipo: 'autorizada' });
      const fila = await peticionEnBase(p.peticion.id);
      const ficha = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } });
      if (aprobacion.statusCode === 200) {
        expect(fila).toMatchObject({ socioId: socio.id, estado: 'aceptada' });
      } else {
        expect(aprobacion.statusCode).toBe(409);
        expect(ficha).toEqual(socio);
        expect(fila).toMatchObject({ envioId: p.envio.id, estado: 'aceptada' });
      }
    }
  });
});

describe('autorizó en recepción', () => {
  it.each([
    ['pendiente', {}],
    ['vencida', { expiraEn: new Date('2026-01-01T00:00:00Z') }],
    ['bloqueada', { rutEquivocados: 5 }],
  ])('sirve con la petición %s y anota quién la registró', async (_caso, estado) => {
    const g = await gimnasio();
    const p = await pedido(g);
    await cambiar(p.peticion.id, estado);
    const correo = correoNuevo();

    const respuesta = await presencial(g, p.envio.id, { correo, aceptaCorreo: false });

    expect(respuesta.statusCode, respuesta.body).toBe(200);
    expect(respuesta.json<{ envio: EnvioDatos }>().envio).toMatchObject({
      email: correo,
      aceptaCorreo: false,
      aceptaWhatsapp: false,
      autorizacion: { estado: 'aceptada', via: 'recepcion', correo },
    });
    await expect(peticionEnBase(p.peticion.id)).resolves.toMatchObject({
      registradaPorId: g.adminId,
      adultoRut: '11111111-1',
    });
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.AUTORIZACION_PRESENCIAL },
    });
    expect(evento).toMatchObject({
      usuarioId: g.adminId,
      entidadId: p.peticion.id,
      datos: { envioId: p.envio.id, via: 'recepcion' },
    });
    expect((await firmar(p.peticion.codigo)).body).toBe(NO_DISPONIBLE);
    for (const otra of [
      await presencial(g, p.envio.id),
      await reenviar(g, p.envio.id, correoNuevo()),
    ]) {
      expect(otra.statusCode).toBe(409);
    }
  });

  it('sin avisos por correo, el permiso del correo anterior no se traspasa', async () => {
    const g = await gimnasio();
    const socio = await fichaDe(g, {
      email: 'menor@example.com',
      aceptaCorreo: true,
      aceptaCorreoEn: new Date('2026-01-05T16:00:00Z'),
    });
    const p = await pedido(g, { rut: socio.rut });
    const correo = correoNuevo();
    await presencial(g, p.envio.id, { correo, aceptaCorreo: false });

    expect((await aprobar(g, p.envio.id, socio.id)).statusCode).toBe(200);

    await expect(
      migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } }),
    ).resolves.toMatchObject({ email: correo, aceptaCorreo: false, aceptaCorreoEn: null });
  });

  it('rechaza el RUT del menor, un envío que cambió y uno sin petición', async () => {
    const g = await gimnasio();
    const p = await pedido(g);

    const mismo = await presencial(g, p.envio.id, { rut: p.envio.rut });
    expect(mismo.statusCode).toBe(400);
    expect(mismo.json()).toMatchObject({ error: { detalles: [{ campo: 'rut' }] } });
    expect((await presencial(g, p.envio.id, { veces: 2 })).statusCode).toBe(409);
    await migrador.prisma.autorizacion.delete({ where: { id: p.peticion.id } });
    expect((await presencial(g, p.envio.id)).statusCode).toBe(409);
  });
});

describe('el correo del menor', () => {
  it('recepción no puede ponerlo como correo del adulto', async () => {
    const g = await gimnasio();
    const { envio, peticion } = await pedido(g, { email: 'menor@example.com' });

    for (const respuesta of [
      await reenviar(g, envio.id, 'Menor@example.com'),
      await presencial(g, envio.id, { correo: 'menor@example.com' }),
    ]) {
      expect(respuesta.statusCode, respuesta.body).toBe(400);
      expect(respuesta.json()).toMatchObject({
        error: {
          detalles: [{ campo: 'correo', mensaje: MENSAJE_CORREO_DEL_ADULTO_EN_RECEPCION }],
        },
      });
    }
    await expect(peticionEnBase(peticion.id)).resolves.toMatchObject({
      estado: 'pendiente',
      codigo: peticion.codigo,
    });
  });

  it('se ve en la lista y en la ficha, y no llega a la auditoría ni recibe nada', async () => {
    const g = await gimnasio();
    const antes = prueba.canales.correo.correos.length;
    const p = await pedido(g, { email: 'menor@example.com' });
    expect(await enLaLista(g, p.envio.id)).toMatchObject({ correoMenor: 'menor@example.com' });
    await autorizado(p);

    const respuesta = await crearDesde(g, p);

    const { socio } = respuesta.json<{ socio: SocioDetalle }>();
    expect(socio.autorizacionDatos).toMatchObject({ correoMenor: 'menor@example.com' });
    const destinos = (await correosDesde(antes)).map((c) => c.destino);
    expect(destinos).not.toContain('menor@example.com');
    const auditoria = await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.id } });
    expect(JSON.stringify(auditoria.map((a) => a.datos))).not.toContain('menor@example.com');
  });
});

describe('enviar de nuevo', () => {
  it('cambia el enlace, el plazo, el contador y el correo', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    await cambiar(p.peticion.id, { rutEquivocados: 5, expiraEn: new Date(Date.now() - 1000) });
    const correo = correoNuevo();
    const antes = prueba.canales.correo.correos.length;

    const respuesta = await reenviar(g, p.envio.id, correo);

    expect(respuesta.statusCode, respuesta.body).toBe(200);
    // La respuesta ya sabe si salió, sin esperar el segundo plano.
    expect(respuesta.json<{ envio: EnvioDatos }>().envio.autorizacion).toMatchObject({
      estado: 'pendiente',
      correo,
    });
    expect(respuesta.json<{ envio: EnvioDatos }>().envio.autorizacion?.enviadoEn).not.toBeNull();
    const fila = await peticionEnBase(p.peticion.id);
    expect(fila?.rutEquivocados).toBe(0);
    expect(fila?.codigo).not.toBe(p.peticion.codigo);
    expect((await firmar(p.peticion.codigo)).body).toBe(NO_DISPONIBLE);
    const [nuevo] = prueba.canales.correo.correos.slice(antes);
    expect(nuevo?.destino).toBe(correo);
    expect(nuevo?.texto).toContain(String(fila?.codigo));
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.AUTORIZACION_ENVIAR },
    });
    expect(evento).toMatchObject({ usuarioId: g.adminId, datos: { envioId: p.envio.id } });
  });

  it('si el correo no sale, la respuesta lo dice', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    prueba.canales.correo.programarFallo({ error: 'rechazado', reintentable: false });

    const respuesta = await reenviar(g, p.envio.id, correoNuevo());

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ envio: EnvioDatos }>().envio.autorizacion?.enviadoEn).toBeNull();
  });

  it('admite 5 por hora y envío', async () => {
    const g = await gimnasio();
    const p = await pedido(g);
    for (let i = 0; i < 5; i += 1) {
      expect((await reenviar(g, p.envio.id, correoNuevo())).statusCode).toBe(200);
    }
    expect((await reenviar(g, p.envio.id, correoNuevo())).statusCode).toBe(429);
  });

  it('otro gimnasio no lo ve', async () => {
    const g = await gimnasio();
    const otro = await gimnasio();
    const p = await pedido(g);

    for (const respuesta of [
      await reenviar(otro, p.envio.id, correoNuevo()),
      await presencial(otro, p.envio.id),
    ]) {
      expect(respuesta.statusCode).toBe(404);
    }
    await expect(peticionEnBase(p.peticion.id)).resolves.toEqual(p.peticion);
  });
});

describe('eliminar los datos de un socio autorizado', () => {
  async function eliminado() {
    const g = await gimnasio();
    const p = await pedido(g, { email: 'menor@example.com' });
    await autorizado(p);
    const creado = await crearDesde(g, p);
    const { socio } = creado.json<{ socio: SocioDetalle }>();
    const respuesta = await panel(g, 'POST', `/v1/socios/${socio.id}/eliminar-datos`, {
      rut: socio.rut,
    });
    expect(respuesta.statusCode, respuesta.body).toBe(200);
    return { g, p, socioId: socio.id };
  }

  it('cuenta como historial y la constancia se conserva 5 años', async () => {
    const { p, socioId } = await eliminado();

    const ficha = await migrador.prisma.socio.findUniqueOrThrow({ where: { id: socioId } });
    expect(ficha.eliminadoEn).not.toBeNull();
    const fila = await peticionEnBase(p.peticion.id);
    expect(fila?.socioId).toBe(socioId);
    expect(fila?.menorCorreo).toBeNull();
    const anios =
      ((fila?.conservarHasta?.getTime() ?? 0) - Date.now()) / (365.25 * 24 * 60 * 60_000);
    expect(anios).toBeCloseTo(5, 1);
    await purgarAutorizaciones(app.prisma);
    expect(await peticionEnBase(p.peticion.id)).not.toBeNull();
  });

  it('restaurar al socio le quita el plazo', async () => {
    const { p, socioId } = await eliminado();
    const papelera = await migrador.prisma.socioPapelera.findUniqueOrThrow({
      where: { socioId },
    });

    await migrador.prisma.$queryRaw`SELECT restaurar_socio(${papelera.id}::uuid)::text AS "r"`;

    await expect(peticionEnBase(p.peticion.id)).resolves.toMatchObject({
      socioId,
      conservarHasta: null,
      menorCorreo: 'menor@example.com',
    });
  });

  it('cumplido el plazo se purga, con una huella sin datos', async () => {
    const { g, p } = await eliminado();
    await cambiar(p.peticion.id, { conservarHasta: sumarDiasAHoy(-1) });

    expect(await purgarAutorizaciones(app.prisma)).toBeGreaterThanOrEqual(1);

    expect(await peticionEnBase(p.peticion.id)).toBeNull();
    const evento = await migrador.prisma.auditoria.findFirstOrThrow({
      where: { gimnasioId: g.id, accion: ACCIONES_AUDITORIA.AUTORIZACION_PURGAR },
    });
    expect(evento).toMatchObject({ entidadId: p.peticion.id, usuarioId: null, datos: {} });
  });

  it('un envío que nadie revisó se lleva su petición al purgarse', async () => {
    const g = await gimnasio();
    const p = await pedido(g, { rut: rutFicticio() });
    await migrador.prisma.envioDatos.delete({ where: { id: p.envio.id } });

    expect(await peticionEnBase(p.peticion.id)).toBeNull();
  });
});

function sumarDiasAHoy(dias: number): Date {
  return new Date(`${sumarDias(hoyEnChile(), dias)}T12:00:00Z`);
}
