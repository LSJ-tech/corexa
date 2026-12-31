import { DIAS_SIN_VENIR, fechaADate, formatearFecha, type FechaISO } from '@corexa/shared';
import type { SheetData } from 'write-excel-file/node';
import { graficosEnHoja } from './graficos.js';
import {
  A_LA_DERECHA,
  celda,
  escribirLibro,
  FORMATO_PESOS,
  hojaDeDatos,
  type Columna,
  type HojaExcel,
  type Valor,
} from './hojas.js';
import type { DatosInforme } from './informe-datos.js';
import { hojaResumen } from './informe-resumen.js';
import { etiquetaDeHora, horasConIngresos, mesConAno, plural, TINTA } from './informe-tarjetas.js';

/**
 * El libro del informe del mes (diseño 2026-12-29). Puro: sin base y sin reloj, todo sale de
 * los datos.
 */

const COLUMNAS_PAGOS: Columna[] = [
  { titulo: 'Fecha', tipo: 'fecha', ancho: 16 },
  { titulo: 'Nombre' },
  { titulo: 'Apellido' },
  { titulo: 'Plan actual' },
  { titulo: 'Medio' },
  { titulo: 'Referencia' },
  { titulo: 'Registrado por' },
  { titulo: 'Monto', tipo: 'pesos' },
  { titulo: 'Estado' },
  { titulo: 'Monto anulado', tipo: 'pesos' },
  { titulo: 'Motivo de anulación' },
];
const COLUMNAS_POR_COBRAR: Columna[] = [
  // Ancho fijo: sobre ella va "Deuda total".
  { titulo: 'Nombre', ancho: 16 },
  { titulo: 'Apellido' },
  { titulo: 'Teléfono' },
  { titulo: 'Plan' },
  { titulo: 'Estado' },
  { titulo: 'Venció el', tipo: 'fecha' },
  { titulo: 'Días de atraso', tipo: 'numero' },
  { titulo: 'Cuotas que debe', tipo: 'numero' },
  { titulo: 'Total que debe', tipo: 'pesos' },
];
const COLUMNAS_VENCIMIENTOS: Columna[] = [
  // Ancho fijo: sobre ella va "Cambios".
  { titulo: 'Fecha', tipo: 'fecha', ancho: 16 },
  { titulo: 'Nombre' },
  { titulo: 'Apellido' },
  { titulo: 'Qué se hizo' },
  { titulo: 'Vencía', tipo: 'fecha' },
  { titulo: 'Vence ahora', tipo: 'fecha' },
  { titulo: 'Días', tipo: 'numero' },
  { titulo: 'Desde', tipo: 'fecha' },
  { titulo: 'Hasta', tipo: 'fecha' },
  { titulo: 'Ingresos en esas fechas', tipo: 'numero' },
  { titulo: 'Motivo' },
  { titulo: 'Lo pidió' },
  { titulo: 'Lo aprobó o hizo' },
];
const QUE_SE_HIZO: Record<DatosInforme['vencimientos'][number]['tipo'], string> = {
  meses_no_cobrados: 'No se cobraron meses',
  reactivacion: 'Reactivación',
  correccion: 'Corrección',
};
const ESTADOS_POR_COBRAR = { vencido: 'Vencido', moroso: 'Moroso' };

const enNegrita = (value: string) => ({ value, type: String, fontWeight: 'bold' as const });

/** Título, total y una fila vacía sobre la tabla. */
function cabecera(titulo: string, total: string, monto: number, cantidad: string): SheetData {
  return [
    [{ ...enNegrita(titulo), fontSize: 14, textColor: TINTA }],
    [
      enNegrita(total),
      { value: monto, type: Number, format: FORMATO_PESOS, align: 'left' },
      { value: cantidad, type: String },
    ],
    [],
  ];
}

function hojaPagos({ mes, cobrado, pagos }: DatosInforme): HojaExcel {
  const anulados = new Set(pagos.flatMap((pago, i) => (pago.anulado ? [i] : [])));
  return hojaDeDatos({
    nombre: 'Pagos',
    cabecera: cabecera(
      `Pagos de ${mesConAno(mes)}`,
      'Total cobrado',
      cobrado.monto,
      plural(cobrado.pagos, 'pago', 'pagos'),
    ),
    columnas: COLUMNAS_PAGOS,
    filas: pagos.map((p) => [
      p.fecha,
      p.nombre,
      p.apellido,
      p.plan,
      p.medio,
      p.referencia,
      p.registradoPor,
      // Así cualquier suma de la columna Monto da lo cobrado.
      p.anulado ? null : p.monto,
      p.anulado ? 'Anulado' : 'Válido',
      p.anulado ? p.monto : null,
      p.motivoAnulacion,
    ]),
    tachadas: anulados,
  });
}

function hojaPorCobrar({ hoy, porCobrar }: DatosInforme): HojaExcel {
  return hojaDeDatos({
    nombre: 'Por cobrar',
    cabecera: cabecera(
      `Por cobrar al ${formatearFecha(hoy)}`,
      'Deuda total',
      porCobrar.reduce((suma, s) => suma + s.total, 0),
      plural(porCobrar.length, 'socio', 'socios'),
    ),
    columnas: COLUMNAS_POR_COBRAR,
    filas: porCobrar.map((s) => [
      s.nombre,
      s.apellido,
      s.telefono,
      s.plan,
      ESTADOS_POR_COBRAR[s.estado],
      s.vencimiento,
      s.diasAtraso,
      s.meses,
      s.total,
    ]),
  });
}

/** Lo que se dejó de cobrar o se corrigió sin un pago: siempre va, aunque no haya cambios. */
function hojaVencimientos({ mes, vencimientos }: DatosInforme): HojaExcel {
  return hojaDeDatos({
    nombre: 'Vencimientos cambiados',
    cabecera: [
      [
        {
          ...enNegrita(`Vencimientos cambiados en ${mesConAno(mes)}`),
          fontSize: 14,
          textColor: TINTA,
        },
      ],
      [enNegrita('Cambios'), { value: vencimientos.length, type: Number, align: 'left' }],
      [],
    ],
    columnas: COLUMNAS_VENCIMIENTOS,
    filas: vencimientos.map((v) => [
      v.fecha,
      v.nombre,
      v.apellido,
      QUE_SE_HIZO[v.tipo],
      v.anterior,
      v.nuevo,
      v.dias,
      v.desde,
      v.hasta,
      v.ingresos,
      v.motivo,
      v.solicitadoPor,
      v.registradoPor,
    ]),
  });
}

interface TablaDeAsistencia {
  titulo: string;
  columnas: { titulo: string; ancho: number; numero?: true; formato?: string }[];
  filas: Valor[][];
}

function tablasDeAsistencia(
  asistencia: NonNullable<DatosInforme['asistencia']>,
): TablaDeAsistencia[] {
  return [
    {
      titulo: 'Ingresos por día',
      columnas: [
        { titulo: 'Fecha', ancho: 14 },
        { titulo: 'Ingresos', ancho: 12, numero: true },
      ],
      filas: asistencia.porDia.map((d) => [fechaADate(d.fecha as FechaISO), d.ingresos]),
    },
    {
      titulo: 'Asistencia por plan',
      columnas: [
        { titulo: 'Plan', ancho: 22 },
        { titulo: 'Ingresos', ancho: 12, numero: true },
        { titulo: 'Personas', ancho: 12, numero: true },
        { titulo: 'Visitas por persona', ancho: 20, numero: true, formato: '0.0' },
        { titulo: 'No vinieron (a hoy)', ancho: 20, numero: true },
      ],
      filas: asistencia.porPlan.map((p) => [
        p.plan,
        p.ingresos,
        p.personas,
        p.visitasPorPersona,
        p.noVinieron,
      ]),
    },
    {
      titulo: 'Promedio por hora',
      columnas: [
        { titulo: 'Hora', ancho: 10 },
        { titulo: 'Ingresos por día', ancho: 18, numero: true, formato: '0.0' },
      ],
      filas: horasConIngresos(asistencia.porHora).map((h) => [etiquetaDeHora(h.hora), h.promedio]),
    },
    {
      titulo: `Dejaron de venir (${DIAS_SIN_VENIR} días o más, a hoy)`,
      columnas: [
        { titulo: 'Nombre', ancho: 18 },
        { titulo: 'Apellido', ancho: 20 },
        { titulo: 'Último ingreso', ancho: 18 },
      ],
      filas: asistencia.sinVenir.map((s) => [
        s.nombre,
        s.apellido,
        s.ultima === null ? 'Nunca ha entrado' : fechaADate(s.ultima as FechaISO),
      ]),
    },
  ];
}

/** Une las tablas lado a lado, con una columna vacía entre ellas. */
function ladoALado<T>(tablas: TablaDeAsistencia[], de: (t: TablaDeAsistencia) => T[]) {
  return tablas.flatMap((tabla, i) => (i === 0 ? de(tabla) : [null, ...de(tabla)]));
}

function hojaAsistencia(asistencia: NonNullable<DatosInforme['asistencia']>): HojaExcel {
  const tablas = tablasDeAsistencia(asistencia);
  const titulos = ladoALado(tablas, (t) => [
    { ...enNegrita(t.titulo), columnSpan: t.columnas.length },
    ...new Array<null>(t.columnas.length - 1).fill(null),
  ]);
  const encabezados = ladoALado(tablas, (t) =>
    t.columnas.map((c) => ({
      ...enNegrita(c.titulo),
      backgroundColor: '#F5F3FF',
      ...(c.numero === true ? A_LA_DERECHA : {}),
    })),
  );
  const largo = Math.max(...tablas.map((t) => t.filas.length));
  const filas = Array.from({ length: largo }, (_, numero) =>
    ladoALado(tablas, (t) =>
      t.columnas.map((columna, i) => {
        const escrita = celda(t.filas[numero]?.[i] ?? null);
        if (escrita === null || columna.formato === undefined) return escrita;
        return { ...escrita, format: columna.formato };
      }),
    ),
  );
  return {
    hoja: {
      sheet: 'Asistencia',
      data: [titulos, encabezados, ...filas],
      columns: tablas.flatMap((t, i) => [
        ...(i === 0 ? [] : [{ width: 3 }]),
        ...t.columnas.map((c) => ({ width: c.ancho })),
      ]),
      stickyRowsCount: 2,
    },
    filtro: null,
  };
}

export function libroDelInforme(datos: DatosInforme): Promise<Buffer> {
  const resumen = hojaResumen(datos);
  const hojas = [resumen.hoja, hojaPagos(datos), hojaPorCobrar(datos), hojaVencimientos(datos)];
  if (datos.asistencia !== null) hojas.push(hojaAsistencia(datos.asistencia));
  return escribirLibro(hojas, [graficosEnHoja(0, resumen.graficos)]);
}
