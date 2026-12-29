import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';

/** Video de la cámara falsa de Chromium: muestra el QR que se escriba en este archivo. */
export const VIDEO = join(tmpdir(), 'corexa-e2e-qr.y4m');
const ANCHO = 640;
const ALTO = 480;

export function escribirVideo(contenido: string): void {
  const { modules } = QRCode.create(contenido, { errorCorrectionLevel: 'M' });
  const escala = 10;
  const lado = modules.size * escala;
  const luz = Buffer.alloc(ANCHO * ALTO, 255);
  for (let y = 0; y < lado; y += 1) {
    for (let x = 0; x < lado; x += 1) {
      if (modules.data[Math.floor(y / escala) * modules.size + Math.floor(x / escala)]) {
        luz[(y + (ALTO - lado) / 2) * ANCHO + x + (ANCHO - lado) / 2] = 0;
      }
    }
  }
  const color = Buffer.alloc((ANCHO / 2) * (ALTO / 2) * 2, 128);
  const cuadro = Buffer.concat([Buffer.from('FRAME\n'), luz, color]);
  const cabecera = Buffer.from(`YUV4MPEG2 W${ANCHO} H${ALTO} F10:1 Ip A1:1 C420jpeg\n`);
  writeFileSync(VIDEO, Buffer.concat([cabecera, cuadro, cuadro]));
}

export const OPCIONES_CAMARA = {
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${VIDEO}`,
    ],
  },
};
