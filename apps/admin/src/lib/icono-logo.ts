/**
 * El ícono de Mi carnet se arma en el navegador: la imagen que elige el gimnasio no sale del
 * equipo, solo los PNG cuadrados que se dibujan desde ella.
 */

/** Una foto de 48 MP cabe; más que eso no se descomprime, porque ocupa cientos de MB. */
const MAXIMO_PIXELES = 60_000_000;

/** PNG, JPEG o WebP según sus primeros bytes: el tipo que declara el archivo no basta. */
async function esImagenAdmitida(archivo: File): Promise<boolean> {
  const bytes = new Uint8Array(await archivo.slice(0, 12).arrayBuffer());
  const inicio = String.fromCodePoint(...bytes);
  return (
    inicio.startsWith('\u0089PNG\r\n\u001A\n') ||
    inicio.startsWith('\u00FF\u00D8\u00FF') ||
    (inicio.startsWith('RIFF') && inicio.endsWith('WEBP'))
  );
}

/** Los píxeles que dice tener: el elemento de imagen los informa sin descomprimirla. */
function pixelesDe(archivo: File): Promise<number> {
  const url = URL.createObjectURL(archivo);
  const imagen = new Image();
  return new Promise<number>((resolver, rechazar) => {
    imagen.onload = () => {
      resolver(imagen.naturalWidth * imagen.naturalHeight);
    };
    imagen.onerror = () => {
      rechazar(new Error('No es una imagen.'));
    };
    imagen.src = url;
  }).finally(() => {
    URL.revokeObjectURL(url);
  });
}

/** La imagen ya derecha (según su EXIF), o `null` si no se puede leer. */
export async function leerImagen(archivo: File): Promise<ImageBitmap | null> {
  try {
    if (!(await esImagenAdmitida(archivo))) return null;
    if ((await pixelesDe(archivo)) > MAXIMO_PIXELES) return null;
    return await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
}

/**
 * Un PNG cuadrado y sin transparencia, en base64. La imagen va centrada y con `tamano` 100 entra
 * completa; sobre 100 se recorta por los bordes.
 */
export function dibujarIcono(
  imagen: ImageBitmap,
  lado: 192 | 512,
  { fondo, tamano }: { fondo: string; tamano: number },
): Promise<string> {
  const lienzo = document.createElement('canvas');
  lienzo.width = lado;
  lienzo.height = lado;
  const contexto = lienzo.getContext('2d', { alpha: false });
  if (contexto === null) return Promise.reject(new Error('El navegador no puede dibujar.'));
  contexto.fillStyle = fondo;
  contexto.fillRect(0, 0, lado, lado);
  contexto.imageSmoothingQuality = 'high';
  const escala = (lado * tamano) / 100 / Math.max(imagen.width, imagen.height);
  const ancho = imagen.width * escala;
  const alto = imagen.height * escala;
  contexto.drawImage(imagen, (lado - ancho) / 2, (lado - alto) / 2, ancho, alto);
  const url = lienzo.toDataURL('image/png');
  return Promise.resolve(url.slice(url.indexOf(',') + 1));
}
