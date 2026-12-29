import { expect, type Page } from '@playwright/test';
import { ADMIN_COSMOS, entrar, irAlMenu } from './datos';

/**
 * Lo que comparten las pruebas del logo: subirlo y quitarlo desde Configuración, y mirar el
 * color de una imagen.
 */

export const vista = (page: Page) => page.getByRole('img', { name: 'Vista previa del ícono' });
export const elegir = (page: Page) => page.getByRole('button', { name: 'Elegir imagen' });
export const guardar = (page: Page) => page.getByRole('button', { name: 'Guardar logo' });
export const quitar = (page: Page) => page.getByRole('button', { name: 'Quitar logo' });

export async function abrirConfiguracion(
  page: Page,
  correo = ADMIN_COSMOS,
  clave?: string,
): Promise<void> {
  await entrar(page, correo, clave);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Configuración');
  await expect(vista(page)).toBeVisible();
}

/** Como lo hace una persona: el botón abre el selector de archivos, aquí con el teclado. */
export async function elegirArchivo(page: Page, nombre: string, contenido: Buffer): Promise<void> {
  const selector = page.waitForEvent('filechooser');
  await elegir(page).press('Enter');
  await (await selector).setFiles({ name: nombre, mimeType: 'image/png', buffer: contenido });
}

/** El color de un punto de una imagen (de 0 a 1 de ancho y alto) y su lado real. */
export function mirarImagen(
  page: Page,
  src: string,
  x = 0,
  y = 0,
): Promise<{ color: number[]; lado: number }> {
  return page.evaluate(
    async (pedido) => {
      const img = new Image();
      img.src = pedido.src;
      await img.decode();
      const lienzo = document.createElement('canvas');
      lienzo.width = img.naturalWidth;
      lienzo.height = img.naturalHeight;
      const contexto = lienzo.getContext('2d');
      contexto?.drawImage(img, 0, 0);
      const pixel = contexto?.getImageData(
        Math.floor(pedido.x * (img.naturalWidth - 1)),
        Math.floor(pedido.y * (img.naturalHeight - 1)),
        1,
        1,
      ).data;
      return { color: [...(pixel ?? [])], lado: img.naturalWidth };
    },
    { src, x, y },
  );
}
