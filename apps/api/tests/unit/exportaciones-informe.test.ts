import { fechaADate, type FechaISO } from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';
import type { DatosInforme } from '../../src/modules/exportaciones/informe-datos.js';
import { libroDelInforme } from '../../src/modules/exportaciones/informe.js';
import { partesDelZip } from '../apoyo/zip.js';

const dia = (fecha: string) => fechaADate(fecha as FechaISO);
const porHora = (ingresos: Record<number, number>) =>
  Array.from({ length: 24 }, (_, hora) => ({ hora, promedio: ingresos[hora] ?? 0 }));

/** Diciembre de 2026 cerrado, visto en enero. Datos ficticios. */
function datos(cambios: Partial<DatosInforme> = {}): DatosInforme {
  return {
    gimnasio: 'Gimnasio de Prueba',
    mes: '2026-12-01' as FechaISO,
    desde: '2026-12-01' as FechaISO,
    hasta: '2026-12-31' as FechaISO,
    hoy: '2027-01-05' as FechaISO,
    enCurso: false,
    cobrado: { monto: 55_000, pagos: 2, anulados: 1, anterior: 49_420, variacion: 11.3 },
    porMes: ['07', '08', '09', '10', '11', '12'].map((mes, i) => ({
      mes: `2026-${mes}-01` as FechaISO,
      monto: i * 11_000,
    })),
    porMedio: [
      { medio: 'Efectivo', monto: 30_000 },
      { medio: 'Tarjeta', monto: 25_000 },
    ],
    porPlan: [{ plan: 'Mensual', pagos: 2, monto: 55_000 }],
    socios: { activos: 134, alDia: 120, porVencer: 14, vencidos: 5, morosos: 3, nuevos: 7 },
    pagos: [
      pago({ monto: 30_000 }),
      pago({ monto: 25_000, medio: 'Tarjeta', referencia: 'OP-9' }),
      pago({ monto: 99_000, anulado: true, motivoAnulacion: 'cobro repetido' }),
    ],
    porCobrar: [
      deudor({ apellido: 'Uno', total: 40_000, estado: 'moroso', diasAtraso: 70, meses: 2 }),
      deudor({ apellido: 'Dos', total: 15_000, telefono: null }),
    ],
    vencimientos: [
      cambio({}),
      cambio({
        tipo: 'correccion',
        nuevo: dia('2026-11-20'),
        dias: -10,
        desde: null,
        hasta: null,
        ingresos: 0,
        solicitadoPor: null,
      }),
    ],
    asistencia: {
      porDia: [
        { fecha: '2026-12-01', ingresos: 30 },
        { fecha: '2026-12-02', ingresos: 0 },
        { fecha: '2026-12-03', ingresos: 53 },
      ],
      porHora: porHora({ 7: 2.5, 9: 4, 20: 10.5 }),
      sinVenir: [
        { socioId: 'a', nombre: 'Ana', apellido: 'Ficticia', ultima: '2026-12-01' },
        { socioId: 'b', nombre: 'Beto', apellido: 'Inventado', ultima: null },
      ],
      porPlan: [
        filaDePlan('Plan Completo', 80, 12, 6.7, 3),
        filaDePlan('Plan Sin Uso', 0, 0, 0, 2),
        filaDePlan('Sin plan', 3, 3, 1, null),
      ],
    },
    ...cambios,
  };
}

function filaDePlan(
  plan: string,
  ingresos: number,
  personas: number,
  visitasPorPersona: number,
  noVinieron: number | null,
) {
  const planId = noVinieron === null ? null : plan;
  return { planId, plan, ingresos, personas, visitasPorPersona, noVinieron };
}

function pago(cambios: Partial<DatosInforme['pagos'][number]>): DatosInforme['pagos'][number] {
  return {
    fecha: dia('2026-12-02'),
    nombre: 'Socia',
    apellido: 'De Prueba',
    plan: 'Mensual',
    medio: 'Efectivo',
    referencia: null,
    registradoPor: 'Usuario de prueba',
    monto: 1_000,
    anulado: false,
    motivoAnulacion: null,
    ...cambios,
  };
}

function deudor(
  cambios: Partial<DatosInforme['porCobrar'][number]>,
): DatosInforme['porCobrar'][number] {
  return {
    nombre: 'Socio',
    apellido: 'Deudor',
    telefono: '+56912345678',
    plan: 'Mensual',
    estado: 'vencido',
    vencimiento: dia('2026-12-20'),
    diasAtraso: 10,
    meses: 1,
    total: 1_000,
    ...cambios,
  };
}

function cambio(
  cambios: Partial<DatosInforme['vencimientos'][number]>,
): DatosInforme['vencimientos'][number] {
  return {
    fecha: dia('2026-12-30'),
    nombre: 'Socia',
    apellido: 'De Prueba',
    tipo: 'meses_no_cobrados',
    anterior: dia('2026-11-30'),
    nuevo: dia('2026-12-30'),
    dias: 30,
    desde: dia('2026-11-30'),
    hasta: dia('2026-12-30'),
    ingresos: 2,
    motivo: 'Avisó que no vendría',
    solicitadoPor: 'Recepción de prueba',
    registradoPor: 'Dueño de prueba',
    ...cambios,
  };
}

const SIN_PAGOS: Partial<DatosInforme> = {
  cobrado: { monto: 0, pagos: 0, anulados: 0, anterior: 0, variacion: null },
  porMedio: [],
  porPlan: [],
  pagos: [],
};

async function leer(informe: DatosInforme) {
  const libro = await libroDelInforme(informe);
  const hojas = await readXlsxFile(libro);
  const hoja = (nombre: string) => hojas.find((h) => h.sheet === nombre)?.data ?? [];
  const partes = partesDelZip(libro);
  const graficos = [...partes]
    .filter(([nombre]) => nombre.startsWith('xl/charts/'))
    .map(([, xml]) => xml);
  return { nombres: hojas.map((h) => h.sheet), hoja, graficos, partes };
}

/** Todo el texto y los números de una hoja, en orden de lectura. */
const celdas = (filas: readonly (readonly unknown[])[]) => filas.flat().filter((v) => v !== null);

/** Lo que sigue a `titulo` en la fila del número y en la de la nota. */
function tarjeta(filas: readonly (readonly unknown[])[], titulo: string) {
  const fila = filas.findIndex((f) => f.includes(titulo));
  const columna = filas[fila]?.indexOf(titulo) ?? -1;
  return [filas[fila + 1]?.[columna] ?? null, filas[fila + 2]?.[columna] ?? null];
}

const sinEntidades = (texto: string) =>
  texto
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

const tituloDe = (xml: string) => sinEntidades(/<a:t>([^<]*)<\/a:t>/.exec(xml)?.[1] ?? '');

/** Rango y caché de las etiquetas (`cat`) o de los valores (`val`) de un gráfico. */
function serie(xml: string, parte: 'cat' | 'val') {
  const trozo = new RegExp(`<c:${parte}>.*?</c:${parte}>`).exec(xml)?.[0] ?? '';
  const rango = /<c:f>([^<]*)<\/c:f>/.exec(trozo)?.[1] ?? '';
  const cache = [...trozo.matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => sinEntidades(m[1] ?? ''));
  return { rango: sinEntidades(rango), cache };
}

const texto = (valor: unknown): string =>
  typeof valor === 'string' || typeof valor === 'number' ? String(valor) : '';

function celdasDelRango(filas: readonly (readonly unknown[])[], rango: string): string[] {
  const partes = /^'Resumen'!\$([A-H])\$(\d+):\$([A-H])\$(\d+)$/.exec(rango);
  expect(partes, rango).not.toBeNull();
  const [, columna = '', desde = '', otra, hasta = ''] = partes ?? [];
  expect(otra).toBe(columna);
  return filas
    .slice(Number(desde) - 1, Number(hasta))
    .map((fila) => texto(fila[columna.charCodeAt(0) - 65]));
}

describe('informe del mes', () => {
  it('trae las cinco hojas, y sin asistencia solo cuatro y dos tarjetas menos', async () => {
    const completo = await leer(datos());
    expect(completo.nombres).toEqual([
      'Resumen',
      'Pagos',
      'Por cobrar',
      'Vencimientos cambiados',
      'Asistencia',
    ]);

    const sin = await leer(datos({ asistencia: null }));
    expect(sin.nombres).toEqual(['Resumen', 'Pagos', 'Por cobrar', 'Vencimientos cambiados']);
    const textos = celdas(sin.hoja('Resumen'));
    expect(textos).not.toContain('Ingresos al gimnasio');
    expect(textos).not.toContain('Dejaron de venir');
    expect(textos).not.toContain('Ingresos por hora');
    expect(sin.graficos).toHaveLength(3);
  });

  it('encabeza con el gimnasio, el mes y de qué día son los socios y la deuda', async () => {
    const cerrado = (await leer(datos())).hoja('Resumen');
    expect(cerrado[0]?.[0]).toBe('Gimnasio de Prueba');
    expect(cerrado[1]?.[0]).toBe('Informe de diciembre de 2026');
    expect(cerrado[2]?.[0]).toBe(
      'Pagos y asistencia son del mes elegido. Socios activos, morosos y deuda son de hoy, ' +
        '05-01-2027: COREXA no guarda cómo estaban en meses anteriores.',
    );

    const enCurso = async (hasta: string) =>
      (await leer(datos({ enCurso: true, hasta: hasta as FechaISO }))).hoja('Resumen')[1]?.[0];
    expect(await enCurso('2026-12-29')).toBe(
      'Informe de diciembre de 2026, del 1 al 29 (mes en curso)',
    );
    expect(await enCurso('2026-12-01')).toBe(
      'Informe de diciembre de 2026, solo el día 1 (mes en curso)',
    );
  });

  it('muestra las tarjetas con sus números y notas', async () => {
    const resumen = (await leer(datos())).hoja('Resumen');

    expect(tarjeta(resumen, 'Cobrado en el mes')).toEqual([55_000, '+11,3 % que noviembre']);
    expect(tarjeta(resumen, 'Pagos recibidos')).toEqual([2, '1 anulado, no suma']);
    expect(tarjeta(resumen, 'Por cobrar hoy')).toEqual([55_000, '2 socios deben']);
    expect(tarjeta(resumen, 'Socios nuevos')).toEqual([7, 'Ingresaron en el mes']);
    expect(tarjeta(resumen, 'Socios activos hoy')).toEqual([134, '120 al día y 14 por vencer']);
    expect(tarjeta(resumen, 'Socios morosos hoy')).toEqual([3, 'Además, 5 vencidos']);
    expect(tarjeta(resumen, 'Ingresos al gimnasio')).toEqual([83, '42 por día en promedio']);
    expect(tarjeta(resumen, 'Dejaron de venir')).toEqual([2, '15 días o más sin entrar']);
  });

  it('las notas en singular y las que no van', async () => {
    const resumen = (
      await leer(
        datos({
          cobrado: { monto: 1_000, pagos: 1, anulados: 0, anterior: 1_000, variacion: 0 },
          porCobrar: [deudor({})],
          socios: { activos: 1, alDia: 0, porVencer: 0, vencidos: 1, morosos: 0, nuevos: 0 },
          asistencia: { porDia: [], porHora: porHora({}), sinVenir: [], porPlan: [] },
        }),
      )
    ).hoja('Resumen');

    expect(tarjeta(resumen, 'Cobrado en el mes')[1]).toBe('Igual que noviembre');
    expect(tarjeta(resumen, 'Pagos recibidos')).toEqual([1, null]);
    expect(tarjeta(resumen, 'Por cobrar hoy')[1]).toBe('1 socio debe');
    expect(tarjeta(resumen, 'Socios morosos hoy')[1]).toBe('Además, 1 vencido');
    expect(tarjeta(resumen, 'Ingresos al gimnasio')).toEqual([0, null]);
  });

  it.each([
    [false, -5, '-5 % que noviembre'],
    [true, -5, '-5 % que los mismos días de noviembre'],
    [true, 11.3, '+11,3 % que los mismos días de noviembre'],
    [true, 0, 'Igual que los mismos días de noviembre'],
    [false, null, 'Sin cobros en noviembre para comparar'],
    [true, null, 'Sin cobros en los mismos días de noviembre'],
  ])('compara lo cobrado (en curso: %s, variación: %s)', async (enCurso, variacion, nota) => {
    const cobrado = { monto: 1_000, pagos: 3, anulados: 3, anterior: 900, variacion };

    const resumen = (await leer(datos({ enCurso, cobrado }))).hoja('Resumen');

    expect(tarjeta(resumen, 'Cobrado en el mes')[1]).toBe(nota);
    expect(tarjeta(resumen, 'Pagos recibidos')[1]).toBe('3 anulados, no suman');
  });

  it('cada gráfico apunta a las celdas que tienen sus etiquetas y valores', async () => {
    const { hoja, graficos } = await leer(datos());
    const resumen = hoja('Resumen');

    expect(graficos.map(tituloDe)).toEqual([
      'Cobrado por mes',
      'Cobrado por medio de pago',
      'Cobrado por plan',
      'Ingresos por hora',
    ]);
    for (const xml of graficos) {
      for (const parte of ['cat', 'val'] as const) {
        const { rango, cache } = serie(xml, parte);
        expect(cache.length).toBeGreaterThan(0);
        expect(celdasDelRango(resumen, rango)).toEqual(cache);
      }
    }
    const [meses, , , horas] = graficos;
    expect(serie(meses ?? '', 'cat').cache).toEqual(['jul', 'ago', 'sep', 'oct', 'nov', 'dic']);
    // De la primera a la última hora con ingresos, con las intermedias en cero.
    expect(serie(horas ?? '', 'cat').cache).toHaveLength(14);
    expect(serie(horas ?? '', 'cat').cache.slice(0, 2)).toEqual(['7 h', '8 h']);
    expect(serie(horas ?? '', 'val').cache.slice(0, 3)).toEqual(['2.5', '0', '4']);
    expect(horas).toContain('formatCode="0.0"');
  });

  it('si los seis meses cruzan de año, las etiquetas lo dicen', async () => {
    const porMes = ['2026-12-01', '2027-01-01'].map((mes) => ({
      mes: mes as FechaISO,
      monto: 1_000,
    }));

    const [meses = ''] = (await leer(datos({ porMes }))).graficos;

    expect(serie(meses, 'cat').cache).toEqual(['dic 26', 'ene 27']);
  });

  it('con 12 planes, la tabla los trae todos y el gráfico los 10 mayores', async () => {
    const porPlan = Array.from({ length: 12 }, (_, i) => ({
      plan: `Plan & <${i + 1}>`,
      pagos: 1,
      monto: (12 - i) * 1_000,
    }));

    const { hoja, graficos } = await leer(datos({ porPlan }));

    const resumen = hoja('Resumen');
    for (const { plan } of porPlan) expect(celdas(resumen)).toContain(plan);
    expect(celdas(resumen)).toContain('Según el plan que tiene hoy cada socio.');
    const plan = graficos.find((xml) => tituloDe(xml).startsWith('Cobrado por plan')) ?? '';
    expect(tituloDe(plan)).toBe('Cobrado por plan (los 10 mayores)');
    const etiquetas = serie(plan, 'cat');
    expect(etiquetas.cache).toEqual(porPlan.slice(0, 10).map((p) => p.plan));
    expect(celdasDelRango(resumen, etiquetas.rango)).toEqual(etiquetas.cache);
    expect(celdasDelRango(resumen, serie(plan, 'val').rango)).toEqual(serie(plan, 'val').cache);
  });

  it('sin pagos en el mes lo dice, y los gráficos que quedan ocupan su lugar', async () => {
    const { hoja, graficos, partes } = await leer(datos(SIN_PAGOS));

    const textos = celdas(hoja('Resumen'));
    expect(textos.filter((v) => v === 'Sin pagos en el mes')).toHaveLength(2);
    expect(graficos.map(tituloDe)).toEqual(['Cobrado por mes', 'Ingresos por hora']);
    const dibujo = partes.get('xl/drawings/drawing1.xml') ?? '';
    const columnas = [...dibujo.matchAll(/<xdr:col>(\d+)<\/xdr:col>/g)].map((m) => m[1]);
    expect(columnas).toEqual(['0', '4']);
    for (const xml of graficos) {
      const { rango, cache } = serie(xml, 'val');
      expect(celdasDelRango(hoja('Resumen'), rango)).toEqual(cache);
    }
  });

  it('un gimnasio sin nada no dibuja ningún gráfico', async () => {
    const { graficos, hoja } = await leer(
      datos({
        ...SIN_PAGOS,
        porMes: [{ mes: '2026-12-01' as FechaISO, monto: 0 }],
        porCobrar: [],
        asistencia: null,
      }),
    );

    expect(graficos).toEqual([]);
    expect(tarjeta(hoja('Resumen'), 'Por cobrar hoy')).toEqual([0, 'Nadie debe']);
    expect(celdas(hoja('Resumen'))).not.toContain('Infinity');
  });

  it('en Pagos, un anulado deja Monto vacío y la suma de Monto es el total', async () => {
    const filas = (await leer(datos())).hoja('Pagos');

    expect(filas[0]?.[0]).toBe('Pagos de diciembre de 2026');
    expect(filas[1]?.slice(0, 3)).toEqual(['Total cobrado', 55_000, '2 pagos']);
    expect(filas[3]).toEqual([
      'Fecha',
      'Nombre',
      'Apellido',
      'Plan actual',
      'Medio',
      'Referencia',
      'Registrado por',
      'Monto',
      'Estado',
      'Monto anulado',
      'Motivo de anulación',
    ]);
    const pagos = filas.slice(4);
    expect(pagos.map((f) => f[0])).toEqual(Array(3).fill(dia('2026-12-02')));
    expect(pagos.map((f) => f.slice(7))).toEqual([
      [30_000, 'Válido', null, null],
      [25_000, 'Válido', null, null],
      [null, 'Anulado', 99_000, 'cobro repetido'],
    ]);
    const suma = pagos.reduce((total, f) => total + Number(f[7] ?? 0), 0);
    expect(suma).toBe(filas[1]?.[1]);
  });

  it('en Por cobrar, la deuda total y una fila por socio', async () => {
    const filas = (await leer(datos())).hoja('Por cobrar');

    expect(filas[0]?.[0]).toBe('Por cobrar al 05-01-2027');
    expect(filas[1]?.slice(0, 3)).toEqual(['Deuda total', 55_000, '2 socios']);
    expect(filas[3]).toEqual([
      'Nombre',
      'Apellido',
      'Teléfono',
      'Plan',
      'Estado',
      'Venció el',
      'Días de atraso',
      'Cuotas que debe',
      'Total que debe',
    ]);
    expect(filas[4]).toEqual([
      'Socio',
      'Uno',
      '+56912345678',
      'Mensual',
      'Moroso',
      dia('2026-12-20'),
      70,
      2,
      40_000,
    ]);
    expect(filas[5]?.slice(2, 5)).toEqual([null, 'Mensual', 'Vencido']);
  });

  it('en Vencimientos cambiados, una fila por cambio y su cantidad arriba', async () => {
    const filas = (await leer(datos())).hoja('Vencimientos cambiados');

    expect(filas[0]?.[0]).toBe('Vencimientos cambiados en diciembre de 2026');
    expect(filas[1]?.slice(0, 2)).toEqual(['Cambios', 2]);
    expect(filas[3]).toEqual([
      'Fecha',
      'Nombre',
      'Apellido',
      'Qué se hizo',
      'Vencía',
      'Vence ahora',
      'Días',
      'Desde',
      'Hasta',
      'Ingresos en esas fechas',
      'Motivo',
      'Lo pidió',
      'Lo aprobó o hizo',
    ]);
    expect(filas[4]).toEqual([
      dia('2026-12-30'),
      'Socia',
      'De Prueba',
      'No se cobraron meses',
      dia('2026-11-30'),
      dia('2026-12-30'),
      30,
      dia('2026-11-30'),
      dia('2026-12-30'),
      2,
      'Avisó que no vendría',
      'Recepción de prueba',
      'Dueño de prueba',
    ]);
    expect(filas[5]?.slice(3, 12)).toEqual([
      'Corrección',
      dia('2026-11-30'),
      dia('2026-11-20'),
      -10,
      null,
      null,
      0,
      'Avisó que no vendría',
      null,
    ]);
  });

  it('un mes sin vencimientos cambiados deja la hoja con sus títulos', async () => {
    const filas = (await leer(datos({ vencimientos: [] }))).hoja('Vencimientos cambiados');
    expect(filas[1]?.slice(0, 2)).toEqual(['Cambios', 0]);
    expect(filas[3]?.[0]).toBe('Fecha');
    expect(filas).toHaveLength(4);
  });

  it('en Asistencia, las cuatro tablas lado a lado', async () => {
    const { hoja, partes } = await leer(datos());
    const filas = hoja('Asistencia');

    expect(filas[0]?.[0]).toBe('Ingresos por día');
    expect(filas[0]?.[3]).toBe('Asistencia por plan');
    expect(filas[0]?.[9]).toBe('Promedio por hora');
    expect(filas[0]?.[12]).toBe('Dejaron de venir (15 días o más, a hoy)');
    expect(filas[1]).toEqual([
      'Fecha',
      'Ingresos',
      null,
      'Plan',
      'Ingresos',
      'Personas',
      'Visitas por persona',
      'No vinieron (a hoy)',
      null,
      'Hora',
      'Ingresos por día',
      null,
      'Nombre',
      'Apellido',
      'Último ingreso',
    ]);
    expect(filas[2]).toEqual([
      dia('2026-12-01'),
      30,
      null,
      'Plan Completo',
      80,
      12,
      6.7,
      3,
      null,
      '7 h',
      2.5,
      null,
      'Ana',
      'Ficticia',
      dia('2026-12-01'),
    ]);
    expect(filas[3]?.slice(3, 8)).toEqual(['Plan Sin Uso', 0, 0, 0, 2]);
    // "Sin plan" no tiene socios que esperar: la celda va vacía.
    expect(filas[4]?.slice(3, 8)).toEqual(['Sin plan', 3, 3, 1, null]);
    expect(filas[3]?.slice(12)).toEqual(['Beto', 'Inventado', 'Nunca ha entrado']);
    expect(filas).toHaveLength(2 + 14);

    const xml = partes.get('xl/worksheets/sheet5.xml') ?? '';
    const anchos = [...xml.matchAll(/<col [^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(anchos.slice(3, 8)).toEqual([22, 12, 12, 20, 20]);
    expect(partes.get('xl/styles.xml')).toContain('formatCode="0.0"');
  });

  it('un texto que empieza con "=" queda como texto y no hay ninguna fórmula', async () => {
    const { hoja, partes, graficos } = await leer(
      datos({
        gimnasio: '=1+1',
        porPlan: [{ plan: '=1+1', pagos: 1, monto: 1_000 }],
        pagos: [pago({ nombre: '=1+1', plan: '=1+1' })],
        porCobrar: [deudor({ nombre: '=1+1' })],
      }),
    );

    expect(hoja('Resumen')[0]?.[0]).toBe('=1+1');
    expect(hoja('Pagos')[4]?.[1]).toBe('=1+1');
    expect(hoja('Por cobrar')[4]?.[0]).toBe('=1+1');
    expect(serie(graficos[2] ?? '', 'cat').cache).toEqual(['=1+1']);
    for (const [nombre, xml] of partes) {
      if (nombre.startsWith('xl/worksheets/')) expect(xml).not.toContain('<f>');
    }
  });
});
