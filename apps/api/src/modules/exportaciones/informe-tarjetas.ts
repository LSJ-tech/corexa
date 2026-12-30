import { DIAS_SIN_VENIR, sumarMeses, type FechaISO } from '@corexa/shared';
import type { SheetData } from 'write-excel-file/node';
import { FORMATO_PESOS } from './hojas.js';
import type { DatosInforme } from './informe-datos.js';

/** Las tarjetas de la hoja Resumen y los textos que comparte el informe del mes. */

export const COLUMNAS = 8;
const TARJETAS_POR_FILA = 4;
const COLUMNAS_POR_TARJETA = COLUMNAS / TARJETAS_POR_FILA;

export const TINTA = '#1E1B4B';
export const GRIS = '#6B7280';
export const FONDO = '#F5F3FF';

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export const nombreDelMes = (fecha: FechaISO): string => MESES[Number(fecha.slice(5, 7)) - 1] ?? '';

/** "diciembre de 2026". */
export const mesConAno = (fecha: FechaISO): string =>
  `${nombreDelMes(fecha)} de ${fecha.slice(0, 4)}`;

export const plural = (cantidad: number, uno: string, varios: string): string =>
  `${cantidad.toLocaleString('es-CL')} ${cantidad === 1 ? uno : varios}`;

type Asistencia = NonNullable<DatosInforme['asistencia']>;

/** De la primera a la última hora con ingresos; ninguna si no hubo. */
export function horasConIngresos(porHora: Asistencia['porHora']): Asistencia['porHora'] {
  const primera = porHora.findIndex((h) => h.promedio > 0);
  if (primera === -1) return [];
  const ultima = porHora.findLastIndex((h) => h.promedio > 0);
  return porHora.slice(primera, ultima + 1);
}

export const etiquetaDeHora = (hora: number): string => `${hora} h`;

/** El total del período y su promedio entre los días que tuvieron algún ingreso. */
export function resumenDeIngresos(porDia: Asistencia['porDia']) {
  const conIngresos = porDia.filter((d) => d.ingresos > 0);
  const total = conIngresos.reduce((suma, d) => suma + d.ingresos, 0);
  const promedioPorDia = conIngresos.length === 0 ? 0 : Math.round(total / conIngresos.length);
  return { total, promedioPorDia };
}

interface Tarjeta {
  titulo: string;
  numero: number;
  formato: string;
  nota: string | null;
}

function notaDeCobrado({ mes, enCurso, cobrado }: DatosInforme): string {
  const anterior = nombreDelMes(sumarMeses(mes, -1));
  const contra = enCurso ? `los mismos días de ${anterior}` : anterior;
  const { variacion } = cobrado;
  if (variacion === null) return `Sin cobros en ${contra}${enCurso ? '' : ' para comparar'}`;
  if (variacion === 0) return `Igual que ${contra}`;
  const signo = variacion > 0 ? '+' : '';
  return `${signo}${variacion.toLocaleString('es-CL')} % que ${contra}`;
}

function notaDeAnulados(anulados: number): string | null {
  if (anulados === 0) return null;
  return plural(anulados, 'anulado, no suma', 'anulados, no suman');
}

function tarjetasDeAsistencia(asistencia: DatosInforme['asistencia']): Tarjeta[] {
  if (asistencia === null) return [];
  const { total, promedioPorDia } = resumenDeIngresos(asistencia.porDia);
  return [
    {
      titulo: 'Ingresos al gimnasio',
      numero: total,
      formato: '#,##0',
      nota: total === 0 ? null : `${promedioPorDia.toLocaleString('es-CL')} por día en promedio`,
    },
    {
      titulo: 'Dejaron de venir',
      numero: asistencia.sinVenir.length,
      formato: '#,##0',
      nota: `${DIAS_SIN_VENIR} días o más sin entrar`,
    },
  ];
}

export function tarjetasDe(datos: DatosInforme): Tarjeta[] {
  const { cobrado, porCobrar, socios } = datos;
  const deuda = porCobrar.reduce((suma, s) => suma + s.total, 0);
  const cantidad = (titulo: string, numero: number, nota: string | null): Tarjeta => ({
    titulo,
    numero,
    formato: '#,##0',
    nota,
  });
  return [
    {
      titulo: 'Cobrado en el mes',
      numero: cobrado.monto,
      formato: FORMATO_PESOS,
      nota: notaDeCobrado(datos),
    },
    cantidad('Pagos recibidos', cobrado.pagos, notaDeAnulados(cobrado.anulados)),
    {
      titulo: 'Por cobrar hoy',
      numero: deuda,
      formato: FORMATO_PESOS,
      nota:
        porCobrar.length === 0
          ? 'Nadie debe'
          : plural(porCobrar.length, 'socio debe', 'socios deben'),
    },
    cantidad('Socios nuevos', socios.nuevos, 'Ingresaron en el mes'),
    cantidad(
      'Socios activos hoy',
      socios.activos,
      `${socios.alDia} al día y ${socios.porVencer} por vencer`,
    ),
    cantidad(
      'Socios morosos hoy',
      socios.morosos,
      socios.vencidos === 0 ? null : `Además, ${plural(socios.vencidos, 'vencido', 'vencidos')}`,
    ),
    ...tarjetasDeAsistencia(datos.asistencia),
  ];
}

/** El borde blanco separa una tarjeta de la de al lado y de la de abajo. */
const ESTILO_TARJETA = {
  columnSpan: COLUMNAS_POR_TARJETA,
  backgroundColor: FONDO,
  align: 'left' as const,
  leftBorderStyle: 'thick' as const,
  leftBorderColor: '#FFFFFF',
  rightBorderStyle: 'thick' as const,
  rightBorderColor: '#FFFFFF',
};

/** Tres filas: título, número y nota. */
export function filasDeTarjetas(tarjetas: Tarjeta[]): SheetData {
  const bloques: SheetData = [];
  for (let i = 0; i < tarjetas.length; i += TARJETAS_POR_FILA) {
    const grupo = tarjetas.slice(i, i + TARJETAS_POR_FILA);
    const fila = (celda: (t: Tarjeta) => object) =>
      grupo.flatMap((t) => [{ ...ESTILO_TARJETA, ...celda(t) }, null]);
    bloques.push(
      fila((t) => ({
        value: t.titulo,
        type: String,
        fontSize: 10,
        textColor: GRIS,
        topBorderStyle: 'thick',
        topBorderColor: '#FFFFFF',
      })),
      fila((t) => ({
        value: t.numero,
        type: Number,
        format: t.formato,
        fontSize: 20,
        fontWeight: 'bold',
        textColor: TINTA,
        height: 28,
      })),
      fila((t) => ({
        ...(t.nota === null ? {} : { value: t.nota, type: String }),
        fontSize: 9,
        textColor: GRIS,
        wrap: true,
        height: 26,
        alignVertical: 'top',
        bottomBorderStyle: 'thick',
        bottomBorderColor: '#FFFFFF',
      })),
    );
  }
  return bloques;
}
