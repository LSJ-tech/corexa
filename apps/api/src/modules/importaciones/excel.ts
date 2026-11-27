import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';
import writeXlsxFile from 'write-excel-file/node';
import { COLUMNAS_IMPORTACION } from './validar.js';

/**
 * Lectura de la planilla subida y plantilla descargable. El archivo no es de fiar:
 * un `.xlsx` es un ZIP, y uno pequeño y dañino puede ocupar gigabytes al abrirlo.
 * Por eso, antes de entregarlo al lector, se acota lo que descomprime y las posiciones
 * de sus filas y columnas; y se lee en un hilo aparte, con memoria y tiempo limitados.
 * El límite del hilo no basta solo: una asignación enorme de golpe bota todo el proceso,
 * y al entregar las filas cada celda recibe su propia copia del texto, ya sin límite.
 * Se lee un archivo a la vez, porque el servidor tiene poca memoria.
 * Las fórmulas nunca se evalúan: el lector solo toma el último valor guardado.
 */

/** Lo que se registra de una falla: nunca el mensaje de la librería, que puede citar celdas. */
export interface CausaLectura {
  origen: 'archivo' | 'lector' | 'hilo' | 'tiempo';
  nombre?: string;
  codigo?: string;
}

/** El mensaje lo lee el usuario final; `cause` es para el log. */
export class ErrorLecturaExcel extends Error {
  override name = 'ErrorLecturaExcel';

  constructor(mensaje: string, causa?: CausaLectura) {
    super(mensaje, { cause: causa });
  }
}

/** Ya se está leyendo otro archivo. */
export class ErrorLecturaOcupada extends ErrorLecturaExcel {
  override name = 'ErrorLecturaOcupada';

  constructor() {
    super('Hay otra importación en curso, intenta en un momento.');
  }
}

function causaDe(origen: CausaLectura['origen'], error: unknown): CausaLectura {
  const { name, code } = (error ?? {}) as { name?: string; code?: string };
  return { origen, nombre: name, codigo: code };
}

const MENSAJE_NO_LEGIBLE =
  'No pudimos leer el archivo. Verifica que sea un Excel (.xlsx) y que no esté dañado.';
const MENSAJE_DEMASIADO_GRANDE =
  'El archivo tiene demasiado contenido. Copia tus socios en la plantilla y vuelve a intentarlo.';
const MENSAJE_TARDO_DEMASIADO =
  'El archivo tardó demasiado en leerse. Intenta nuevamente en un momento.';

const MAX_BYTES_DESCOMPRIMIDOS = 10 * 1024 * 1024;
const MAX_ENTRADAS = 1000;
const MAX_FILAS_HOJA = 20_000;
const MAX_COLUMNAS_HOJA = 100;
const MEMORIA_MAXIMA_MB = 192;
const TIEMPO_MAXIMO_MS = 20_000;
const MAX_LARGO_TEXTO = 1_000;
const MAX_TEXTO_TOTAL = 2_000_000;

const FIRMA_ARCHIVO = 0x04034b50;
const FIRMA_ENTRADA = 0x02014b50;
const FIRMA_FIN = 0x06054b50;
const FIRMA_ZIP64 = 0x07064b50;
const SIN_COMPRIMIR = 0;
const COMPRIMIDO_DEFLATE = 8;

/** Atributo `r` (con o sin prefijo): la posición de una fila o de una celda. */
const ATRIBUTO_POSICION = /(?<![\w.-])(?<!xmlns:)r\s*=\s*/g;
const VALOR_POSICION = /^(["'])([A-Z]{0,3})(\d{1,7})\1/;
const ELEMENTO_FILA = /<(?:[\w.-]+:)?row(?![\w.-])/g;

function numeroDeColumna(letras: string): number {
  let numero = 0;
  for (const letra of letras) numero = numero * 26 + (letra.codePointAt(0) ?? 0) - 64;
  return numero;
}

function posicionAceptable(texto: string): boolean {
  const valor = VALOR_POSICION.exec(texto);
  return (
    valor !== null &&
    numeroDeColumna(valor[2] ?? '') <= MAX_COLUMNAS_HOJA &&
    Number(valor[3]) <= MAX_FILAS_HOJA
  );
}

/**
 * El lector crea una lista tan larga como la fila o columna más lejana que se declare:
 * `<row r="100000000">` bastaría para agotar la memoria. Se exige que toda hoja use
 * posiciones normales y dentro de los límites.
 */
function verificarPosiciones(xml: string): void {
  let filas = 0;
  const elementos = xml.matchAll(ELEMENTO_FILA);
  while (elementos.next().done !== true) {
    filas += 1;
    if (filas > MAX_FILAS_HOJA) throw new ErrorLecturaExcel(MENSAJE_DEMASIADO_GRANDE);
  }
  for (const atributo of xml.matchAll(ATRIBUTO_POSICION)) {
    const inicio = atributo.index + atributo[0].length;
    if (!posicionAceptable(xml.slice(inicio, inicio + 16))) {
      throw new ErrorLecturaExcel(MENSAJE_DEMASIADO_GRANDE);
    }
  }
}

/** Posición del registro final del ZIP. Rechaza lo que no sea un ZIP corriente. */
function finDelDirectorio(zip: Buffer): number {
  if (zip.length < 22 || zip.readUInt32LE(0) !== FIRMA_ARCHIVO) {
    throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE);
  }
  let fin = zip.length - 22;
  while (fin > 0 && zip.readUInt32LE(fin) !== FIRMA_FIN) fin -= 1;
  const esZip64 = fin >= 20 && zip.readUInt32LE(fin - 20) === FIRMA_ZIP64;
  if (zip.readUInt32LE(fin) !== FIRMA_FIN || esZip64) {
    throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE);
  }
  return fin;
}

/** Revisa una entrada del directorio y devuelve el total descomprimido acumulado. */
function verificarEntrada(zip: Buffer, posicion: number, acumulado: number): number {
  if (zip.readUInt32LE(posicion) !== FIRMA_ENTRADA) {
    throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE);
  }
  const metodo = zip.readUInt16LE(posicion + 10);
  const comprimido = zip.readUInt32LE(posicion + 20);
  const declarado = zip.readUInt32LE(posicion + 24);
  const local = zip.readUInt32LE(posicion + 42);
  if (metodo !== SIN_COMPRIMIR && metodo !== COMPRIMIDO_DEFLATE) {
    throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE);
  }
  const total = acumulado + (metodo === COMPRIMIDO_DEFLATE ? declarado : comprimido);
  if (total > MAX_BYTES_DESCOMPRIMIDOS) throw new ErrorLecturaExcel(MENSAJE_DEMASIADO_GRANDE);

  const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  let contenido = zip.subarray(inicio, inicio + comprimido);
  if (metodo === COMPRIMIDO_DEFLATE) {
    contenido = inflateRawSync(contenido, { maxOutputLength: Math.max(declarado, 1) });
    if (contenido.length !== declarado) throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE);
  }
  // El lector solo toma filas de un XML con `sheetData`.
  if (contenido.includes('sheetData')) verificarPosiciones(contenido.toString('utf8'));
  return total;
}

/**
 * Recorre el directorio del ZIP (el mismo que usa el lector), exige que cada entrada
 * descomprima exactamente lo que declara, con un máximo para el total, y revisa las
 * posiciones de las hojas.
 */
function verificarZip(zip: Buffer): void {
  const fin = finDelDirectorio(zip);
  const entradas = zip.readUInt16LE(fin + 8);
  if (entradas > MAX_ENTRADAS) throw new ErrorLecturaExcel(MENSAJE_DEMASIADO_GRANDE);

  let posicion = zip.readUInt32LE(fin + 16);
  let total = 0;
  for (let i = 0; i < entradas; i += 1) {
    total = verificarEntrada(zip, posicion, total);

    posicion +=
      46 +
      zip.readUInt16LE(posicion + 28) +
      zip.readUInt16LE(posicion + 30) +
      zip.readUInt16LE(posicion + 32);
  }
}

/**
 * Código del hilo lector. Va como texto para que funcione igual con `tsx`, Vitest y
 * el código compilado, sin un archivo aparte que resolver. Usa la variante
 * `universal` porque abre el ZIP por su directorio, el mismo que se verificó.
 */
const CODIGO_LECTOR = `
const { parentPort, workerData } = require('node:worker_threads');
const { readSheet } = require(workerData.lector);

// postMessage copia el texto en cada celda que lo usa: se mide antes de enviar.
function excedida(filas) {
  let total = 0;
  for (const fila of filas) {
    for (const celda of fila) {
      if (typeof celda !== 'string') continue;
      total += celda.length;
      if (celda.length > workerData.maxLargo || total > workerData.maxTotal) return true;
    }
  }
  return false;
}

readSheet(workerData.contenido).then(
  (filas) => parentPort.postMessage(excedida(filas) ? { excedida: true } : { filas }),
  (error) => parentPort.postMessage({ error: { name: error.name, code: error.code } }),
);
`;

const rutaLector = createRequire(import.meta.url).resolve('read-excel-file/universal');

interface RespuestaLector {
  filas?: unknown[][];
  excedida?: boolean;
  error?: unknown;
}

async function leerEnHilo(contenido: Buffer, tiempoMaximoMs: number): Promise<unknown[][]> {
  const hilo = new Worker(CODIGO_LECTOR, {
    eval: true,
    execArgv: [],
    env: {},
    workerData: {
      lector: rutaLector,
      contenido: new Uint8Array(contenido),
      maxLargo: MAX_LARGO_TEXTO,
      maxTotal: MAX_TEXTO_TOTAL,
    },
    resourceLimits: { maxOldGenerationSizeMb: MEMORIA_MAXIMA_MB },
  });
  let limite: NodeJS.Timeout | undefined;
  try {
    return await new Promise<unknown[][]>((resolver, rechazar) => {
      const fallar = (mensaje: string, causa?: CausaLectura) => {
        rechazar(new ErrorLecturaExcel(mensaje, causa));
      };
      // El plazo corre desde que arranca el hilo.
      limite = setTimeout(() => {
        fallar(MENSAJE_TARDO_DEMASIADO, { origen: 'tiempo' });
      }, tiempoMaximoMs);

      hilo.once('message', ({ filas, excedida, error }: RespuestaLector) => {
        if (filas !== undefined) resolver(filas);
        else if (excedida === true) fallar(MENSAJE_DEMASIADO_GRANDE);
        else fallar(MENSAJE_NO_LEGIBLE, causaDe('lector', error));
      });
      hilo.once('error', (error: Error & { code?: string }) => {
        const sinMemoria = error.code === 'ERR_WORKER_OUT_OF_MEMORY';
        fallar(sinMemoria ? MENSAJE_DEMASIADO_GRANDE : MENSAJE_NO_LEGIBLE, causaDe('hilo', error));
      });
      hilo.once('exit', (codigo) => {
        // Sin efecto si ya se respondió.
        fallar(MENSAJE_NO_LEGIBLE, { origen: 'hilo', codigo: String(codigo) });
      });
    });
  } finally {
    clearTimeout(limite);
    // Se espera a que el hilo termine: recién entonces su memoria queda libre.
    await hilo.terminate();
  }
}

let leyendo = false;

/**
 * Filas de la primera hoja. Lanza `ErrorLecturaExcel` si el archivo no sirve y
 * `ErrorLecturaOcupada` si ya se está leyendo otro.
 */
export async function leerExcel(
  buffer: Buffer,
  { tiempoMaximoMs = TIEMPO_MAXIMO_MS }: { tiempoMaximoMs?: number } = {},
): Promise<unknown[][]> {
  if (leyendo) throw new ErrorLecturaOcupada();
  leyendo = true;
  try {
    try {
      verificarZip(buffer);
    } catch (error) {
      if (error instanceof ErrorLecturaExcel) throw error;
      // Posiciones fuera del archivo o datos comprimidos inválidos: está dañado.
      throw new ErrorLecturaExcel(MENSAJE_NO_LEGIBLE, causaDe('archivo', error));
    }
    return await leerEnHilo(buffer, tiempoMaximoMs);
  } finally {
    leyendo = false;
  }
}

/** Plantilla descargable: solo los encabezados. */
export function plantillaExcel(): Promise<Buffer> {
  return writeXlsxFile(
    [COLUMNAS_IMPORTACION.map((columna) => ({ value: columna, fontWeight: 'bold' as const }))],
    { sheet: 'Socios', columns: COLUMNAS_IMPORTACION.map(() => ({ width: 22 })) },
  ).toBuffer();
}
