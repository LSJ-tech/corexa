/**
 * El ícono de Mi carnet se arma en el navegador: la imagen que elige el gimnasio no sale del
 * equipo, solo los PNG cuadrados que se dibujan desde ella.
 */

/** Una foto de 48 MP cabe; más que eso no se descomprime, porque ocupa cientos de MB. */
const MAXIMO_PIXELES = 60_000_000;

/** Al leerla se achica hasta cerca de este lado, sobre lo que necesita el ícono más grande. */
const LADO_DE_TRABAJO = 1024;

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

/**
 * La achica de a mitades mientras su lado mayor no baje de `meta`. De una sola vez, Firefox se
 * salta píxeles y deja los bordes dentados.
 */
function reducir(
  imagen: ImageBitmap | HTMLCanvasElement,
  meta: number,
): ImageBitmap | HTMLCanvasElement {
  let actual = imagen;
  while (Math.max(actual.width, actual.height) / 2 >= meta) {
    const mitad = document.createElement('canvas');
    mitad.width = Math.max(1, Math.round(actual.width / 2));
    mitad.height = Math.max(1, Math.round(actual.height / 2));
    const contexto = mitad.getContext('2d');
    if (contexto === null) return actual;
    contexto.drawImage(actual, 0, 0, mitad.width, mitad.height);
    actual = mitad;
  }
  return actual;
}

/** La imagen ya derecha (el navegador aplica su EXIF), o `null` si no se puede leer. */
export async function leerImagen(archivo: File): Promise<ImageBitmap | null> {
  try {
    if (!(await esImagenAdmitida(archivo))) return null;
    if ((await pixelesDe(archivo)) > MAXIMO_PIXELES) return null;
    const original = await createImageBitmap(archivo);
    // Una sola vez y no en cada ajuste: una foto grande ocupa cientos de MB.
    const reducida = reducir(original, LADO_DE_TRABAJO);
    if (reducida === original) return original;
    original.close();
    return await createImageBitmap(reducida);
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
  const reducida = reducir(imagen, Math.max(ancho, alto));
  contexto.drawImage(reducida, (lado - ancho) / 2, (lado - alto) / 2, ancho, alto);
  const url = lienzo.toDataURL('image/png');
  return Promise.resolve(url.slice(url.indexOf(',') + 1));
}
