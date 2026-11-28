import { expect, test } from '@playwright/test';
import { entrar, irAlMenu } from './datos';

test('el superadmin entra a un gimnasio como soporte, crea un plan y sale', async ({ page }) => {
  const plan = `Plan soporte ${String(Date.now())}`;
  await entrar(page, 'superadmin@example.com');
  await page.getByRole('button', { name: 'Entrar a Gimnasio Cosmos' }).click();
  await page.getByRole('button', { name: 'Entrar al gimnasio' }).click();

  await expect(page.getByText('Estás en Gimnasio Cosmos como soporte')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Resumen del gimnasio' })).toBeVisible();
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(plan);
  await dialogo.getByLabel('Precio').fill('20000');
  await dialogo.getByLabel(/Duración/).fill('30');
  await dialogo.getByRole('button', { name: /Crear|Guardar/ }).click();
  await expect(page.getByText(plan)).toBeVisible();
  if (process.env.DIR_CAPTURAS !== undefined) {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/soporte.png` });
  }

  await page.getByRole('button', { name: 'Salir del soporte' }).click();
  await expect(page).toHaveURL(/\/login$/);
});
