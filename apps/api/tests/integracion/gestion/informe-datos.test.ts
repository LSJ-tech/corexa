import {
  fechaADate,
  formatearRut,
  hoyEnChile,
  sumarDias,
  type FechaISO,
  type MedioPago,
} from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { resumenDashboard } from '../../../src/modules/dashboard/consultas.js';
import { datosDelInforme } from '../../../src/modules/exportaciones/informe-datos.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasio, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

/** Un "hoy" fijo (31 de mayo, contra un abril de 30 días) para lo que depende del mes. */
const AHORA = new Date('2026-05-31T16:00:00Z');

async function gimnasioDePrueba() {
  const gimnasio = await crearGimnasio(migrador.prisma);
  const admin = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'admin' });
  return { gimnasio, admin };
}

type Gimnasio = Awaited<ReturnType<typeof gimnasioDePrueba>>;

function plan(g: Gimnasio, nombre: string, precio = 20_000) {
  return migrador.prisma.plan.create({
    data: { gimnasioId: g.gimnasio.id, nombre, precio, duracionDias: 30 },
  });
}

async function socio(
  g: Gimnasio,
  planId: string,
  opciones: {
    nombre?: string;
    apellido?: string;
    diasParaVencer?: number;
    precioEspecial?: number;
    fechaIngreso?: string;
    email?: string;
    fechaNacimiento?: string;
    activo?: boolean;
  } = {},
) {
  const creado = await crearSocio(migrador.prisma, g.gimnasio.id);
  const actualizado = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: {
      ...(opciones.nombre === undefined ? {} : { nombre: opciones.nombre }),
      ...(opciones.apellido === undefined ? {} : { apellido: opciones.apellido }),
      ...(opciones.email === undefined ? {} : { email: opciones.email }),
      ...(opciones.fechaNacimiento === undefined
        ? {}
        : { fechaNacimiento: fechaADate(opciones.fechaNacimiento as FechaISO) }),
      ...(opciones.fechaIngreso === undefined
        ? {}
        : { fechaIngreso: fechaADate(opciones.fechaIngreso as FechaISO) }),
      activo: opciones.activo ?? true,
      creadoEn: new Date('2025-01-01T15:00:00Z'),
    },
  });
  const vencimiento = sumarDias(hoyEnChile(), opciones.diasParaVencer ?? 20);
  const membresia = await migrador.prisma.membresia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId: creado.id,
      planId,
      creadoPorId: g.admin.id,
      // Antiguo y fijo: "dejó de venir" no cuenta antes del inicio de la membresía.
      inicio: fechaADate('2025-01-01' as FechaISO),
      vencimiento: fechaADate(vencimiento),
      precioEspecial: opciones.precioEspecial ?? null,
      motivoPrecioEspecial: opciones.precioEspecial === undefined ? null : 'convenio de prueba',
    },
  });
  return { socio: actualizado, membresia };
}

async function pago(
  g: Gimnasio,
  membresiaId: string,
  fecha: string,
  monto: number,
  opciones: {
    medio?: MedioPago;
    anulado?: boolean;
    enLinea?: boolean;
    referencia?: string;
  } = {},
) {
  await migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId,
      registradoPorId: opciones.enLinea === true ? null : g.admin.id,
      monto,
      medio: opciones.medio ?? 'efectivo',
      referencia: opciones.referencia ?? null,
      fechaPago: fechaADate(fecha as FechaISO),
      vencimientoAnterior: fechaADate(hoyEnChile()),
      vencimientoNuevo: fechaADate(sumarDias(hoyEnChile(), 30)),
      ...(opciones.anulado === true
        ? {
            anulado: true,
            anuladoEn: new Date(),
            anuladoPorId: g.admin.id,
            motivoAnulacion: 'cobro repetido',
          }
        : {}),
    },
  });
}

function ingreso(g: Gimnasio, socioId: string, fecha: string, anulada = false) {
  return migrador.prisma.asistencia.create({
    data: {
      gimnasioId: g.gimnasio.id,
      socioId,
      registradoEn: new Date(`${fecha}T15:00:00Z`),
      fecha: fechaADate(fecha as FechaISO),
      origen: 'recepcion',
      registradoPorId: g.admin.id,
      estadoCobranza: 'al_dia',
      ...(anulada
        ? { anuladaEn: new Date(), anuladaPorId: g.admin.id, motivoAnulacion: 'error de prueba' }
        : {}),
    },
  });
}

const informe = (g: Gimnasio, mes: string, ahora = AHORA) =>
  enContexto(bdApp.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
    datosDelInforme(tx, { gimnasioId: g.gimnasio.id, mes, ahora }),
  );

const dashboard = (g: Gimnasio) =>
  enContexto(bdApp.prisma, contextoDe(g.admin.id, g.gimnasio.id), (tx) =>
    resumenDashboard(tx, { conFinanzas: true }),
  );

/** Un gimnasio con un socio y su plan, para las pruebas que solo necesitan pagos. */
async function conUnSocio() {
  const g = await gimnasioDePrueba();
  const mensual = await plan(g, 'Mensual');
  const uno = await socio(g, mensual.id);
  const cobrar = (fecha: string, monto: number, opciones?: Parameters<typeof pago>[4]) =>
    pago(g, uno.membresia.id, fecha, monto, opciones);
  return { g, mensual, uno, cobrar };
}

describe('datos del informe del mes', () => {
  it('toma el primer y el último día del mes, y compara un mes cerrado con el anterior completo', async () => {
    const { g, cobrar } = await conUnSocio();
    await cobrar('2026-02-01', 1_000);
    await cobrar('2026-02-28', 2_000);
    await cobrar('2026-03-01', 10_000);
    await cobrar('2026-03-31', 5_000);
    await cobrar('2026-04-01', 7_000);

    const datos = await informe(g, '2026-03');

    expect(datos).toMatchObject({
      gimnasio: g.gimnasio.nombre,
      mes: '2026-03-01',
      desde: '2026-03-01',
      hasta: '2026-03-31',
      hoy: '2026-05-31',
      enCurso: false,
      cobrado: { monto: 15_000, pagos: 2, anulados: 0, anterior: 3_000, variacion: 400 },
    });
    expect(datos.pagos.map((p) => p.monto)).toEqual([10_000, 5_000]);
    expect(datos.porMes).toEqual([
      { mes: '2025-10-01', monto: 0 },
      { mes: '2025-11-01', monto: 0 },
      { mes: '2025-12-01', monto: 0 },
      { mes: '2026-01-01', monto: 0 },
      { mes: '2026-02-01', monto: 3_000 },
      { mes: '2026-03-01', monto: 15_000 },
    ]);
  });

  it('en el mes en curso compara los mismos días del anterior, con el 31 contra un mes de 30', async () => {
    const { g, cobrar } = await conUnSocio();
    await cobrar('2026-03-31', 90_000);
    await cobrar('2026-04-01', 4_000);
    await cobrar('2026-04-15', 1_000);
    await cobrar('2026-04-16', 2_000);
    await cobrar('2026-04-30', 3_000);
    await cobrar('2026-05-15', 20_000);
    await cobrar('2026-05-16', 500);

    const fin = await informe(g, '2026-05');
    expect(fin).toMatchObject({ hasta: '2026-05-31', enCurso: true });
    expect(fin.cobrado).toMatchObject({ monto: 20_500, anterior: 10_000, variacion: 105 });

    const mitad = await informe(g, '2026-05', new Date('2026-05-15T16:00:00Z'));
    expect(mitad).toMatchObject({ hasta: '2026-05-15', hoy: '2026-05-15', enCurso: true });
    expect(mitad.cobrado).toMatchObject({ monto: 20_000, anterior: 5_000, variacion: 300 });
    expect(mitad.pagos).toHaveLength(1);
    expect(mitad.porMes.at(-1)).toEqual({ mes: '2026-05-01', monto: 20_000 });
  });

  it('un anulado no suma y se cuenta aparte; los medios y el texto de cada pago', async () => {
    const { g, uno, cobrar } = await conUnSocio();
    await cobrar('2026-03-02', 8_000, { medio: 'link', enLinea: true, referencia: 'OP-1' });
    await cobrar('2026-03-03', 9_000, { medio: 'tarjeta' });
    await cobrar('2026-03-04', 99_000, { medio: 'transferencia', anulado: true });

    const datos = await informe(g, '2026-03');

    expect(datos.cobrado).toMatchObject({ monto: 17_000, pagos: 2, anulados: 1 });
    expect(datos.porMedio).toEqual([
      { medio: 'Tarjeta', monto: 9_000 },
      { medio: 'Link de pago', monto: 8_000 },
    ]);
    expect(datos.porPlan).toEqual([{ plan: 'Mensual', pagos: 2, monto: 17_000 }]);
    expect(datos.porMes.at(-1)?.monto).toBe(17_000);
    expect(datos.pagos).toHaveLength(3);
    expect(datos.pagos[0]).toEqual({
      fecha: fechaADate('2026-03-02' as FechaISO),
      nombre: uno.socio.nombre,
      apellido: uno.socio.apellido,
      plan: 'Mensual',
      medio: 'Link de pago',
      referencia: 'OP-1',
      registradoPor: 'Pago en línea',
      monto: 8_000,
      anulado: false,
      motivoAnulacion: null,
    });
    expect(datos.pagos[2]).toMatchObject({
      registradoPor: 'Usuario de prueba',
      medio: 'Transferencia',
      monto: 99_000,
      anulado: true,
      motivoAnulacion: 'cobro repetido',
    });
  });

  it('no mezcla dos planes que se ven con el mismo nombre', async () => {
    const g = await gimnasioDePrueba();
    // La base no admite dos nombres idénticos: con un espacio al final se ven iguales.
    for (const [nombre, monto] of [
      ['Mensual', 10_000],
      ['Mensual ', 30_000],
    ] as const) {
      const creado = await plan(g, nombre);
      const { membresia } = await socio(g, creado.id);
      await pago(g, membresia.id, '2026-03-10', monto);
    }

    const { porPlan } = await informe(g, '2026-03');

    expect(porPlan).toEqual([
      { plan: 'Mensual ', pagos: 1, monto: 30_000 },
      { plan: 'Mensual', pagos: 1, monto: 10_000 },
    ]);
  });

  it('sin pagos deja ceros, variación nula y asistencia nula', async () => {
    const g = await gimnasioDePrueba();

    const datos = await informe(g, '2026-03');

    expect(datos.cobrado).toEqual({
      monto: 0,
      pagos: 0,
      anulados: 0,
      anterior: 0,
      variacion: null,
    });
    expect(datos.porMes).toHaveLength(6);
    expect(datos.porMes.every((m) => m.monto === 0)).toBe(true);
    expect(datos).toMatchObject({ porMedio: [], porPlan: [], pagos: [], porCobrar: [] });
    expect(datos.socios).toEqual({
      activos: 0,
      alDia: 0,
      porVencer: 0,
      vencidos: 0,
      morosos: 0,
      nuevos: 0,
    });
    expect(datos.asistencia).toBeNull();
  });

  it('cuenta los socios a hoy y los nuevos según su fecha de ingreso', async () => {
    const g = await gimnasioDePrueba();
    const mensual = await plan(g, 'Mensual');
    await socio(g, mensual.id, { fechaIngreso: '2026-02-28' });
    await socio(g, mensual.id, { fechaIngreso: '2026-03-01' });
    await socio(g, mensual.id, { fechaIngreso: '2026-03-31', diasParaVencer: -2 });
    await socio(g, mensual.id, { fechaIngreso: '2026-04-01', diasParaVencer: -40 });
    await socio(g, mensual.id, { diasParaVencer: 2 });

    const { socios } = await informe(g, '2026-03');

    expect(socios).toEqual({
      activos: 5,
      alDia: 2,
      porVencer: 1,
      vencidos: 1,
      morosos: 1,
      nuevos: 2,
    });
  });

  it('por cobrar: vencidos y morosos del más antiguo al más reciente, igual que el Dashboard', async () => {
    const g = await gimnasioDePrueba();
    const mensual = await plan(g, 'Mensual', 20_000);
    // Por meses: es el tipo de plan que acumula cuotas atrasadas.
    await migrador.prisma.plan.update({ where: { id: mensual.id }, data: { duracionMeses: 1 } });
    const crear = (apellido: string, diasParaVencer: number, precioEspecial?: number) =>
      socio(g, mensual.id, {
        apellido,
        diasParaVencer,
        ...(precioEspecial === undefined ? {} : { precioEspecial }),
      });
    await crear('Vencido', -2, 15_000);
    await crear('Moroso', -70, 15_000);
    await crear('Zeta', -10);
    await crear('Alfa', -10);
    await crear('Por Vencer', 2);
    await crear('Al Día', 20);
    await socio(g, mensual.id, { apellido: 'Inactivo', diasParaVencer: -70, activo: false });

    const { porCobrar } = await informe(g, '2026-03');
    const { renovacionesPendientes } = await dashboard(g);

    expect(porCobrar.map((p) => p.apellido)).toEqual(['Moroso', 'Alfa', 'Zeta', 'Vencido']);
    expect(porCobrar[0]).toMatchObject({
      nombre: 'Socia',
      telefono: '+56912345678',
      plan: 'Mensual',
      estado: 'moroso',
      vencimiento: fechaADate(sumarDias(hoyEnChile(), -70)),
      diasAtraso: 70,
    });
    // Un moroso pierde el precio especial: cada cuota cuesta el precio del plan.
    const moroso = porCobrar[0];
    expect(moroso?.meses).toBeGreaterThan(1);
    expect(moroso?.total).toBe((moroso?.meses ?? 0) * 20_000);
    expect(porCobrar.at(-1)).toMatchObject({ estado: 'vencido', total: 15_000, diasAtraso: 2 });
    const suma = porCobrar.reduce((total, p) => total + p.total, 0);
    expect(suma).toBe(renovacionesPendientes.monto);
    expect(porCobrar).toHaveLength(renovacionesPendientes.socios);
  });

  it('la asistencia es nula si no hay ingresos hasta el fin del mes elegido', async () => {
    const { g, uno } = await conUnSocio();
    await ingreso(g, uno.socio.id, '2026-04-01');
    await ingreso(g, uno.socio.id, '2026-03-10', true);

    expect((await informe(g, '2026-03')).asistencia).toBeNull();

    const abril = (await informe(g, '2026-04')).asistencia;
    expect(abril?.porDia).toHaveLength(30);
    expect(abril?.porDia[0]).toEqual({ fecha: '2026-04-01', ingresos: 1 });
    expect(abril?.porHora).toHaveLength(24);
    expect(abril?.sinVenir.map((s) => s.socioId)).toEqual([uno.socio.id]);

    // Con ingresos anteriores, un mes sin ninguno trae la hoja en cero.
    const mayo = (await informe(g, '2026-05')).asistencia;
    expect(mayo?.porDia.every((d) => d.ingresos === 0)).toBe(true);
    expect(Object.keys(mayo ?? {})).toEqual(['porDia', 'porHora', 'sinVenir', 'porPlan']);
    // Ese ingreso no tiene membresía: cuenta en "Sin plan", y quien vino no figura como ausente.
    expect(abril?.porPlan).toMatchObject([
      { plan: 'Mensual', ingresos: 0, noVinieron: 0 },
      { plan: 'Sin plan', ingresos: 1, noVinieron: null },
    ]);
    // Sin ingresos en mayo, el plan que alguien tiene hoy igual aparece.
    expect(mayo?.porPlan).toMatchObject([{ plan: 'Mensual', ingresos: 0, noVinieron: 1 }]);
  });

  it('no trae nada de otro gimnasio', async () => {
    const propio = await conUnSocio();
    const ajeno = await gimnasioDePrueba();
    const planAjeno = await plan(ajeno, 'Plan ajeno', 50_000);
    const deAjeno = await socio(ajeno, planAjeno.id, {
      apellido: 'Apellido Ajeno',
      diasParaVencer: -40,
      fechaIngreso: '2026-03-05',
    });
    await pago(ajeno, deAjeno.membresia.id, '2026-03-05', 77_000);
    await pago(ajeno, deAjeno.membresia.id, '2026-02-05', 66_000);
    await ingreso(ajeno, deAjeno.socio.id, '2026-03-05');
    await propio.cobrar('2026-03-05', 1_000);

    const datos = await informe(propio.g, '2026-03');

    expect(datos.gimnasio).toBe(propio.g.gimnasio.nombre);
    expect(datos.cobrado).toMatchObject({ monto: 1_000, pagos: 1, anterior: 0 });
    expect(datos.porMes.map((m) => m.monto)).toEqual([0, 0, 0, 0, 0, 1_000]);
    expect(datos.porPlan).toEqual([{ plan: 'Mensual', pagos: 1, monto: 1_000 }]);
    expect(datos.socios).toMatchObject({ activos: 1, morosos: 0, nuevos: 0 });
    expect(datos.porCobrar).toEqual([]);
    expect(datos.asistencia).toBeNull();
    expect(JSON.stringify(datos)).not.toContain('Ajeno');
  });

  it('no trae el RUT, el correo ni la fecha de nacimiento de nadie', async () => {
    const g = await gimnasioDePrueba();
    const mensual = await plan(g, 'Mensual');
    const privado = await socio(g, mensual.id, {
      diasParaVencer: -40,
      email: 'privada-informe@example.com',
      fechaNacimiento: '1990-07-23',
    });
    await pago(g, privado.membresia.id, '2026-03-05', 1_000);
    await ingreso(g, privado.socio.id, '2026-03-05');

    const datos = await informe(g, '2026-03');

    // Aparece en las tres partes que nombran personas.
    expect(datos.pagos).toHaveLength(1);
    expect(datos.porCobrar).toHaveLength(1);
    expect(datos.asistencia?.sinVenir).toHaveLength(1);
    const json = JSON.stringify(datos);
    const rut = privado.socio.rut;
    for (const prohibido of [rut, formatearRut(rut), 'privada-informe@example.com', '1990-07-23']) {
      expect(json).not.toContain(prohibido);
    }
  });

  it('trae los vencimientos cambiados en el mes, en hora de Chile y solo del gimnasio', async () => {
    const { g, uno } = await conUnSocio();
    const ajeno = await conUnSocio();
    const staff = await crearUsuario(migrador.prisma, { gimnasioId: g.gimnasio.id, rol: 'staff' });
    const cambiar = (
      de: { g: Gimnasio; uno: typeof uno },
      creadoEn: string,
      datos: { tipo: string; solicitadoPorId?: string; motivo: string },
    ) =>
      migrador.prisma.ajusteVencimiento.create({
        data: {
          gimnasioId: de.g.gimnasio.id,
          membresiaId: de.uno.membresia.id,
          vencimientoAnterior: fechaADate('2026-02-28' as FechaISO),
          vencimientoNuevo: fechaADate('2026-03-31' as FechaISO),
          desde: fechaADate('2026-02-28' as FechaISO),
          hasta: fechaADate('2026-03-31' as FechaISO),
          ingresos: 1,
          registradoPorId: de.g.admin.id,
          creadoEn: new Date(creadoEn),
          ...datos,
        },
      });
    // Chile está a UTC−3 en marzo: las 23:30 del 31 ya son el 1 de abril en UTC.
    await cambiar({ g, uno }, '2026-04-01T02:30:00Z', { tipo: 'reactivacion', motivo: 'último' });
    await cambiar({ g, uno }, '2026-03-01T03:00:00Z', {
      tipo: 'meses_no_cobrados',
      motivo: 'primero',
      solicitadoPorId: staff.id,
    });
    await cambiar({ g, uno }, '2026-03-01T02:59:00Z', { tipo: 'correccion', motivo: 'febrero' });
    await cambiar({ g, uno }, '2026-04-01T03:00:00Z', { tipo: 'correccion', motivo: 'abril' });
    await cambiar(ajeno, '2026-03-10T15:00:00Z', { tipo: 'correccion', motivo: 'ajeno' });

    const { vencimientos } = await informe(g, '2026-03');

    expect(vencimientos).toEqual([
      {
        fecha: fechaADate('2026-03-01' as FechaISO),
        nombre: uno.socio.nombre,
        apellido: uno.socio.apellido,
        tipo: 'meses_no_cobrados',
        anterior: fechaADate('2026-02-28' as FechaISO),
        nuevo: fechaADate('2026-03-31' as FechaISO),
        dias: 31,
        desde: fechaADate('2026-02-28' as FechaISO),
        hasta: fechaADate('2026-03-31' as FechaISO),
        ingresos: 1,
        motivo: 'primero',
        solicitadoPor: staff.nombre,
        registradoPor: g.admin.nombre,
      },
      expect.objectContaining({
        fecha: fechaADate('2026-03-31' as FechaISO),
        tipo: 'reactivacion',
        motivo: 'último',
        solicitadoPor: null,
      }),
    ]);
  });
});
