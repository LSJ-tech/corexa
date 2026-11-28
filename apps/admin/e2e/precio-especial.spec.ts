import { expect, test } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

test('el admin pone un precio especial y es el que se sugiere al cobrar', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: /Francisca Espinoza/ }).click();
  await page.getByRole('button', { name: 'Poner precio especial' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Precio especial').fill('20000');
  await dialogo.getByLabel('Motivo').fill('Convenio municipalidad');
  await dialogo.getByRole('button', { name: 'Guardar precio' }).click();
  await expect(page.getByText('Convenio municipalidad')).toBeVisible();
  if (process.env.DIR_CAPTURAS !== undefined) {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/precio.png` });
  }

  await page.getByRole('button', { name: 'Registrar pago' }).click();
  await expect(page.getByRole('dialog').getByLabel('Monto')).toHaveValue('$20.000');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();

  await page.getByRole('button', { name: 'Quitar' }).click();
  await page.getByRole('button', { name: 'Sí, quitar' }).click();
  await expect(page.getByText('Convenio municipalidad')).toHaveCount(0);
});
