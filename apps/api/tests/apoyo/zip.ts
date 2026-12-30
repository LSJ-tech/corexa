import { inflateRawSync } from 'node:zlib';

const FIN_DEL_DIRECTORIO = 0x06054b50;

/** Partes de un `.xlsx` como texto, para revisar el XML que no muestra un lector de planillas. */
export function partesDelZip(zip: Buffer): Map<string, string> {
  let fin = zip.length - 22;
  while (zip.readUInt32LE(fin) !== FIN_DEL_DIRECTORIO) fin -= 1;
  const partes = new Map<string, string>();
  let entrada = zip.readUInt32LE(fin + 16);
  for (let i = 0; i < zip.readUInt16LE(fin + 10); i += 1) {
    const metodo = zip.readUInt16LE(entrada + 10);
    const comprimidos = zip.readUInt32LE(entrada + 20);
    const largoNombre = zip.readUInt16LE(entrada + 28);
    const local = zip.readUInt32LE(entrada + 42);
    const nombre = zip.toString('utf8', entrada + 46, entrada + 46 + largoNombre);
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const datos = zip.subarray(inicio, inicio + comprimidos);
    partes.set(nombre, (metodo === 0 ? datos : inflateRawSync(datos)).toString('utf8'));
    entrada += 46 + largoNombre + zip.readUInt16LE(entrada + 30) + zip.readUInt16LE(entrada + 32);
  }
  return partes;
}
