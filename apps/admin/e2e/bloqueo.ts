import { expect, type Page } from '@playwright/test';
import { irAlMenu } from './datos';

const ETIQUETA = 'No registrar el ingreso de quien tiene deuda o no está inscrito';

/** Enciende o apaga el bloqueo del ingreso con deuda en Configuración. */
export async function fijarBloqueo(page: Page, encendido: boolean): Promise<void> {
  await irAlMenu(page, 'Configuración');
  const casilla = page.getByLabel(ETIQUETA);
  await expect(casilla).toBeVisible();
  await casilla.setChecked(encendido);
  const guardado = page.waitForResponse(
    (r) => r.url().endsWith('/v1/configuracion') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  expect((await guardado).ok()).toBe(true);
}

/** Un socio de la lista filtrada por estado: su nombre y su RUT. */
export async function socioDelEstado(page: Page, boton: RegExp, etiqueta: string) {
  await irAlMenu(page, 'Socios');
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  await page
    .getByRole('group', { name: 'Estado de cobranza' })
    .getByRole('button', { name: boton })
    .click();
  // Se exige la etiqueta del estado en la fila: mientras el filtro no se aplica, la lista sigue
  // siendo la de todos. Y la última: otros tests cobran a los primeros y los dejarían al día.
  const fila = page.getByRole('main').getByRole('listitem').filter({ hasText: etiqueta }).last();
  await expect(fila).toContainText(/\d{1,2}\.\d{3}\.\d{3}-[\dK]/);
  const texto = (await fila.textContent()) ?? '';
  return {
    fila,
    nombre: (await fila.getByRole('link').first().textContent()) ?? '',
    rut: /\d{1,2}\.\d{3}\.\d{3}-[\dK]/.exec(texto)?.[0] ?? '',
  };
}
