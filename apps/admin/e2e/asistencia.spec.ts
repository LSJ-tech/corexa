import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { esquemaCodigoSocio, MENSAJES_INGRESO } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import { fijarBloqueo, socioDelEstado } from './bloqueo';
import { entrarComoAdmin, irAlMenu } from './datos';

/** Video de la cámara falsa de Chromium: muestra el QR que se escriba en este archivo. */
const VIDEO = join(tmpdir(), 'corexa-e2e-qr.y4m');
const ANCHO = 640;
const ALTO = 480;

function escribirVideo(contenido: string): void {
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

test.use({
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${VIDEO}`,
    ],
  },
});

const captura = async (page: Page, nombre: string) => {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${nombre}.png`, fullPage: true });
};

/** Deja este navegador como tablet de entrada: la sesión del panel se cierra. */
async function activarTablet(page: Page): Promise<void> {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await page.getByRole('button', { name: 'Activar en este equipo' }).click();
  await captura(page, 'a-tablets');
  await page.getByRole('button', { name: 'Activar y cerrar mi sesión' }).click();
  await expect(page).toHaveURL(/\/tablet$/);
}

test('activar la tablet, leer el QR de un socio y verlo en el panel', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  const codigo = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await page.getByRole('link', { name: /Francisca Araya/ }).click();
  const { contenido, nombre, apellido } = esquemaCodigoSocio.parse(await (await codigo).json());
  await expect(page.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  await captura(page, 'a-ficha');
  await page.getByRole('link', { name: 'Imprimir tarjeta' }).click();
  await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  await captura(page, 'a-tarjeta');
  escribirVideo(contenido);

  await activarTablet(page);
  await expect(page.getByRole('status')).toContainText('¡Te damos la bienvenida, Francisca!', {
    timeout: 30_000,
  });
  await expect(page.getByText(apellido)).toHaveCount(0);
  await captura(page, 'a-tablet');

  await entrarComoAdmin(page);
  // Al menos una (la de esta tablet): otros tests del día también marcan asistencia y este puede
  // correr después de ellos, porque Playwright agrupa los tests por las opciones del navegador.
  await expect(page.getByRole('link', { name: /Asistencias de hoy/ })).toContainText(
    /Asistencias de hoy:?\s*[1-9]\d*/,
  );
  await captura(page, 'a-dashboard');
  await irAlMenu(page, 'Asistencia');
  await expect(page.getByRole('link', { name: new RegExp(`${nombre} ${apellido}`) })).toContainText(
    'Tablet',
  );
  await captura(page, 'a-hoy');
  await page.getByRole('link', { name: 'Reportes' }).click();
  await expect(page.getByRole('heading', { name: 'Ingresos por día' })).toBeVisible();
  await captura(page, 'a-reportes');
  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  expect((await descarga).suggestedFilename()).toContain('asistencia-');
});

test('con el bloqueo encendido, la tablet rechaza a quien debe sin decir quién es', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const { fila } = await socioDelEstado(page, /Morosos/, 'Moroso');
  const codigo = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await fila.getByRole('link').first().click();
  const { contenido, nombre, apellido } = esquemaCodigoSocio.parse(await (await codigo).json());
  escribirVideo(contenido);

  await fijarBloqueo(page, true);
  try {
    await activarTablet(page);
    const pantalla = page.getByRole('status');
    await expect(pantalla).toHaveText(MENSAJES_INGRESO.tabletNoHabilitado, { timeout: 30_000 });
    await captura(page, 'a-tablet-rechazo');
    await expect(page.getByText(nombre)).toHaveCount(0);
    await expect(page.getByText(apellido)).toHaveCount(0);
  } finally {
    // La tablet cerró la sesión: hay que volver a entrar para apagar el bloqueo.
    await entrarComoAdmin(page);
    await fijarBloqueo(page, false);
  }
});
