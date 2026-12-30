import { formatearFecha } from '@corexa/shared';
import type { SheetData } from 'write-excel-file/node';
import type { Grafico } from './graficos.js';
import { A_LA_DERECHA, FORMATO_PESOS, type HojaExcel } from './hojas.js';
import type { DatosInforme } from './informe-datos.js';
import {
  COLUMNAS,
  etiquetaDeHora,
  FONDO,
  filasDeTarjetas,
  GRIS,
  horasConIngresos,
  mesConAno,
  nombreDelMes,
  TINTA,
  tarjetasDe,
} from './informe-tarjetas.js';

/**
 * Hoja Resumen del informe del mes: tarjetas, gráficos y las tablas a las que apuntan. Se
 * escribe a mano porque no es una sola tabla. Pura: todo sale de los datos.
 */

const NOMBRE = 'Resumen';
const ANCHO_COLUMNA = 16;
const GRAFICOS_POR_FILA = 2;
const ANCHO_GRAFICO = 460;
const ALTO_GRAFICO = 280;
const FILAS_POR_GRAFICO = 15;
/** La etiqueta de cada tabla une estas columnas, para que un nombre de plan se lea. */
const COLUMNAS_DE_ETIQUETA = 3;
const PLANES_EN_EL_GRAFICO = 10;

const VIOLETA = '#7C3AED';
const VIOLETA_OSCURO = '#5B21B6';

function subtitulo({ mes, hasta, enCurso }: DatosInforme): string {
  const titulo = `Informe de ${mesConAno(mes)}`;
  if (!enCurso) return titulo;
  const dia = Number(hasta.slice(8));
  const dias = dia === 1 ? 'solo el día 1' : `del 1 al ${dia}`;
  return `${titulo}, ${dias} (mes en curso)`;
}

function encabezado(datos: DatosInforme): SheetData {
  const linea = (value: string, estilo: object) => [
    { value, type: String, columnSpan: COLUMNAS, ...estilo },
  ];
  const aviso =
    'Pagos y asistencia son del mes elegido. Socios activos, morosos y deuda son de hoy, ' +
    `${formatearFecha(datos.hoy)}: COREXA no guarda cómo estaban en meses anteriores.`;
  return [
    linea(datos.gimnasio, { fontSize: 16, fontWeight: 'bold', textColor: TINTA }),
    linea(subtitulo(datos), { textColor: TINTA }),
    linea(aviso, { textColor: GRIS, wrap: true, height: 32, alignVertical: 'top' }),
    [],
  ];
}

/** Una tabla del resumen y el gráfico de sus primeras filas. */
interface Tabla {
  titulo: string;
  aviso?: string;
  etiqueta: string;
  /** Columnas de números; el gráfico muestra la última. */
  columnas: { titulo: string; formato: string }[];
  filas: { etiqueta: string; numeros: number[] }[];
  /** Lo que dice en vez de la tabla cuando no hay filas. */
  vacia: string;
  grafico: Pick<Grafico, 'titulo' | 'serie' | 'direccion' | 'color' | 'formato'> & {
    puntos: number;
  };
}

const MONTO = { titulo: 'Monto', formato: FORMATO_PESOS };

function tablaPorMes({ porMes }: DatosInforme): Tabla {
  const cruzaDeAno = porMes[0]?.mes.slice(0, 4) !== porMes.at(-1)?.mes.slice(0, 4);
  const filas = porMes.map(({ mes, monto }) => {
    const corto = nombreDelMes(mes).slice(0, 3);
    return { etiqueta: cruzaDeAno ? `${corto} ${mes.slice(2, 4)}` : corto, numeros: [monto] };
  });
  return {
    titulo: 'Cobrado por mes',
    etiqueta: 'Mes',
    columnas: [MONTO],
    filas,
    vacia: 'Sin pagos en el mes',
    grafico: {
      titulo: 'Cobrado por mes',
      serie: 'Cobrado',
      direccion: 'columnas',
      color: VIOLETA,
      formato: FORMATO_PESOS,
      puntos: filas.length,
    },
  };
}

function tablaPorMedio({ porMedio }: DatosInforme): Tabla {
  return {
    titulo: 'Cobrado por medio de pago',
    etiqueta: 'Medio',
    columnas: [MONTO],
    filas: porMedio.map((m) => ({ etiqueta: m.medio, numeros: [m.monto] })),
    vacia: 'Sin pagos en el mes',
    grafico: {
      titulo: 'Cobrado por medio de pago',
      serie: 'Cobrado',
      direccion: 'barras',
      color: VIOLETA_OSCURO,
      formato: FORMATO_PESOS,
      puntos: porMedio.length,
    },
  };
}

function tablaPorPlan({ porPlan }: DatosInforme): Tabla {
  const recortado = porPlan.length > PLANES_EN_EL_GRAFICO;
  return {
    titulo: 'Cobrado por plan',
    aviso: 'Según el plan que tiene hoy cada socio.',
    etiqueta: 'Plan',
    columnas: [{ titulo: 'Pagos', formato: '#,##0' }, MONTO],
    filas: porPlan.map((p) => ({ etiqueta: p.plan, numeros: [p.pagos, p.monto] })),
    vacia: 'Sin pagos en el mes',
    grafico: {
      titulo: recortado
        ? `Cobrado por plan (los ${PLANES_EN_EL_GRAFICO} mayores)`
        : 'Cobrado por plan',
      serie: 'Cobrado',
      direccion: 'barras',
      color: VIOLETA_OSCURO,
      formato: FORMATO_PESOS,
      puntos: Math.min(porPlan.length, PLANES_EN_EL_GRAFICO),
    },
  };
}

function tablaPorHora(asistencia: NonNullable<DatosInforme['asistencia']>): Tabla {
  const horas = horasConIngresos(asistencia.porHora);
  return {
    titulo: 'Ingresos por hora',
    etiqueta: 'Hora',
    columnas: [{ titulo: 'Promedio por día', formato: '0.0' }],
    filas: horas.map((h) => ({ etiqueta: etiquetaDeHora(h.hora), numeros: [h.promedio] })),
    vacia: 'Sin ingresos en el mes',
    grafico: {
      titulo: 'Ingresos por hora',
      serie: 'Promedio por día',
      direccion: 'columnas',
      color: VIOLETA,
      formato: '0.0',
      puntos: horas.length,
    },
  };
}

const valorDe = (fila: Tabla['filas'][number]): number => fila.numeros.at(-1) ?? 0;
const puntosDe = (tabla: Tabla) => tabla.filas.slice(0, tabla.grafico.puntos);

function filasDeTabla(tabla: Tabla): { antes: SheetData; cuerpo: SheetData } {
  const texto = (value: string, estilo: object = {}) => ({ value, type: String, ...estilo });
  const titulo = texto(tabla.titulo, { fontWeight: 'bold', textColor: TINTA });
  const aviso = tabla.aviso === undefined ? [] : [[texto(tabla.aviso, { textColor: GRIS })]];
  if (tabla.filas.length === 0) {
    return { antes: [[titulo], ...aviso], cuerpo: [[texto(tabla.vacia, { textColor: GRIS })]] };
  }
  const deTitulos = { fontWeight: 'bold', backgroundColor: FONDO };
  const etiqueta = (value: string, estilo: object = {}) => [
    texto(value, { columnSpan: COLUMNAS_DE_ETIQUETA, ...estilo }),
    ...new Array<null>(COLUMNAS_DE_ETIQUETA - 1).fill(null),
  ];
  const titulos = [
    ...etiqueta(tabla.etiqueta, deTitulos),
    ...tabla.columnas.map((c) => texto(c.titulo, { ...deTitulos, ...A_LA_DERECHA })),
  ];
  const cuerpo = tabla.filas.map((fila) => [
    ...etiqueta(fila.etiqueta),
    ...fila.numeros.map((value, i) => ({
      value,
      type: Number,
      format: tabla.columnas[i]?.formato,
      ...A_LA_DERECHA,
    })),
  ]);
  return { antes: [[titulo], ...aviso, titulos], cuerpo };
}

/** `desde` es la fila (desde 0) del primer dato de la tabla. */
function rango(columna: number, desde: number, filas: number): string {
  const letra = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.charAt(columna);
  return `'${NOMBRE}'!$${letra}$${desde + 1}:$${letra}$${desde + filas}`;
}

function graficoDe(tabla: Tabla, desde: number, posicion: number): Grafico {
  const { puntos, ...estilo } = tabla.grafico;
  const columnaDelValor = COLUMNAS_DE_ETIQUETA + tabla.columnas.length - 1;
  return {
    ...estilo,
    etiquetas: puntosDe(tabla).map((f) => f.etiqueta),
    valores: puntosDe(tabla).map(valorDe),
    rangoEtiquetas: rango(0, desde, puntos),
    rangoValores: rango(columnaDelValor, desde, puntos),
    columna: (posicion % GRAFICOS_POR_FILA) * (COLUMNAS / GRAFICOS_POR_FILA),
    fila: Math.floor(posicion / GRAFICOS_POR_FILA) * FILAS_POR_GRAFICO,
    ancho: ANCHO_GRAFICO,
    alto: ALTO_GRAFICO,
  };
}

export function hojaResumen(datos: DatosInforme): { hoja: HojaExcel; graficos: Grafico[] } {
  const tablas = [
    tablaPorMes(datos),
    tablaPorMedio(datos),
    tablaPorPlan(datos),
    ...(datos.asistencia === null ? [] : [tablaPorHora(datos.asistencia)]),
  ];
  const data: SheetData = [...encabezado(datos), ...filasDeTarjetas(tarjetasDe(datos)), []];
  // Un gráfico sin ningún valor no se dibuja y los siguientes ocupan su lugar.
  const conGrafico = tablas.filter((tabla) => puntosDe(tabla).some((f) => valorDe(f) > 0));
  const inicioDeGraficos = data.length;
  const filasReservadas = Math.ceil(conGrafico.length / GRAFICOS_POR_FILA) * FILAS_POR_GRAFICO;
  data.push(...Array.from({ length: filasReservadas }, () => []));

  const graficos: Grafico[] = [];
  for (const tabla of tablas) {
    const { antes, cuerpo } = filasDeTabla(tabla);
    data.push(...antes);
    const posicion = conGrafico.indexOf(tabla);
    if (posicion !== -1) {
      const grafico = graficoDe(tabla, data.length, posicion);
      graficos.push({ ...grafico, fila: inicioDeGraficos + grafico.fila });
    }
    data.push(...cuerpo, []);
  }

  return {
    hoja: {
      hoja: {
        sheet: NOMBRE,
        data,
        columns: Array.from({ length: COLUMNAS }, () => ({ width: ANCHO_COLUMNA })),
        showGridLines: false,
      },
      filtro: null,
    },
    graficos,
  };
}
