import {
  fechaADate,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type ListaMorosos,
  type SocioDetalle,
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
import { crearMembresia, crearPlan, crearSocio } from '../../apoyo/fabricas.js';

/**
 * Un aviso que se omitió por falta de canal autorizado vuelve a quedar pendiente cuando el
 * socio acepta el correo, que es el canal de los avisos del plan (CLAUDE.md §12: nunca se usa un canal sin consentimiento, pero tampoco
 * hay que esperar una semana por un permiso que se dio hoy). La lista de morosos dice por qué
 * un aviso no salió.
 */

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

const hoy = hoyEnChile();
const dia = (dias: number): FechaISO => sumarDias(hoy, dias);
const hace = (horas: number) => new Date(Date.now() - horas * 3_600_000);

async function escenario() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const token = accessTokenDe(await login(prueba.app, usuario.email));
  const pedir = (metodo: 'GET' | 'PUT', url: string, payload?: object) =>
    prueba.app.inject({
      method: metodo,
      url,
      headers: conToken(token),
      ...(payload ? { payload } : {}),
    });

  /** Socio moroso (venció hace 40 días) sin correo ni consentimientos. */
  async function socioMoroso() {
    const socio = await crearSocio(migrador.prisma, gimnasio.id);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: gimnasio.id,
      socioId: socio.id,
      planId: plan.id,
      creadoPorId: usuario.id,
    });
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { inicio: fechaADate(dia(-70)), vencimiento: fechaADate(dia(-40)) },
    });
    return { socio, membresia };
  }

  function aviso(
    membresiaId: string,
    datos: {
      tipo?: 'preventivo' | 'vencido' | 'moroso' | 'pago_recibido' | 'refuerzo_vence_hoy';
      numero?: number;
      motivoOmision?: string;
      creadoEn?: Date;
      ciclo?: FechaISO;
    } = {},
  ) {
    const { tipo = 'moroso', numero = 1, motivoOmision = 'sin canal autorizado' } = datos;
    return migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: gimnasio.id,
        membresiaId,
        tipo,
        numero,
        estado: 'omitido',
        motivoOmision,
        fechaObjetivo: fechaADate(dia(0)),
        cicloVencimiento: fechaADate(datos.ciclo ?? dia(-40)),
        claveIdempotencia: `${membresiaId}:${tipo}:${datos.ciclo ?? 'actual'}:${numero}`,
        creadoEn: datos.creadoEn ?? new Date(),
      },
    });
  }

  /** Edita el socio con los datos que ya tiene, más los cambios indicados. */
  async function editar(socio: { id: string; rut: string }, extra: object) {
    const respuesta = await pedir('PUT', `/v1/socios/${socio.id}`, {
      rut: socio.rut,
      nombre: 'Camila',
      apellido: 'Rojas',
      telefono: '+56912345678',
      email: null,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      activo: true,
      ...extra,
    });
    expect(respuesta.statusCode).toBe(200);
    return respuesta.json<{ socio: SocioDetalle }>().socio;
  }

  const estadoDe = (id: string) =>
    migrador.prisma.recordatorio.findUniqueOrThrow({
      where: { id },
      select: { estado: true, motivoOmision: true, intentos: true },
    });

  return { pedir, socioMoroso, aviso, editar, estadoDe };
}

const CORREO = { email: 'socia@example.com', aceptaCorreo: true };

describe('reponer avisos omitidos al aceptar un canal', () => {
  it('el aviso omitido por falta de canal queda pendiente al aceptar el correo', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const omitido = await e.aviso(membresia.id);

    await e.editar(socio, CORREO);

    expect(await e.estadoDe(omitido.id)).toEqual({
      estado: 'pendiente',
      motivoOmision: null,
      intentos: 0,
    });
  });

  it('aceptar WhatsApp no repone nada: los avisos del plan van por correo', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const omitido = await e.aviso(membresia.id);

    await e.editar(socio, { aceptaWhatsapp: true });

    expect((await e.estadoDe(omitido.id)).estado).toBe('omitido');
  });

  it('no repone un refuerzo de WhatsApp', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const refuerzo = await e.aviso(membresia.id, { tipo: 'refuerzo_vence_hoy' });

    await e.editar(socio, CORREO);

    expect((await e.estadoDe(refuerzo.id)).estado).toBe('omitido');
  });

  it('solo repone el más reciente, para no mandar dos avisos de morosidad el mismo día', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const viejo = await e.aviso(membresia.id, { numero: 1, creadoEn: hace(24 * 8) });
    const nuevo = await e.aviso(membresia.id, { numero: 2, creadoEn: hace(1) });

    await e.editar(socio, CORREO);

    expect((await e.estadoDe(viejo.id)).estado).toBe('omitido');
    expect((await e.estadoDe(nuevo.id)).estado).toBe('pendiente');
  });

  it('no toca lo que no se omitió por falta de canal, ni el aviso de pago recibido', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const otroMotivo = await e.aviso(membresia.id, {
      numero: 1,
      motivoOmision: 'ya no corresponde',
      creadoEn: hace(3),
    });
    const pago = await e.aviso(membresia.id, {
      tipo: 'pago_recibido',
      numero: 1,
      creadoEn: hace(2),
    });

    await e.editar(socio, CORREO);

    expect((await e.estadoDe(otroMotivo.id)).estado).toBe('omitido');
    expect((await e.estadoDe(pago.id)).estado).toBe('omitido');
  });

  it('no repone avisos de un ciclo anterior', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const anterior = await e.aviso(membresia.id, { ciclo: dia(-100) });

    await e.editar(socio, CORREO);

    expect((await e.estadoDe(anterior.id)).estado).toBe('omitido');
  });

  it('una edición que no agrega ningún canal no repone nada', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    const omitido = await e.aviso(membresia.id);

    await e.editar(socio, { nombre: 'Camila Andrea' });

    expect((await e.estadoDe(omitido.id)).estado).toBe('omitido');
  });

  it('quien ya aceptaba el correo y solo cambia otro dato no dispara la reposición', async () => {
    const e = await escenario();
    const { socio, membresia } = await e.socioMoroso();
    await e.editar(socio, CORREO);
    const omitido = await e.aviso(membresia.id);

    await e.editar(socio, { ...CORREO, nombre: 'Camila Andrea' });

    expect((await e.estadoDe(omitido.id)).estado).toBe('omitido');
  });
});

describe('lista de morosos: motivo de un aviso que no salió', () => {
  it('dice por qué se omitió', async () => {
    const e = await escenario();
    const { membresia } = await e.socioMoroso();
    await e.aviso(membresia.id);

    const respuesta = await e.pedir('GET', '/v1/morosos');
    const lista = respuesta.json<ListaMorosos>();

    expect(lista.morosos[0]?.ultimoRecordatorio).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'sin canal autorizado',
    });
  });

  it('un aviso enviado no trae motivo', async () => {
    const e = await escenario();
    const { membresia } = await e.socioMoroso();
    await migrador.prisma.recordatorio.create({
      data: {
        gimnasioId: membresia.gimnasioId,
        membresiaId: membresia.id,
        tipo: 'moroso',
        numero: 1,
        estado: 'enviado',
        canal: 'correo',
        fechaObjetivo: fechaADate(dia(0)),
        cicloVencimiento: fechaADate(dia(-40)),
        claveIdempotencia: `${membresia.id}:moroso:enviado`,
        enviadoEn: new Date(),
      },
    });

    const lista = (await e.pedir('GET', '/v1/morosos')).json<ListaMorosos>();

    expect(lista.morosos[0]?.ultimoRecordatorio?.motivoOmision).toBeNull();
  });
});
