import { crc32, deflateRawSync } from 'node:zlib';
import writeXlsxFile, { type SheetData } from 'write-excel-file/node';

/** Encabezados de la plantilla, escritos a mano para que el test no dependa del código. */
export const ENCABEZADOS = [
  'RUT',
  'Nombre',
  'Apellido',
  'Sexo',
  'Teléfono',
  'Correo',
  'Fecha de ingreso',
  'Plan',
  'Fecha de vencimiento',
  'Activo',
  'Acepta WhatsApp',
  'Acepta correo',
];

export type Celda = string | number | boolean | Date | null;

/** Arma un `.xlsx` en memoria con las filas dadas (la primera es la de encabezados). */
export function armarExcel(filas: Celda[][]): Promise<Buffer> {
  return writeXlsxFile(filas as SheetData, { dateFormat: 'dd-mm-yyyy' }).toBuffer();
}

export interface EntradaZip {
  nombre: string;
  contenido: string | Buffer;
  /** Tamaño descomprimido que declara el archivo; por defecto, el real. */
  tamanoDeclarado?: number;
}

/** ZIP armado a mano, para fabricar archivos dañinos que ninguna planilla generaría. */
export function armarZip(entradas: EntradaZip[]): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let desplazamiento = 0;
  for (const entrada of entradas) {
    const nombre = Buffer.from(entrada.nombre);
    const original = Buffer.from(entrada.contenido);
    const comprimido = deflateRawSync(original);
    const tamano = entrada.tamanoDeclarado ?? original.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(original), 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(tamano, 22);
    local.writeUInt16LE(nombre.length, 26);
    locales.push(local, nombre, comprimido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(original), 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(tamano, 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt32LE(desplazamiento, 42);
    centrales.push(central, nombre);

    desplazamiento += local.length + nombre.length + comprimido.length;
  }

  const directorio = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...locales, directorio, fin]);
}

const ESPACIO = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELACIONES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/**
 * Libro mínimo cuya única hoja tiene el XML de filas indicado. `compartidos` arma la
 * tabla de textos compartidos, que las celdas `t="s"` referencian por posición.
 */
export function excelConHoja(sheetData: string, compartidos: string[] = []): Buffer {
  const textos = compartidos.map((texto) => `<si><t>${texto}</t></si>`).join('');
  return armarZip([
    {
      nombre: 'xl/sharedStrings.xml',
      contenido: `<sst xmlns="${ESPACIO}">${textos}</sst>`,
    },
    {
      nombre: 'xl/workbook.xml',
      contenido: `<workbook xmlns="${ESPACIO}" xmlns:r="${RELACIONES}"><sheets><sheet name="Hoja" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      nombre: 'xl/_rels/workbook.xml.rels',
      contenido: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELACIONES}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    },
    {
      nombre: 'xl/worksheets/sheet1.xml',
      contenido: `<worksheet xmlns="${ESPACIO}"><sheetData>${sheetData}</sheetData></worksheet>`,
    },
  ]);
}
