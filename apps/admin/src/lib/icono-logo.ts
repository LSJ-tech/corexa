/**
 * El ícono de Mi carnet se arma en el navegador: la imagen que elige el gimnasio no sale del
 * equipo, solo los PNG cuadrados que se dibujan desde ella.
 */

/** Una foto de 48 MP cabe; más que eso no se descomprime, porque ocupa cientos de MB. */
const MAXIMO_PIXELES = 60_000_000;

/** Al leerla se achica hasta cerca de este lado, sobre lo que necesita el ícono más grande. */
const LADO_DE_TRABAJO = 1024;

/** El "Tamaño" con que parte cada imagen elegida. */
export const TAMANO_INICIAL = 86;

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

interface Opciones {
  fondo: string;
  tamano: number;
}

/** Un lienzo sin transparencia, ya pintado con el color de fondo. */
function lienzoConFondo(ancho: number, alto: number, fondo: string): CanvasRenderingContext2D {
  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;
  const contexto = lienzo.getContext('2d', { alpha: false });
  if (contexto === null) throw new Error('El navegador no puede dibujar.');
  contexto.fillStyle = fondo;
  contexto.fillRect(0, 0, ancho, alto);
  contexto.imageSmoothingQuality = 'high';
  return contexto;
}

/** La imagen completa a esa escala y con su esquina en (`x`, `y`). */
function pintar(
  contexto: CanvasRenderingContext2D,
  imagen: ImageBitmap,
  escala: number,
  x: number,
  y: number,
): void {
  const ancho = imagen.width * escala;
  const alto = imagen.height * escala;
  contexto.drawImage(reducir(imagen, Math.max(ancho, alto)), x, y, ancho, alto);
}

function enBase64(lienzo: HTMLCanvasElement): string {
  const url = lienzo.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1);
}

/**
 * El PNG de 192, cuadrado, en base64: el del iPhone y el del carnet. La imagen va centrada y con
 * `tamano` 100 entra completa; sobre 100 se recorta por los bordes.
 */
export function dibujarIcono(imagen: ImageBitmap, { fondo, tamano }: Opciones): Promise<string> {
  return new Promise((resolver) => {
    const lado = 192;
    const contexto = lienzoConFondo(lado, lado, fondo);
    const escala = (lado * tamano) / 100 / Math.max(imagen.width, imagen.height);
    const x = (lado - imagen.width * escala) / 2;
    const y = (lado - imagen.height * escala) / 2;
    pintar(contexto, imagen, escala, x, y);
    resolver(enBase64(contexto.canvas));
  });
}

/** Lo visible se busca en una copia chica: alcanza para ubicarlo y es rápido en un celular. */
const LADO_DE_MEDICION = 256;

/** Lo que un canal debe alejarse del fondo para contar: menos es el halo de un JPG. */
const DIFERENCIA_VISIBLE = 24;

/** Los píxeles que se distinguen del fondo, que es un color `#rrggbb`. */
function pixelesVisibles({ data, width }: ImageData, fondo: string): { x: number; y: number }[] {
  const canales = [1, 3, 5].map((i) => Number.parseInt(fondo.slice(i, i + 2), 16));
  const visibles: { x: number; y: number }[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if (canales.some((canal, c) => Math.abs((data[i + c] ?? 0) - canal) > DIFERENCIA_VISIBLE)) {
      visibles.push({ x: (i / 4) % width, y: Math.floor(i / 4 / width) });
    }
  }
  return visibles;
}

interface Visible {
  x: number;
  y: number;
  radio: number;
}

/**
 * El centro de la caja que encierra lo visible y la distancia hasta su punto más lejano, en
 * píxeles de la imagen. Sin nada visible, cuenta la imagen completa.
 */
function medirVisible(imagen: ImageBitmap, fondo: string): Visible {
  const reduccion = Math.min(1, LADO_DE_MEDICION / Math.max(imagen.width, imagen.height));
  const ancho = Math.max(1, Math.round(imagen.width * reduccion));
  const alto = Math.max(1, Math.round(imagen.height * reduccion));
  const contexto = lienzoConFondo(ancho, alto, fondo);
  contexto.drawImage(reducir(imagen, Math.max(ancho, alto)), 0, 0, ancho, alto);
  const visibles = pixelesVisibles(contexto.getImageData(0, 0, ancho, alto), fondo);
  if (visibles.length === 0) {
    const radio = Math.hypot(imagen.width, imagen.height) / 2;
    return { x: imagen.width / 2, y: imagen.height / 2, radio };
  }
  let [izquierda, arriba, derecha, abajo] = [ancho, alto, 0, 0];
  for (const { x, y } of visibles) {
    izquierda = Math.min(izquierda, x);
    derecha = Math.max(derecha, x + 1);
    arriba = Math.min(arriba, y);
    abajo = Math.max(abajo, y + 1);
  }
  const centro = { x: (izquierda + derecha) / 2, y: (arriba + abajo) / 2 };
  // Lo que mide en la imagen un píxel de la copia.
  const pasoX = imagen.width / ancho;
  const pasoY = imagen.height / alto;
  let radio = 0;
  for (const { x, y } of visibles) {
    // Hasta su esquina más lejana, para que no se corte ni medio píxel.
    const dx = (Math.abs(x + 0.5 - centro.x) + 0.5) * pasoX;
    const dy = (Math.abs(y + 0.5 - centro.y) + 0.5) * pasoY;
    radio = Math.max(radio, Math.hypot(dx, dy));
  }
  return { x: centro.x * pasoX, y: centro.y * pasoY, radio };
}

const medidas = new WeakMap<ImageBitmap, { fondo: string; visible: Visible }>();

/** La medición se guarda: solo cambia con el fondo, y «Tamaño» redibuja en cada paso. */
function visibleEn(imagen: ImageBitmap, fondo: string): Visible {
  const previa = medidas.get(imagen);
  if (previa?.fondo === fondo) return previa.visible;
  const visible = medirVisible(imagen, fondo);
  medidas.set(imagen, { fondo, visible });
  return visible;
}

/** Android solo garantiza mostrar el círculo central: el 61 % del lado. */
const RADIO_SEGURO = 0.305;

/**
 * El PNG de 512, en base64, para el círculo de Android: lo visible de la imagen, centrado y
 * llenando la zona segura. Sobre el tamaño inicial ya no crece, porque se cortaría.
 */
export function dibujarIconoAndroid(
  imagen: ImageBitmap,
  { fondo, tamano }: Opciones,
): Promise<string> {
  return new Promise((resolver) => {
    const lado = 512;
    const visible = visibleEn(imagen, fondo);
    const radio = RADIO_SEGURO * lado * Math.min(1, tamano / TAMANO_INICIAL);
    const escala = radio / visible.radio;
    const contexto = lienzoConFondo(lado, lado, fondo);
    pintar(contexto, imagen, escala, lado / 2 - visible.x * escala, lado / 2 - visible.y * escala);
    resolver(enBase64(contexto.canvas));
  });
}
