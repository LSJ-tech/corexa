import {
  ACCIONES_AUDITORIA,
  calcularDigitoVerificador,
  CODIGOS_ERROR,
  hoyEnChile,
  type RespuestaError,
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
import { enContexto } from '../../../src/lib/db/index.js';
import { buscadorDeParecidos } from '../../../src/modules/socios/parecidos.js';
import { crearMembresia, crearPlan, rutFicticio } from '../../apoyo/fabricas.js';

/** El aviso de socio parecido al inscribir (diseño 2026-12-30). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const TELEFONO = '+56911112222';
const CORREO = 'juan.ejemplo@example.com';

interface Ficha {
  rut?: string;
  rutPendiente?: boolean;
  nombre?: string;
  apellido?: string;
  telefono?: string | null;
  email?: string | null;
  activo?: boolean;
  eliminadoEn?: Date;
}

let correlativo = 0;

async function escenario() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const token = accessTokenDe(await login(prueba.app, admin.email));

  /** Un socio ya guardado. Sin cambios, no se parece a nadie de los que se inscriben. */
  const socio = (ficha: Ficha = {}, gimnasioId = gimnasio.id) => {
    correlativo += 1;
    return migrador.prisma.socio.create({
      data: {
        gimnasioId,
        rut: rutFicticio(),
        nombre: 'Persona',
        apellido: `Guardada ${correlativo}`,
        telefono: null,
        ...ficha,
      },
    });
  };
  /** El alta de Juan Ejemplo, con su primer pago. */
  const inscribir = (cambios: object = {}) =>
    prueba.app.inject({
      method: 'POST',
      url: '/v1/socios',
      headers: conToken(token),
      payload: {
        rut: rutFicticio(),
        nombre: 'Juan',
        apellido: 'Ejemplo',
        telefono: TELEFONO,
        email: CORREO,
        aceptaWhatsapp: false,
        aceptaCorreo: false,
        membresia: {
          planId: plan.id,
          inicio: hoyEnChile(),
          primerPago: { monto: 25_000, medio: 'efectivo', referencia: null },
        },
        ...cambios,
      },
    });
  const registros = async () => {
    const donde = { where: { gimnasioId: gimnasio.id } };
    return {
      socios: await migrador.prisma.socio.count(donde),
      membresias: await migrador.prisma.membresia.count(donde),
      pagos: await migrador.prisma.pago.count(donde),
    };
  };
  const auditoriaDe = async (id: string) =>
    (
      await migrador.prisma.auditoria.findFirstOrThrow({
        where: { accion: ACCIONES_AUDITORIA.SOCIO_CREAR, entidadId: id },
      })
    ).datos;
  return { gimnasio, admin, plan, socio, inscribir, registros, auditoriaDe };
}

type Respuesta = Awaited<ReturnType<AppDePrueba['app']['inject']>>;
const errorDe = (respuesta: Respuesta) => respuesta.json<RespuestaError>().error;
const idDe = (respuesta: Respuesta) => respuesta.json<{ socio: { id: string } }>().socio.id;

describe('aviso de socio parecido al inscribir', () => {
  it.each([
    ['nombre', { nombre: 'JUAN', apellido: 'Éjemplo' }, 'JUAN Éjemplo (mismo nombre)'],
    ['teléfono', { telefono: TELEFONO }, 'Persona Guardada (mismo teléfono)'],
    ['correo', { email: CORREO }, 'Persona Guardada (mismo correo)'],
  ])('por %s avisa y no crea socio, membresía ni pago', async (_dato, ficha, nombrado) => {
    const e = await escenario();
    await e.socio({ apellido: 'Guardada', ...ficha });

    const respuesta = await e.inscribir();

    expect(respuesta.statusCode).toBe(409);
    expect(errorDe(respuesta)).toEqual({
      codigo: CODIGOS_ERROR.SOCIO_PARECIDO,
      mensaje: `Ya hay un socio parecido: ${nombrado}. Si es otra persona, confírmalo.`,
    });
    expect(await e.registros()).toEqual({ socios: 1, membresias: 0, pagos: 0 });
  });

  it('confirmando que es otra persona lo crea y deja auditados los ids', async () => {
    const e = await escenario();
    const parecido = await e.socio({ telefono: TELEFONO });

    const respuesta = await e.inscribir({ confirmaNuevo: true });

    expect(respuesta.statusCode).toBe(201);
    expect(await e.registros()).toEqual({ socios: 2, membresias: 1, pagos: 1 });
    const datos = await e.auditoriaDe(idDe(respuesta));
    expect(datos).toMatchObject({ parecidos: [parecido.id] });
    expect(JSON.stringify(datos)).not.toContain(TELEFONO);
  });

  it('sin parecidos se crea como siempre, con o sin confirmación', async () => {
    const e = await escenario();
    await e.socio();

    const respuesta = await e.inscribir();
    const confirmado = await e.inscribir({
      nombre: 'Ana',
      telefono: '+56933334444',
      email: null,
      confirmaNuevo: true,
    });

    expect([respuesta.statusCode, confirmado.statusCode]).toEqual([201, 201]);
    expect(await e.auditoriaDe(idDe(respuesta))).not.toHaveProperty('parecidos');
    expect(await e.auditoriaDe(idDe(confirmado))).not.toHaveProperty('parecidos');
  });

  it('un socio inactivo cuenta; uno eliminado o de otro gimnasio, no', async () => {
    const e = await escenario();
    const otro = await escenario();
    await otro.socio({ telefono: TELEFONO });
    await e.socio({ telefono: TELEFONO, eliminadoEn: new Date(), activo: false });
    expect((await e.inscribir()).statusCode).toBe(201);

    const f = await escenario();
    await f.socio({ telefono: TELEFONO, activo: false });
    expect(errorDe(await f.inscribir()).codigo).toBe(CODIGOS_ERROR.SOCIO_PARECIDO);
  });

  it.each([false, true])(
    'un RUT repetido responde lo de siempre (confirmaNuevo: %s)',
    async (confirmaNuevo) => {
      const e = await escenario();
      const rut = rutFicticio();
      await e.socio({ rut, telefono: TELEFONO });

      const respuesta = await e.inscribir({ rut, confirmaNuevo });

      expect(respuesta.statusCode).toBe(409);
      expect(errorDe(respuesta)).toEqual({
        codigo: CODIGOS_ERROR.CONFLICTO,
        mensaje: 'Ya existe un socio con ese RUT en este gimnasio.',
      });
      expect(await e.registros()).toEqual({ socios: 1, membresias: 0, pagos: 0 });
    },
  );

  it('nombra 5: primero los que más coinciden, después los activos, después por nombre', async () => {
    const e = await escenario();
    // Se guardan desordenados a propósito.
    await e.socio({ nombre: 'Zoe', apellido: 'Uno', telefono: TELEFONO });
    await e.socio({ nombre: 'Berta', apellido: 'Uno', telefono: TELEFONO, activo: false });
    await e.socio({ nombre: 'Carla', apellido: 'Uno', telefono: TELEFONO });
    await e.socio({ nombre: 'Ana', apellido: 'Zeta', telefono: TELEFONO });
    await e.socio({
      nombre: 'Yola',
      apellido: 'Dos',
      telefono: TELEFONO,
      email: CORREO,
      activo: false,
    });
    await e.socio({ nombre: 'Ana', apellido: 'Alfa', telefono: TELEFONO });
    await e.socio({ nombre: 'Delia', apellido: 'Uno', telefono: TELEFONO });

    const respuesta = await e.inscribir();

    expect(errorDe(respuesta).mensaje).toBe(
      'Ya hay socios parecidos: Yola Dos (mismo teléfono y correo), Ana Alfa (mismo teléfono), ' +
        'Ana Zeta (mismo teléfono), Carla Uno (mismo teléfono), Delia Uno (mismo teléfono). ' +
        'Si es otra persona, confírmalo.',
    );
  });

  it('un parecido con RUT pendiente no deja salir el RUT interno', async () => {
    const e = await escenario();
    const cuerpo = String(89_500_000 + Math.floor(Math.random() * 400_000));
    // Dígito incorrecto a propósito, como los que entrega la base.
    const provisorio = `${cuerpo}-${calcularDigitoVerificador(cuerpo) === '0' ? '1' : '0'}`;
    const pendiente = await e.socio({ rut: provisorio, rutPendiente: true, telefono: TELEFONO });

    const avisado = await e.inscribir();
    const creado = await e.inscribir({ confirmaNuevo: true });

    expect(avisado.statusCode).toBe(409);
    expect(avisado.body).not.toContain(cuerpo);
    expect(creado.statusCode).toBe(201);
    const datos = await e.auditoriaDe(idDe(creado));
    expect(datos).toMatchObject({ parecidos: [pendiente.id] });
    expect(JSON.stringify(datos)).not.toContain(cuerpo);
  });
});

describe('buscadorDeParecidos', () => {
  it('entrega la ficha de cada parecido, sin el RUT pendiente y con el plan vigente', async () => {
    const e = await escenario();
    const cuerpo = String(89_100_000 + Math.floor(Math.random() * 400_000));
    const provisorio = `${cuerpo}-${calcularDigitoVerificador(cuerpo) === '0' ? '1' : '0'}`;
    const pendiente = await e.socio({
      rut: provisorio,
      rutPendiente: true,
      nombre: 'Beto',
      apellido: 'Pendiente',
      telefono: TELEFONO,
    });
    const conPlan = await e.socio({ nombre: 'Ana', apellido: 'Con Plan', telefono: TELEFONO });
    await crearMembresia(migrador.prisma, {
      gimnasioId: e.gimnasio.id,
      socioId: conPlan.id,
      planId: e.plan.id,
      creadoPorId: e.admin.id,
    });

    const parecidos = await enContexto(
      prueba.prisma,
      { gimnasioId: e.gimnasio.id, usuarioId: e.admin.id },
      async (tx) =>
        (await buscadorDeParecidos(tx))({
          nombre: 'Juan',
          apellido: 'Ejemplo',
          telefono: TELEFONO,
          email: null,
        }),
    );

    expect(parecidos).toEqual([
      {
        id: conPlan.id,
        nombre: 'Ana',
        apellido: 'Con Plan',
        rut: conPlan.rut,
        activo: true,
        plan: e.plan.nombre,
        coincide: ['telefono'],
      },
      {
        id: pendiente.id,
        nombre: 'Beto',
        apellido: 'Pendiente',
        rut: null,
        activo: true,
        plan: null,
        coincide: ['telefono'],
      },
    ]);
  });
});
