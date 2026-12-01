import { expect, test } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

test('anular un ingreso y congelar una membresía desde la ficha', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: /Sebastián Soto/ }).click();

  await page.getByRole('button', { name: 'Registrar ingreso' }).click();
  await page.getByRole('button', { name: 'Anular', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Motivo').fill('Marcó otra persona');
  await page.getByRole('button', { name: 'Anular ingreso' }).click();
  await expect(page.getByText('Anulado', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Congelar membresía' }).click();
  await page.getByRole('dialog').getByLabel('Motivo').fill('Lesión');
  await page.getByRole('dialog').getByRole('button', { name: 'Congelar', exact: true }).click();
  await expect(page.getByText('Congelada desde el')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar pago' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Registrar pago' })).toHaveCount(0);
  if (process.env.DIR_CAPTURAS !== undefined) {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/congelar.png`, fullPage: true });
  }

  await page.getByRole('button', { name: 'Reactivar membresía' }).click();
  await page.getByRole('button', { name: 'Sí, reactivar' }).click();
  await expect(page.getByRole('button', { name: 'Congelar membresía' })).toBeVisible();
});
