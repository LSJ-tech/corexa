import { expect, test } from '@playwright/test';
import { entrarComoAdmin } from './datos';

test('en el celular: abrir el menú, ir a socios y ver los morosos', async ({ page }) => {
  await entrarComoAdmin(page);

  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Socios', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Socios' })).toBeVisible();

  await page
    .getByRole('group', { name: 'Estado de cobranza' })
    .getByRole('button', { name: /Morosos/ })
    .click();
  await expect(page.getByRole('main').getByRole('list').getByText('Moroso').first()).toBeVisible();
  await expect(page.getByText(/^\d+ socios?$/)).toBeVisible();
});
