import { crc32, inflateSync } from 'node:zlib';

/**
 * Revisa un PNG que llega del navegador y lo deja solo con las partes que dibujan la imagen:
 * los textos, datos de la cámara y lo que venga pegado al final no se guardan.
 */
const FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Profundidades de bits que la norma admite para cada tipo de color, y sus canales. */
const COLORES: Record<number, { canales: number; bits: readonly number[] }> = {
  0: { canales: 1, bits: [1, 2, 4, 8, 16] },
  2: { canales: 3, bits: [8, 16] },
  3: { canales: 1, bits: [1, 2, 4, 8] },
  4: { canales: 2, bits: [8, 16] },
  6: { canales: 4, bits: [8, 16] },
};
const PALETA = 3;

/** Las que acompañan a la imagen: van una sola vez y con el largo de la norma. */
const AUXILIARES: Record<string, (largo: number) => boolean> = {
  sRGB: (largo) => largo === 1,
  gAMA: (largo) => largo === 4,
  PLTE: (largo) => largo > 0 && largo <= 768 && largo % 3 === 0,
  tRNS: (largo) => largo <= 256,
};

interface Parte {
  tipo: string;
  datos: Buffer;
  /** La parte completa, tal como venía. */
  bytes: Buffer;
}

/** Las partes hasta IEND; `null` si no es PNG, está cortado o algún CRC no calza. */
function partesDe(png: Buffer): Parte[] | null {
  if (!png.subarray(0, FIRMA.length).equals(FIRMA)) return null;
  const partes: Parte[] = [];
  let inicio = FIRMA.length;
  // Cada parte: largo (4), tipo (4), datos y CRC (4).
  while (inicio + 12 <= png.length) {
    const fin = inicio + 12 + png.readUInt32BE(inicio);
    if (fin > png.length) return null;
    if (crc32(png.subarray(inicio + 4, fin - 4)) !== png.readUInt32BE(fin - 4)) return null;
    const tipo = png.toString('latin1', inicio + 4, inicio + 8);
    const datos = png.subarray(inicio + 8, fin - 4);
    partes.push({ tipo, datos, bytes: png.subarray(inicio, fin) });
    if (tipo === 'IEND') return datos.length === 0 ? partes : null;
    inicio = fin;
  }
  return null;
}

/** Lo que debe medir la imagen descomprimida, o `null` si el IHDR no sirve. */
function tamanoInflado(ihdr: Buffer, lado: number): number | null {
  if (ihdr.length !== 13 || ihdr.readUInt32BE(0) !== lado || ihdr.readUInt32BE(4) !== lado) {
    return null;
  }
  const bits = ihdr.readUInt8(8);
  const color = COLORES[ihdr.readUInt8(9)];
  // Compresión, filtro y entrelazado: los tres en cero.
  if (!color?.bits.includes(bits) || ihdr.readUIntBE(10, 3) !== 0) return null;
  // Cada fila lleva además el byte que dice su filtro.
  return (1 + Math.ceil((lado * color.canales * bits) / 8)) * lado;
}

/** Con `info`, Node entrega también cuánto leyó; sus tipos no lo dicen. */
interface Inflado {
  buffer: Buffer;
  engine: { bytesWritten: number };
}

function seInflaA(comprimido: Buffer, esperado: number): boolean {
  try {
    // Con el tope, un archivo que se infla a cientos de MB se corta sin ocupar memoria.
    const opciones = { maxOutputLength: esperado, info: true };
    const { buffer, engine } = inflateSync(comprimido, opciones) as unknown as Inflado;
    // Si no leyó todo, sobran bytes después de los píxeles: ahí no va nada de la imagen.
    return buffer.length === esperado && engine.bytesWritten === comprimido.length;
  } catch {
    return false;
  }
}

function auxiliaresValidas(partes: Parte[], usaPaleta: boolean): boolean {
  const vistas = new Set<string>();
  for (const { tipo, datos } of partes) {
    // La paleta tiene que venir antes de los píxeles que la usan.
    if (tipo === 'IDAT' && usaPaleta && !vistas.has('PLTE')) return false;
    const largoValido = AUXILIARES[tipo];
    if (largoValido === undefined) continue;
    if (vistas.has(tipo) || !largoValido(datos.length)) return false;
    vistas.add(tipo);
  }
  return true;
}

export function limpiarPng(datos: Buffer, lado: 192 | 512): Buffer<ArrayBuffer> | null {
  const [ihdr, ...resto] = partesDe(datos) ?? [];
  if (ihdr?.tipo !== 'IHDR' || resto.some((p) => p.tipo === 'IHDR')) return null;
  const esperado = tamanoInflado(ihdr.datos, lado);
  if (esperado === null || !auxiliaresValidas(resto, ihdr.datos.readUInt8(9) === PALETA)) {
    return null;
  }
  const pixeles = resto.filter((p) => p.tipo === 'IDAT').map((p) => p.datos);
  if (!seInflaA(Buffer.concat(pixeles), esperado)) return null;
  const utiles = resto.filter(
    (p) => p.tipo === 'IDAT' || p.tipo === 'IEND' || p.tipo in AUXILIARES,
  );
  return Buffer.concat([FIRMA, ihdr.bytes, ...utiles.map((p) => p.bytes)]);
}
