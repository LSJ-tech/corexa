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

/** Un PNG RGB de un solo color; cuadrado si no se dice el alto. */
export function pngDePrueba(lado: number, color: [number, number, number], alto = lado): Buffer {
  // Cada fila parte con el byte de su filtro (ninguno).
  const fila = Buffer.concat([Buffer.from([0]), Buffer.alloc(lado * 3, Buffer.from(color))]);
  // 8 bits, RGB, sin entrelazado.
  const cabecera = Buffer.concat([numero(lado), numero(alto), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([
    FIRMA,
    parte('IHDR', cabecera),
    parte('IDAT', deflateSync(Buffer.alloc(fila.length * alto, fila))),
    parte('IEND'),
  ]);
}
