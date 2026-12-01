import { expect, test, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

/** Cuánto se pasa la página del ancho de la ventana. */
const desborde = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('el menú de la cuenta se cierra con Escape y permite salir', async ({ page }) => {
  await entrarComoAdmin(page);
  const cuenta = page.getByRole('button', { name: /^Cuenta de/ });
  const salir = page.getByRole('button', { name: 'Cerrar sesión' });

  await cuenta.click();
  await expect(salir).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(salir).toHaveCount(0);
  await expect(cuenta).toBeFocused();

  await cuenta.click();
  await page.getByRole('heading', { name: 'Por cobrar' }).click();
  await expect(salir).toHaveCount(0);

  await cuenta.click();
  await salir.click();
  await expect(page).toHaveURL(/\/login$/);
});

test('el estado de cobranza abre la lista filtrada', async ({ page }) => {
  await entrarComoAdmin(page);
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Moroso \d/ })
    .click();
  await expect(page).toHaveURL(/\/socios\?estado=moroso$/);
  const filtro = page.getByRole('group', { name: 'Estado de cobranza' });
  await expect(filtro.getByRole('button', { name: /Morosos/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('en celular nada se sale de la pantalla y el menú se cierra con Escape', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await entrarComoAdmin(page);
  await expect(page.getByRole('heading', { name: 'Últimas llegadas' })).toBeVisible();
  expect(await desborde(page)).toBeLessThanOrEqual(0);

  for (const pantalla of ['Socios', 'Morosos', 'Asistencia', 'Planes']) {
    await irAlMenu(page, pantalla);
    await expect(page.getByRole('heading', { level: 1, name: pantalla })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await desborde(page), pantalla).toBeLessThanOrEqual(0);
  }

  const menu = page.getByRole('navigation', { name: 'Principal' });
  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});
