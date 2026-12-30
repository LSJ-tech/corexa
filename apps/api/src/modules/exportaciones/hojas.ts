import writeXlsxFile, {
  type Feature,
  type Image,
  type Sheet,
  type SheetData,
} from 'write-excel-file/node';
import {
  findElement,
  getCellAddress,
  getOrderOfSiblings,
  getSelfClosingTagMarkup,
  insertElementMarkupAccordingToOrderOfSiblings,
  replaceElement,
} from 'write-excel-file/utility';

/**
 * Piezas de Excel que comparten las exportaciones. El texto se escribe siempre como texto:
 * un nombre que empiece con "=" no se convierte en fórmula.
 */

export type Valor = string | number | Date | null;

export interface Columna {
  titulo: string;
  tipo?: 'texto' | 'fecha' | 'pesos' | 'numero';
  ancho?: number;
}

/** Contenido de las partes del libro: la librería no exporta el tipo con ese nombre. */
export type Contenido = Image['content'];

export const FORMATO_FECHA = 'dd-mm-yyyy';
export const FORMATO_PESOS = '"$"#,##0';

const FONDO_TITULOS = '#F5F3FF';
const TACHADA = { textColor: '#6B7280', textDecoration: { strikethrough: true } };
const ANCHO_MINIMO = 8;
const ANCHO_MAXIMO = 60;
/** Espacio para el borde y la flecha del filtro. */
const HOLGURA = 4;
/** La sangría del título también ocupa ancho. */
const HOLGURA_DE_NUMEROS = 8;
/** Los números van a la derecha, separados del texto de la columna siguiente. */
export const A_LA_DERECHA = { align: 'right' as const, indent: 1 };
/** El título además deja libre la flecha del filtro. */
const TITULO_A_LA_DERECHA = { align: 'right' as const, indent: 2 };

export interface HojaExcel {
  hoja: Sheet<Contenido>;
  /** Rango con filtro automático, o `null` si la hoja no lo lleva. */
  filtro: string | null;
}

export function celda(valor: Valor, tipo?: Columna['tipo']) {
  if (valor === null) return null;
  if (valor instanceof Date) {
    return { value: valor, type: Date, format: FORMATO_FECHA, align: 'left' as const };
  }
  if (typeof valor === 'string') return { value: valor, type: String };
  const numero = { value: valor, type: Number, ...A_LA_DERECHA };
  return tipo === 'pesos' ? { ...numero, format: FORMATO_PESOS } : numero;
}

/** Caracteres que ocupa el valor tal como se ve en la celda. */
function largo(valor: Valor, tipo: Columna['tipo']): number {
  if (valor === null) return 0;
  if (valor instanceof Date) return FORMATO_FECHA.length;
  if (typeof valor === 'number' && tipo === 'pesos')
    return `$${valor.toLocaleString('es-CL')}`.length;
  return String(valor).length;
}

const esDeNumeros = ({ tipo }: Columna): boolean => tipo === 'pesos' || tipo === 'numero';

function anchoDe(columna: Columna, indice: number, filas: Valor[][]): number {
  if (columna.ancho !== undefined) return columna.ancho;
  const holgura = esDeNumeros(columna) ? HOLGURA_DE_NUMEROS : HOLGURA;
  const mayor = filas.reduce(
    (maximo, fila) => Math.max(maximo, largo(fila[indice] ?? null, columna.tipo)),
    columna.titulo.length,
  );
  return Math.min(Math.max(mayor + holgura, ANCHO_MINIMO), ANCHO_MAXIMO);
}

/** Hoja con una tabla: títulos fijos, filtro y, si se piden, filas sobre los títulos. */
export function hojaDeDatos(p: {
  nombre: string;
  columnas: Columna[];
  filas: Valor[][];
  cabecera?: SheetData;
  tachadas?: ReadonlySet<number>;
}): HojaExcel {
  const cabecera = p.cabecera ?? [];
  const titulos = p.columnas.map((columna) => ({
    value: columna.titulo,
    type: String,
    fontWeight: 'bold' as const,
    backgroundColor: FONDO_TITULOS,
    ...(esDeNumeros(columna) ? TITULO_A_LA_DERECHA : {}),
  }));
  const filas = p.filas.map((fila, numero) =>
    fila.map((valor, indice) => {
      const escrita = celda(valor, p.columnas[indice]?.tipo);
      return escrita !== null && p.tachadas?.has(numero) ? { ...escrita, ...TACHADA } : escrita;
    }),
  );
  const desde = getCellAddress(cabecera.length, 0);
  const hasta = getCellAddress(cabecera.length + p.filas.length, p.columnas.length - 1);
  return {
    hoja: {
      sheet: p.nombre,
      data: [...cabecera, titulos, ...filas],
      columns: p.columnas.map((columna, indice) => ({ width: anchoDe(columna, indice, p.filas) })),
      stickyRowsCount: cabecera.length + 1,
    },
    filtro: `${desde}:${hasta}`,
  };
}

/** Inserta un elemento en la posición que exige el esquema de la hoja: si no, Excel "repara". */
function insertarEnHoja(xml: string, elemento: string): string {
  const orden = getOrderOfSiblings('xl/worksheets/sheet{id}.xml', 'worksheet') ?? [];
  return insertElementMarkupAccordingToOrderOfSiblings(xml, elemento, orden, 'worksheet');
}

/** Una página de ancho y las que hagan falta de alto, conservando la orientación. */
function ajustarAlAncho(xml: string): string {
  const conAjuste = insertarEnHoja(xml, '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  const medidas = { fitToWidth: 1, fitToHeight: 0 };
  const pagina = findElement(conAjuste, 'pageSetup');
  if (pagina === undefined) {
    return insertarEnHoja(conAjuste, getSelfClosingTagMarkup('pageSetup', medidas));
  }
  const atributos = { ...pagina.openingTagAttributes, ...medidas };
  return replaceElement(conAjuste, pagina, getSelfClosingTagMarkup('pageSetup', atributos));
}

/** Lo que la librería no trae: el filtro automático y el ajuste de impresión. */
function filtrosEImpresion(hojas: HojaExcel[]): Feature<Contenido> {
  return {
    files: {
      transform: {
        'xl/worksheets/sheet{id}.xml': {
          transform: (xml, _opciones, { sheetIndex }) => {
            const filtro = hojas[sheetIndex]?.filtro ?? null;
            const conFiltro =
              filtro === null ? xml : insertarEnHoja(xml, `<autoFilter ref="${filtro}"/>`);
            return ajustarAlAncho(conFiltro);
          },
        },
      },
    },
  };
}

export function escribirLibro(
  hojas: HojaExcel[],
  features: Feature<Contenido>[] = [],
): Promise<Buffer> {
  return writeXlsxFile(
    hojas.map((h) => h.hoja),
    { features: [filtrosEImpresion(hojas), ...features] },
  ).toBuffer();
}
