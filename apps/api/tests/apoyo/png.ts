import { crc32, deflateSync } from 'node:zlib';

/** PNG armados a mano para las pruebas: ninguna imagen real entra al repositorio. */
export const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const numero = (valor: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(valor);
  return bytes;
};

/** Una parte del archivo: largo, tipo, datos y CRC. */
export function parte(tipo: string, datos: Buffer = Buffer.alloc(0)): Buffer {
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'latin1'), datos]);
  return Buffer.concat([numero(datos.length), cuerpo, numero(crc32(cuerpo))]);
}

export function ihdr(
  ancho: number,
  alto: number,
  { bits = 8, color = 2, entrelazado = 0 } = {},
): Buffer {
  const resto = Buffer.from([bits, color, 0, 0, entrelazado]);
  return parte('IHDR', Buffer.concat([numero(ancho), numero(alto), resto]));
}

export function armarPng(...partes: Buffer[]): Buffer {
  return Buffer.concat([FIRMA_PNG, ...partes]);
}

/** Un PNG cuadrado RGB de 8 bits con estas filas ya sin comprimir (cada una con su filtro). */
export function pngDeFilas(lado: number, filas: Buffer): Buffer {
  return armarPng(ihdr(lado, lado), parte('IDAT', deflateSync(filas)), parte('IEND'));
}

/** Un PNG cuadrado de un solo color. */
export function pngLiso(lado: number, color: [number, number, number] = [20, 90, 200]): Buffer {
  const fila = Buffer.concat([Buffer.from([0]), Buffer.alloc(lado * 3, Buffer.from(color))]);
  return pngDeFilas(lado, Buffer.concat(Array.from({ length: lado }, () => fila)));
}
