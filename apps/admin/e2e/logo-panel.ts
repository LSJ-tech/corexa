import { expect, type Page } from '@playwright/test';
import { ADMIN_COSMOS, entrar, irAlMenu } from './datos';

/**
 * Lo que comparten las pruebas del logo: subirlo y quitarlo desde Configuración, y mirar el
 * color de una imagen.
 */

export const vista = (page: Page) => page.getByRole('img', { name: 'Vista previa del ícono' });
export const vistaAndroid = (page: Page) =>
  page.getByRole('img', { name: 'Vista previa en Android' });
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

/**
 * Lo que se distingue del fondo en una imagen, medido a tamaño completo y en fracciones del lado:
 * el centro de la caja que lo encierra y la distancia desde el medio de la imagen (donde está el
 * centro del círculo de Android) hasta su punto más lejano.
 */
export function medirVisible(
  page: Page,
  src: string,
  fondo: [number, number, number],
): Promise<{ radio: number; centro: [number, number]; lado: number }> {
  return page.evaluate(
    async (pedido) => {
      const img = new Image();
      img.src = pedido.src;
      await img.decode();
      const lado = img.naturalWidth;
      const lienzo = document.createElement('canvas');
      lienzo.width = lado;
      lienzo.height = lado;
      const contexto = lienzo.getContext('2d');
      if (contexto === null) throw new Error('Sin lienzo.');
      contexto.drawImage(img, 0, 0);
      const datos = contexto.getImageData(0, 0, lado, lado).data;
      let [izquierda, arriba, derecha, abajo, radio] = [lado, lado, 0, 0, 0];
      for (let i = 0; i < lado * lado; i += 1) {
        if (pedido.fondo.every((canal, c) => Math.abs((datos[i * 4 + c] ?? 0) - canal) <= 24)) {
          continue;
        }
        const x = i % lado;
        const y = Math.floor(i / lado);
        izquierda = Math.min(izquierda, x);
        derecha = Math.max(derecha, x + 1);
        arriba = Math.min(arriba, y);
        abajo = Math.max(abajo, y + 1);
        radio = Math.max(radio, Math.hypot(x + 0.5 - lado / 2, y + 0.5 - lado / 2));
      }
      const centro: [number, number] = [
        (izquierda + derecha) / 2 / lado,
        (arriba + abajo) / 2 / lado,
      ];
      return { radio: radio / lado, centro, lado };
    },
    { src, fondo },
  );
}
