/**
 * Lector de QR del navegador. Usa BarcodeDetector si existe (Chrome en Android) y, si no
 * (Safari en iPad, escritorio), la versión de barcode-detector con su .wasm servido por el
 * propio panel, sin CDN.
 */
type Detector = (video: HTMLVideoElement) => Promise<string | null>;

interface DetectorNativo {
  detect(imagen: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface ConstructorNativo {
  new (opciones: { formats: ['qr_code'] }): DetectorNativo;
  getSupportedFormats(): Promise<readonly string[]>;
}

async function detectorNativo(): Promise<DetectorNativo | null> {
  const Nativo = (globalThis as { BarcodeDetector?: ConstructorNativo }).BarcodeDetector;
  if (Nativo === undefined) return null;
  const formatos = await Nativo.getSupportedFormats();
  return formatos.includes('qr_code') ? new Nativo({ formats: ['qr_code'] }) : null;
}

async function detectorIncluido(): Promise<DetectorNativo> {
  const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
  prepareZXingModule({
    overrides: {
      locateFile: (ruta: string, prefijo: string) =>
        ruta.endsWith('.wasm')
          ? new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).toString()
          : prefijo + ruta,
    },
  });
  return new BarcodeDetector({ formats: ['qr_code'] });
}

export async function crearLector(): Promise<Detector> {
  const detector = (await detectorNativo()) ?? (await detectorIncluido());
  return async (video) => {
    const [leido] = await detector.detect(video);
    return leido?.rawValue ?? null;
  };
}
