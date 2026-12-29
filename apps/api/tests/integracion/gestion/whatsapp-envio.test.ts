import { randomUUID } from 'node:crypto';
import {
  calcularDigitoVerificador,
  fechaADate,
  parsearFechaISO,
  sumarDias,
  TEXTO_PROBLEMA_WHATSAPP,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ejecutarRecordatorios,
  type OpcionesJob,
} from '../../../src/modules/recordatorios/ejecutar.js';
import { anotarProblema } from '../../../src/modules/whatsapp/problema.js';
import { PagosFake } from '../../apoyo/pagos-fake.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';
import { canalesFake, type CanalesFake } from '../../apoyo/canales.js';
import { CLAVE_CIFRADO_PRUEBA, ENLACES_PRUEBA } from '../../apoyo/config.js';
import {
  crearCuentaCobro,
  crearGimnasioCompleto,
  crearSocio,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';
import { conectarWhatsapp, darFunciones, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

/**
 * Los avisos salen del número de cada gimnasio (diseño 2026-12-25, §6). Meta es el simulado. El
 * job recorre todos los gimnasios activos, así que cada prueba deja activos solo los suyos.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

const HOY = parsearFechaISO('2026-12-10') as FechaISO;
const HORA = 60;
/** Mediodía en Chile (horario de verano, UTC−3) del día HOY + dias, más `minutos`. */
const instante = (dias = 0, minutos = 0) =>
  new Date(Date.parse(`${sumarDias(HOY, dias)}T15:00:00Z`) + minutos * 60_000);

let g: GimnasioCompleto;
let canales: CanalesFake;
let whatsapp: ReturnType<typeof envioWhatsappDePrueba>;

async function nuevoGimnasio() {
  const creado = await crearGimnasioCompleto(migrador.prisma);
  // La membresía de la fábrica no genera avisos: cada prueba crea las suyas.
  await migrador.prisma.membresia.update({
    where: { id: creado.membresia.id },
    data: { estado: 'terminada' },
  });
  return creado;
}

beforeEach(async () => {
  await migrador.prisma.gimnasio.updateMany({ data: { activo: false } });
  g = await nuevoGimnasio();
  canales = canalesFake();
  whatsapp = envioWhatsappDePrueba();
});

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

interface Caso {
  dias?: number;
  aceptaWhatsapp?: boolean;
  correo?: boolean;
}

async function socio(caso: Caso = {}, gimnasio: GimnasioCompleto = g) {
  const creado = await crearSocio(migrador.prisma, gimnasio.gimnasio.id);
  const email = `socia.${creado.id}@example.com`;
  const acepta = caso.aceptaWhatsapp ?? true;
  const correo = caso.correo ?? false;
  await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      aceptaWhatsapp: acepta,
      aceptaWhatsappEn: acepta ? new Date() : null,
      aceptaCorreo: correo,
      aceptaCorreoEn: correo ? new Date() : null,
      email,
    },
  });
  const vencimiento = sumarDias(HOY, caso.dias ?? -1);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: gimnasio.gimnasio.id,
      socioId: creado.id,
      planId: gimnasio.plan.id,
      creadoPorId: gimnasio.admin.id,
      inicio: fechaADate(sumarDias(vencimiento, -30)),
      vencimiento: fechaADate(vencimiento),
    },
  });
  return { id: creado.id, email, membresia };
}

function ejecutar(ahora: Date = instante(), opciones: Partial<OpcionesJob> = {}) {
  return ejecutarRecordatorios({
    prisma: app.prisma,
    enlaces: ENLACES_PRUEBA,
    canales,
    whatsapp,
    ahora,
    reloj: () => ahora,
    bloquear: () => app.intentarBloqueo('prueba:whatsapp'),
    ...opciones,
  });
}

const filaDe = (membresia: { id: string }) =>
  migrador.prisma.recordatorio.findFirstOrThrow({ where: { membresiaId: membresia.id } });
const cuentaDe = (gimnasio: GimnasioCompleto = g) =>
  migrador.prisma.cuentaWhatsapp.findUniqueOrThrow({
    where: { gimnasioId: gimnasio.gimnasio.id },
  });
const porWhatsapp = () => whatsapp.proveedor.enviados;
const porCorreo = () => canales.correo.enviados.map((m) => m.destino);
/** Los correos a los administradores (sin plantilla). */
const alertas = () => canales.correo.correos;
const conProblema = (problema: string, gimnasio: GimnasioCompleto = g) =>
  migrador.prisma.cuentaWhatsapp.update({
    where: { gimnasioId: gimnasio.gimnasio.id },
    data: { problema, problemaDesde: instante() },
  });

describe('con qué número sale', () => {
  it('sale por WhatsApp con la clave, el número y el mensaje del gimnasio', async () => {
    const cuenta = await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio({ correo: true });

    const resultado = await ejecutar();

    const fila = await filaDe(membresia);
    expect(porWhatsapp()).toEqual([
      {
        token: cuenta.token,
        phoneNumberId: cuenta.phoneNumberId,
        destino: '+56912345678',
        mensaje: 'corexa_vencido_v1',
        variables: ['Socia', g.gimnasio.nombre, '09-12-2026'],
        referencia: fila.id,
        proveedorId: 'wamid.simulado-1',
      },
    ]);
    expect(porCorreo()).toEqual([]);
    expect(resultado.resumen).toMatchObject({ enviados: 1, enEspera: 0 });
    expect(fila).toMatchObject({
      canal: 'whatsapp',
      estado: 'enviado',
      intentos: 1,
      proveedorMensajeId: 'wamid.simulado-1',
    });
  });

  it('cada gimnasio usa su propio número y su propia clave', async () => {
    const otro = await nuevoGimnasio();
    const primera = await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const segunda = await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    await socio();
    await socio({}, otro);

    await ejecutar();

    expect(porWhatsapp().map((m) => [m.phoneNumberId, m.token])).toEqual([
      [primera.phoneNumberId, primera.token],
      [segunda.phoneNumberId, segunda.token],
    ]);
  });

  type Preparar = () => Promise<unknown>;
  const cambiarCuenta = (data: object) => () =>
    migrador.prisma.cuentaWhatsapp.update({ where: { gimnasioId: g.gimnasio.id }, data });
  const cambiarMensajes = (data: object) => () =>
    migrador.prisma.mensajeWhatsapp.updateMany({ where: { gimnasioId: g.gimnasio.id }, data });

  /** Lo que deja al gimnasio sin WhatsApp: quien solo lo aceptó queda omitido. */
  const noDisponible: [string, Preparar][] = [
    ['el plan no trae la función', () => darFunciones(migrador.prisma, g.gimnasio.id, [])],
    [
      'no hay cuenta',
      () => migrador.prisma.cuentaWhatsapp.delete({ where: { gimnasioId: g.gimnasio.id } }),
    ],
    ['está apagada', cambiarCuenta({ encendida: false })],
    ['está desconectada', cambiarCuenta({ encendida: false, desconectadaEn: instante() })],
  ];
  /** Encendida pero sin poder enviar ahora: quien solo aceptó WhatsApp espera. */
  const enPausa: [string, Preparar][] = [
    ['la cuenta tiene un problema', () => conProblema('pago')],
    ['el mensaje no está aprobado', cambiarMensajes({ estado: 'pendiente' })],
    ['Meta lo pasó a promoción', cambiarMensajes({ categoria: 'MARKETING' })],
  ];

  it.each([...noDisponible, ...enPausa])('si %s, sale por correo', async (_caso, preparar) => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await preparar();
    const { email, membresia } = await socio({ correo: true });

    await ejecutar();

    expect(porWhatsapp()).toEqual([]);
    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(membresia)).toMatchObject({ estado: 'enviado', canal: 'correo' });
  });

  it.each(noDisponible)('si %s y solo aceptó WhatsApp, queda omitido', async (_caso, preparar) => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await preparar();
    const { membresia } = await socio();

    await ejecutar();

    expect(await filaDe(membresia)).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'WhatsApp no configurado',
      intentos: 0,
    });
  });

  it.each(enPausa)('si %s y solo aceptó WhatsApp, espera', async (_caso, preparar) => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await preparar();
    const { membresia } = await socio();

    const resultado = await ejecutar();

    expect(porWhatsapp()).toEqual([]);
    expect(resultado.resumen).toMatchObject({ enEspera: 1, omitidos: 0, fallidos: 0, errores: 0 });
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'pendiente',
      canal: 'whatsapp',
      intentos: 0,
    });
  });

  it('el que esperaba a WhatsApp sale por correo si después lo acepta', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await conProblema('pago');
    const { id, membresia } = await socio();
    await ejecutar();
    const email = `espera.${id}@example.com`;
    await migrador.prisma.socio.update({
      where: { id },
      data: { email, aceptaCorreo: true, aceptaCorreoEn: new Date() },
    });

    await ejecutar();

    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(membresia)).toMatchObject({ estado: 'enviado', canal: 'correo' });
  });

  it('sin WhatsApp en la instalación, sale por correo', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email } = await socio({ correo: true });
    await ejecutar(instante(), { whatsapp: null });
    expect(porCorreo()).toEqual([email]);
  });

  // Sin celular no se puede aceptar WhatsApp: lo impide la base (`socios_whatsapp_check`).
  it('si el socio no aceptó WhatsApp, sale por correo', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email } = await socio({ aceptaWhatsapp: false, correo: true });
    await ejecutar();
    expect(porWhatsapp()).toEqual([]);
    expect(porCorreo()).toEqual([email]);
  });

  it('al encender no sale nada atrasado', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await cambiarCuenta({ encendida: false })();
    await socio();
    await ejecutar();

    await cambiarCuenta({ encendida: true })();
    await ejecutar(instante(0, HORA));

    expect(porWhatsapp()).toEqual([]);
  });

  it('bajar a Básico entre dos envíos corta el segundo', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await socio({ correo: true });
    await socio({ correo: true });
    const enviar = whatsapp.proveedor.enviar.bind(whatsapp.proveedor);
    vi.spyOn(whatsapp.proveedor, 'enviar').mockImplementation(async (...datos) => {
      await darFunciones(migrador.prisma, g.gimnasio.id, []);
      return enviar(...datos);
    });

    await ejecutar();

    expect(porWhatsapp()).toHaveLength(1);
    expect(porCorreo()).toHaveLength(1);
  });
});

describe('errores de Meta', () => {
  it('la tarjeta rechazada de un gimnasio no frena a los demás y avisa una sola vez', async () => {
    const otro = await nuevoGimnasio();
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const segunda = await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    const primero = await socio({ correo: true });
    const siguiente = await socio({ correo: true });
    await socio({}, otro);
    // Ni el soporte ni un administrador inactivo reciben el aviso.
    const superadmin = await crearUsuario(migrador.prisma, { gimnasioId: null, rol: 'superadmin' });
    const soporte = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    const inactivo = await crearUsuario(migrador.prisma, {
      gimnasioId: g.gimnasio.id,
      rol: 'admin',
    });
    await migrador.prisma.usuario.update({
      where: { id: soporte.id },
      data: { soporteDeId: superadmin.id },
    });
    await migrador.prisma.usuario.update({ where: { id: inactivo.id }, data: { activo: false } });
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enviados: 3, fallidos: 0, errores: 0 });
    expect(porCorreo().sort()).toEqual([primero.email, siguiente.email].sort());
    expect(porWhatsapp().map((m) => m.phoneNumberId)).toEqual([segunda.phoneNumberId]);
    expect(await cuentaDe()).toMatchObject({ problema: 'pago', problemaDesde: instante() });
    expect((await cuentaDe(otro)).problema).toBeNull();
    expect(alertas().map((c) => c.destino)).toEqual([g.admin.email]);
    const [alerta] = alertas();
    expect(alerta?.texto).toContain(TEXTO_PROBLEMA_WHATSAPP.pago);
    const todo = JSON.stringify(alertas());
    for (const dato of ['+56912345678', 'clave-ficticia', '131042']) {
      expect(todo).not.toContain(dato);
    }

    await socio({ correo: true });
    await ejecutar(instante(0, HORA));
    expect(alertas()).toHaveLength(1);
  });

  it('avisa una vez por problema: otro problema distinto vuelve a avisar', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const deps = { prisma: app.prisma, canales, appUrl: 'https://panel.example.com' };
    for (const [hora, problema] of (['pago', 'pago', 'clave', 'clave'] as const).entries()) {
      await anotarProblema(deps, g.gimnasio.id, problema, instante(0, hora * HORA));
    }
    expect(alertas()).toHaveLength(2);
    expect(await cuentaDe()).toMatchObject({
      problema: 'clave',
      problemaDesde: instante(0, 2 * HORA),
    });
  });

  it('si el correo al administrador falla o no está permitido, los avisos siguen', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email, membresia } = await socio({ correo: true });
    canales.correoPermitido = (destino) => destino !== g.admin.email;
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    await ejecutar();
    expect(alertas()).toEqual([]);
    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(membresia)).toMatchObject({ estado: 'enviado' });

    const otro = await nuevoGimnasio();
    await conectarWhatsapp(migrador.prisma, otro.gimnasio.id);
    await socio({ correo: true }, otro);
    vi.spyOn(canales.correo, 'enviarCorreo').mockRejectedValue(new Error('caído'));
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    const resultado = await ejecutar(instante(0, HORA));
    expect(resultado.resumen).toMatchObject({ enviados: 1, errores: 0 });
  });

  it('quien solo aceptó WhatsApp sale al resolverse el problema', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio();
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    await ejecutar();
    expect(await filaDe(membresia)).toMatchObject({ estado: 'pendiente', intentos: 0 });

    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { problema: null, problemaDesde: null },
    });
    await ejecutar(instante(1));

    expect(porWhatsapp()).toHaveLength(1);
    expect(await filaDe(membresia)).toMatchObject({ estado: 'enviado', intentos: 1 });
  });

  it('y no sale si mientras tanto dejó de corresponder', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await conProblema('pago');
    const { membresia } = await socio();
    await ejecutar();
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 30)) },
    });
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { problema: null, problemaDesde: null },
    });

    await ejecutar(instante(0, HORA));

    expect(porWhatsapp()).toEqual([]);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'omitido',
      motivoOmision: 'ya no corresponde',
    });
  });

  it('por ritmo espera WhatsApp sin gastar el intento, aunque acepte correo', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const primero = await socio({ correo: true });
    const siguiente = await socio({ correo: true });
    whatsapp.proveedor.fallarProximo({ estado: 429 });

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enviados: 1, enEspera: 1, fallidos: 0 });
    expect(porCorreo()).toEqual([]);
    const filas = await Promise.all([filaDe(primero.membresia), filaDe(siguiente.membresia)]);
    expect(filas.map((f) => [f.estado, f.intentos, f.canal]).sort()).toEqual([
      ['enviado', 1, 'whatsapp'],
      ['pendiente', 0, 'whatsapp'],
    ]);
    // Muchas veces seguidas tampoco lo agota.
    for (const hora of [1, 2, 3, 4]) {
      whatsapp.proveedor.fallarProximo({ codigo: 130429 });
      await ejecutar(instante(0, hora * HORA));
    }
    await ejecutar(instante(0, 5 * HORA));
    expect(porWhatsapp()).toHaveLength(2);
  });

  it.each([
    ['no se le puede entregar', { codigo: 131026 }],
    ['Meta rechaza la solicitud', { codigo: 100 }],
  ])('si %s: correo si lo aceptó; si no, fallido sin reintento', async (_caso, falla) => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const conCorreo = await socio({ correo: true });
    whatsapp.proveedor.fallarProximo(falla);
    await ejecutar();
    expect(porCorreo()).toEqual([conCorreo.email]);

    const solo = await socio();
    whatsapp.proveedor.fallarProximo(falla);
    await ejecutar(instante(0, HORA));
    expect(await filaDe(solo.membresia)).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      incierto: false,
      intentos: 1,
    });
    expect(await cuentaDe()).toMatchObject({ problema: null });
  });

  it('sin respuesta de Meta pasa a correo y queda la duda', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email, membresia } = await socio({ correo: true });
    whatsapp.proveedor.fallarProximo('sin_respuesta');

    await ejecutar();

    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'enviado',
      canal: 'correo',
      incierto: true,
    });
  });

  it('si el proveedor lanza un error, queda la duda y sin datos del socio', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { membresia } = await socio();
    vi.spyOn(whatsapp.proveedor, 'enviar').mockRejectedValue(new Error('para +56912345678'));

    await ejecutar();

    expect(await filaDe(membresia)).toMatchObject({
      estado: 'fallido',
      reintentable: false,
      incierto: true,
      error: 'WhatsApp no dio una respuesta clara',
    });
  });

  it('un mensaje pausado en Meta queda marcado y el aviso sigue por correo o espera', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const conCorreo = await socio({ correo: true });
    whatsapp.proveedor.fallarProximo({ codigo: 132015 });

    await ejecutar();

    expect(porCorreo()).toEqual([conCorreo.email]);
    const mensaje = await migrador.prisma.mensajeWhatsapp.findFirstOrThrow({
      where: { gimnasioId: g.gimnasio.id, nombre: 'corexa_vencido_v1' },
    });
    expect(mensaje.estado).toBe('pausado');
    expect((await cuentaDe()).problema).toBeNull();

    const solo = await socio();
    await ejecutar(instante(0, HORA));
    expect(await filaDe(solo.membresia)).toMatchObject({ estado: 'pendiente', intentos: 0 });
    // Los demás mensajes siguen saliendo por WhatsApp.
    await socio({ dias: 3 });
    await ejecutar(instante(0, 2 * HORA));
    expect(porWhatsapp().map((m) => m.mensaje)).toEqual(['corexa_por_vencer_v1']);
  });

  it('si la clave guardada no se puede descifrar, es un problema de la cuenta', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await migrador.prisma.cuentaWhatsapp.update({
      where: { gimnasioId: g.gimnasio.id },
      data: { tokenCifrado: 'esto-no-es-un-cifrado' },
    });
    const { email } = await socio({ correo: true });
    const solo = await socio();

    const resultado = await ejecutar();

    expect(resultado.resumen).toMatchObject({ enviados: 1, enEspera: 1, errores: 0 });
    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(solo.membresia)).toMatchObject({ estado: 'pendiente', intentos: 0 });
    expect(await cuentaDe()).toMatchObject({ problema: 'clave' });
    expect(alertas()).toHaveLength(1);
  });

  it('si la ventana cerró antes del respaldo, el correo sale mañana sin repetir WhatsApp', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email, membresia } = await socio({ correo: true });
    // 20:59 en Chile; la llamada "tarda" dos minutos y queda en duda.
    let momento = new Date('2026-12-10T23:59:00Z');
    const llamada = vi.spyOn(whatsapp.proveedor, 'enviar').mockImplementation(() => {
      momento = new Date(momento.getTime() + 2 * 60_000);
      return Promise.reject(new Error('sin respuesta'));
    });

    await ejecutar(momento, { reloj: () => momento });

    expect(porCorreo()).toEqual([]);
    expect(await filaDe(membresia)).toMatchObject({
      estado: 'pendiente',
      canal: 'correo',
      incierto: true,
      intentos: 0,
    });

    await ejecutar(instante(1));

    expect(llamada).toHaveBeenCalledTimes(1);
    expect(porCorreo()).toEqual([email]);
    expect(await filaDe(membresia)).toMatchObject({ estado: 'enviado', incierto: true });
  });
});

describe('tope de 200 socios en 24 horas', () => {
  /** `cuantos` socios a los que ya se les envió por WhatsApp en ese instante. */
  async function yaEnviados(cuantos: number, enviadoEn: Date) {
    const usados = Array.from({ length: cuantos }, (_, i) => ({
      id: randomUUID(),
      membresiaId: randomUUID(),
      rut: `${String(30_000_000 + i)}-${calcularDigitoVerificador(String(30_000_000 + i))}`,
    }));
    const gimnasioId = g.gimnasio.id;
    await migrador.prisma.socio.createMany({
      data: usados.map(({ id, rut }) => ({
        id,
        gimnasioId,
        rut,
        nombre: 'Socia',
        apellido: 'De Prueba',
      })),
    });
    await migrador.prisma.membresia.createMany({
      data: usados.map(({ id, membresiaId }) => ({
        id: membresiaId,
        gimnasioId,
        socioId: id,
        planId: g.plan.id,
        creadoPorId: g.admin.id,
        inicio: fechaADate(sumarDias(HOY, -30)),
        vencimiento: fechaADate(sumarDias(HOY, 60)),
        estado: 'terminada' as const,
      })),
    });
    await migrador.prisma.recordatorio.createMany({
      data: usados.map(({ membresiaId }) => ({
        gimnasioId,
        membresiaId,
        tipo: 'vencido' as const,
        canal: 'whatsapp' as const,
        estado: 'enviado' as const,
        numero: 1,
        fechaObjetivo: fechaADate(HOY),
        cicloVencimiento: fechaADate(HOY),
        claveIdempotencia: `tope:${membresiaId}`,
        enviadoEn,
        actualizadoEn: enviadoEn,
      })),
    });
    return usados;
  }

  it('el socio 201 sale por correo, o espera; uno que ya está entre los 200 sigue', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const anteriores = await yaEnviados(199, instante(0, -HORA));
    const doscientos = await socio({ correo: true });
    await ejecutar();
    expect(porWhatsapp()).toHaveLength(1);

    const conCorreo = await socio({ correo: true });
    const solo = await socio();
    const resultado = await ejecutar(instante(0, HORA));

    expect(anteriores).toHaveLength(199);
    expect(porWhatsapp()).toHaveLength(1);
    expect(porCorreo()).toEqual([conCorreo.email]);
    expect(resultado.resumen).toMatchObject({ enEspera: 1 });
    expect(await filaDe(solo.membresia)).toMatchObject({ estado: 'pendiente', intentos: 0 });

    // Otro aviso a quien ya estaba entre ellos.
    await migrador.prisma.membresia.update({
      where: { id: doscientos.membresia.id },
      data: { vencimiento: fechaADate(sumarDias(HOY, 4)) },
    });
    await ejecutar(instante(1, -2 * HORA));
    expect(porWhatsapp()).toHaveLength(2);

    // Pasadas las 24 horas, el que esperaba sale.
    await ejecutar(instante(1, 2 * HORA));
    expect((await filaDe(solo.membresia)).estado).toBe('enviado');
  });
});

describe('botón para pagar', () => {
  const APP_URL = 'https://panel.example.com';
  const pagos: NonNullable<OpcionesJob['pagos']> = {
    proveedor: new PagosFake(),
    config: { APP_URL, API_URL: APP_URL, MP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA },
  };
  const enlaceDe = (socioId: string) =>
    migrador.prisma.enlacePago.findFirst({ where: { socioId } });

  async function conCobro(aprobados?: readonly string[]) {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id, {
      funciones: ['whatsapp_automatico', 'cobro_en_linea'],
      ...(aprobados ? { aprobados } : {}),
    });
    await crearCuentaCobro(migrador.prisma, g.gimnasio.id, { encendido: true });
  }

  it('si el gimnasio cobra en línea, lleva el código del enlace del socio y no la URL', async () => {
    await conCobro();
    const { id, membresia } = await socio();
    const lineas: string[] = [];

    await ejecutar(instante(), { pagos, registrar: (e) => lineas.push(JSON.stringify(e)) });

    const codigo = (await enlaceDe(id))?.codigo;
    expect(porWhatsapp()).toMatchObject([
      { mensaje: 'corexa_vencido_pago_v1', codigoPago: codigo },
    ]);
    const guardado = lineas.join('\n') + JSON.stringify(await filaDe(membresia));
    expect(guardado).not.toContain(codigo);
  });

  it('sin la versión con botón aprobada, sale la simple y no se crea un enlace', async () => {
    await conCobro(['corexa_vencido_v1']);
    const { id } = await socio();
    await ejecutar(instante(), { pagos });
    expect(porWhatsapp()).toMatchObject([{ mensaje: 'corexa_vencido_v1' }]);
    expect(porWhatsapp()[0]).not.toHaveProperty('codigoPago');
    expect(await enlaceDe(id)).toBeNull();
  });

  it('sin cobro en línea, sale sin botón', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    await socio();
    await ejecutar(instante(), { pagos });
    expect(porWhatsapp()).toMatchObject([{ mensaje: 'corexa_vencido_v1' }]);
  });
});

describe('registros', () => {
  it('no llevan teléfonos, claves ni textos', async () => {
    await conectarWhatsapp(migrador.prisma, g.gimnasio.id);
    const { email } = await socio({ correo: true });
    await socio();
    whatsapp.proveedor.fallarProximo({ codigo: 131042 });
    const lineas: string[] = [];

    await ejecutar(instante(), { registrar: (e) => lineas.push(JSON.stringify(e)) });

    const guardado = [
      lineas.join('\n'),
      JSON.stringify(await migrador.prisma.ejecucionJob.findMany()),
      JSON.stringify(
        await migrador.prisma.auditoria.findMany({ where: { gimnasioId: g.gimnasio.id } }),
      ),
    ].join('\n');
    for (const dato of ['+56912345678', 'clave-ficticia', email, 'ignora este mensaje']) {
      expect(guardado).not.toContain(dato);
    }
  });
});
