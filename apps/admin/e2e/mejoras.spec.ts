import { expect, test } from '@playwright/test';
import { entrar, entrarComoAdmin, irAlMenu } from './datos';

test('el administrador descarga socios y pagos en Excel', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  expect((await descarga).suggestedFilename()).toBe('socios-y-pagos.xlsx');
});

test('el superadmin corrige los datos de un gimnasio y su administrador', async ({ page }) => {
  const nombre = `Gimnasio Editable ${String(Date.now())}`;
  await entrar(page, 'superadmin@example.com');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  await page.getByLabel('Nombre del gimnasio').fill(nombre);
  await page.getByLabel('Teléfono').fill('2 2345 6789');
  await page.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await page.getByLabel('Correo').fill(`admin.${String(Date.now())}@example.com`);
  await page.getByRole('button', { name: 'Crear gimnasio' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();

  await page.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await page.getByRole('button', { name: 'Editar datos' }).click();
  await page.getByLabel('Nombre del gimnasio').fill(`${nombre} corregido`);
  await page.getByLabel('Correo').fill(`nuevo.${String(Date.now())}@example.com`);
  await expect(page.getByText('se genera una contraseña temporal nueva')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS ?? 'test-results'}/editar.png` });
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByRole('heading', { name: 'Contraseña temporal' })).toBeVisible();
  await page.getByRole('button', { name: 'Listo' }).click();

  await expect(page.getByRole('heading', { name: `${nombre} corregido` })).toBeVisible();
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS ?? 'test-results'}/lista.png` });
  await page.getByRole('button', { name: 'Eliminar gimnasio', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Eliminar gimnasio', exact: true })
    .click();
  await expect(page).toHaveURL(/\/gimnasios$/);
  await expect(page.getByText(`${nombre} corregido`, { exact: true })).toHaveCount(0);
});
