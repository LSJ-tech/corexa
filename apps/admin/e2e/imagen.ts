import { crc32, deflateSync } from 'node:zlib';

/** PNG armados a mano: ninguna imagen real (ni el logo de un cliente) entra al repositorio. */
const FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const numero = (valor: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(valor);
  return bytes;
};

/** Una parte del archivo: largo, tipo, datos y CRC. */
function parte(tipo: string, datos: Buffer = Buffer.alloc(0)): Buffer {
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'latin1'), datos]);
  return Buffer.concat([numero(datos.length), cuerpo, numero(crc32(cuerpo))]);
}

/** Un PNG a partir de sus filas, cada una con el byte de su filtro por delante. */
function png(ancho: number, alto: number, filas: Buffer, conAlfa = false): Buffer {
  // 8 bits por canal, RGB (2) o RGBA (6), sin entrelazado.
  const formato = Buffer.from([8, conAlfa ? 6 : 2, 0, 0, 0]);
  const cabecera = Buffer.concat([numero(ancho), numero(alto), formato]);
  return Buffer.concat([
    FIRMA,
    parte('IHDR', cabecera),
    parte('IDAT', deflateSync(filas)),
    parte('IEND'),
  ]);
}

/** Un PNG RGB de un solo color; cuadrado si no se dice el alto. */
export function pngDePrueba(lado: number, color: [number, number, number], alto = lado): Buffer {
  // Cada fila parte con el byte de su filtro (ninguno).
  const fila = Buffer.concat([Buffer.from([0]), Buffer.alloc(lado * 3, Buffer.from(color))]);
  return png(lado, alto, Buffer.alloc(fila.length * alto, fila));
}

type Color = [number, number, number] | [number, number, number, number];

/** Un PNG pintado punto por punto, para dibujar formas; con un cuarto canal, transparente. */
export function pngPintado(
  ancho: number,
  alto: number,
  color: (x: number, y: number) => Color,
): Buffer {
  const canales = color(0, 0).length;
  const largo = 1 + ancho * canales;
  // En cero, el byte del filtro de cada fila queda en «ninguno».
  const filas = Buffer.alloc(largo * alto);
  for (let y = 0; y < alto; y += 1) {
    for (let x = 0; x < ancho; x += 1) filas.set(color(x, y), y * largo + 1 + x * canales);
  }
  return png(ancho, alto, filas, canales === 4);
}
