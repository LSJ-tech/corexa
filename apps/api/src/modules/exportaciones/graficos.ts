import type { Feature } from 'write-excel-file/node';
import { sanitizeAttributeValue, sanitizeTextContent } from 'write-excel-file/utility';
import type { Contenido } from './hojas.js';

/**
 * Gráficos de barras nativos de Excel, que la librería no trae: se agregan como partes XML
 * del libro. El orden de los elementos lo dicta el esquema; si cambia, Excel "repara" el archivo.
 */

export interface Grafico {
  titulo: string;
  serie: string;
  direccion: 'columnas' | 'barras';
  color: string;
  etiquetas: string[];
  valores: number[];
  /** Celdas con los mismos datos, p. ej. `'Resumen'!$A$4:$A$9`. */
  rangoEtiquetas: string;
  rangoValores: string;
  /** Formato de número de las etiquetas de valor. */
  formato: string;
  /** Esquina superior izquierda, en celdas desde 0. */
  columna: number;
  fila: number;
  /** En píxeles. */
  ancho: number;
  alto: number;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ESPACIO_GRAFICO = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const ESPACIO_DIBUJO = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const ESPACIO_RELACIONES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** Unidad de medida de los dibujos de Office por cada píxel. */
const EMU_POR_PIXEL = 9525;
/** El eje llega más arriba que la barra mayor, para que su valor no quede encima de ella. */
const AIRE_SOBRE_LAS_BARRAS = 1.2;
/** Separa los nombres de los gráficos de cada hoja, para que no se pisen. */
const GRAFICOS_POR_HOJA = 100;

const SIN_MARCAS =
  '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>';

function titulo(texto: string): string {
  return (
    '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p>' +
    '<a:pPr><a:defRPr sz="1200" b="1"/></a:pPr>' +
    `<a:r><a:rPr lang="es-CL" sz="1200" b="1"/><a:t>${sanitizeTextContent(texto)}</a:t></a:r>` +
    '</a:p></c:rich></c:tx><c:overlay val="0"/></c:title>'
  );
}

/** Caché de la serie: con ella la vista previa dibuja el gráfico sin calcular las celdas. */
function cache(puntos: readonly (string | number)[]): string {
  const marcas = puntos
    .map((p, i) => `<c:pt idx="${i}"><c:v>${sanitizeTextContent(String(p))}</c:v></c:pt>`)
    .join('');
  return `<c:ptCount val="${puntos.length}"/>${marcas}`;
}

function etiquetasDeValor(formato: string): string {
  return (
    `<c:dLbls><c:numFmt formatCode="${sanitizeAttributeValue(formato)}" sourceLinked="0"/>` +
    '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>' +
    '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"/></a:pPr>' +
    '<a:endParaRPr lang="es-CL"/></a:p></c:txPr>' +
    '<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/>' +
    '<c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/>' +
    '<c:showBubbleSize val="0"/></c:dLbls>'
  );
}

function serie(g: Grafico): string {
  const color = sanitizeAttributeValue(g.color.replace('#', ''));
  return (
    '<c:ser><c:idx val="0"/><c:order val="0"/>' +
    `<c:tx><c:v>${sanitizeTextContent(g.serie)}</c:v></c:tx>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>` +
    '<c:invertIfNegative val="0"/>' +
    etiquetasDeValor(g.formato) +
    `<c:cat><c:strRef><c:f>${sanitizeTextContent(g.rangoEtiquetas)}</c:f>` +
    `<c:strCache>${cache(g.etiquetas)}</c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${sanitizeTextContent(g.rangoValores)}</c:f>` +
    `<c:numCache><c:formatCode>General</c:formatCode>${cache(g.valores)}</c:numCache>` +
    '</c:numRef></c:val></c:ser>'
  );
}

function ejes(g: Grafico): string {
  const horizontal = g.direccion === 'barras';
  const mayor = Math.max(0, ...g.valores);
  const maximo = mayor > 0 ? `<c:max val="${mayor * AIRE_SOBRE_LAS_BARRAS}"/>` : '';
  return (
    '<c:catAx><c:axId val="1"/>' +
    // En barras horizontales Excel parte desde abajo: se invierte para leer de arriba abajo.
    `<c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling>` +
    `<c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/>` +
    `<c:numFmt formatCode="General" sourceLinked="0"/>${SIN_MARCAS}` +
    '<c:crossAx val="2"/><c:crosses val="autoZero"/></c:catAx>' +
    '<c:valAx><c:axId val="2"/>' +
    `<c:scaling><c:orientation val="minMax"/>${maximo}<c:min val="0"/></c:scaling>` +
    `<c:delete val="1"/><c:axPos val="${horizontal ? 'b' : 'l'}"/>` +
    `<c:numFmt formatCode="General" sourceLinked="0"/>${SIN_MARCAS}` +
    '<c:crossAx val="1"/><c:crosses val="autoZero"/></c:valAx>'
  );
}

function xmlDelGrafico(g: Grafico): string {
  return (
    `${XML}<c:chartSpace xmlns:c="${ESPACIO_GRAFICO}" xmlns:a="${ESPACIO_DIBUJO}" ` +
    `xmlns:r="${ESPACIO_RELACIONES}"><c:roundedCorners val="0"/><c:chart>${titulo(g.titulo)}` +
    '<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>' +
    `<c:barChart><c:barDir val="${g.direccion === 'barras' ? 'bar' : 'col'}"/>` +
    `<c:grouping val="clustered"/><c:varyColors val="0"/>${serie(g)}` +
    '<c:gapWidth val="60"/><c:axId val="1"/><c:axId val="2"/></c:barChart>' +
    `${ejes(g)}</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>` +
    '</c:chart></c:chartSpace>'
  );
}

/** Dónde va el gráfico en la hoja y a qué parte apunta. */
function ancla(g: Grafico, numero: number): string {
  return (
    `<xdr:oneCellAnchor><xdr:from><xdr:col>${g.columna}</xdr:col><xdr:colOff>0</xdr:colOff>` +
    `<xdr:row>${g.fila}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${g.ancho * EMU_POR_PIXEL}" cy="${g.alto * EMU_POR_PIXEL}"/>` +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>' +
    `<xdr:cNvPr id="${GRAFICOS_POR_HOJA + numero}" name="Grafico ${numero}" ` +
    `descr="${sanitizeAttributeValue(g.titulo)}"/><xdr:cNvGraphicFramePr/>` +
    '</xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
    `<a:graphic><a:graphicData uri="${ESPACIO_GRAFICO}">` +
    `<c:chart xmlns:c="${ESPACIO_GRAFICO}" xmlns:r="${ESPACIO_RELACIONES}" ` +
    `r:id="rId-corexa-${numero}"/></a:graphicData></a:graphic></xdr:graphicFrame>` +
    '<xdr:clientData/></xdr:oneCellAnchor>'
  );
}

/** Agrega los gráficos a la hoja indicada (desde 0). */
export function graficosEnHoja(
  indiceHoja: number,
  graficos: readonly Grafico[],
): Feature<Contenido> {
  if (graficos.length === 0) return {};
  const partes = graficos.map((grafico, i) => ({
    grafico,
    numero: i + 1,
    archivo: `chart${indiceHoja * GRAFICOS_POR_HOJA + i + 1}.xml`,
  }));
  const enSuHoja = (xml: string, sheetIndex: number) =>
    sheetIndex === indiceHoja ? xml : undefined;
  return {
    files: {
      transform: {
        '[Content_Types].xml': {
          insert: () =>
            partes
              .map(
                (p) =>
                  `<Override PartName="/xl/charts/${p.archivo}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
              )
              .join(''),
        },
        'xl/drawings/drawing{id}.xml': {
          insert: (_opciones, { sheetIndex }) =>
            enSuHoja(partes.map((p) => ancla(p.grafico, p.numero)).join(''), sheetIndex),
        },
        'xl/drawings/_rels/drawing{id}.xml.rels': {
          insert: (_opciones, { sheetIndex }) =>
            enSuHoja(
              partes
                .map(
                  (p) =>
                    `<Relationship Id="rId-corexa-${p.numero}" Type="${ESPACIO_RELACIONES}/chart" Target="../charts/${p.archivo}"/>`,
                )
                .join(''),
              sheetIndex,
            ),
        },
      },
      write: {
        files: () =>
          Object.fromEntries(
            partes.map((p) => [`xl/charts/${p.archivo}`, xmlDelGrafico(p.grafico)]),
          ),
      },
    },
  };
}
