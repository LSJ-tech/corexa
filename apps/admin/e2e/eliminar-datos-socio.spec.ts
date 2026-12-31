import { expect, test } from '@playwright/test';
import { entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

/**
 * Eliminar los datos de un socio (diseño 2026-12-03). El socio se crea en el momento, con un
 * RUT que no se repite, para no tocar a los del seed.
 */
test('el administrador elimina los datos de un socio escribiendo su RUT', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const rut = rutUnico();

  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rut);
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Elimina');
  await page.getByLabel('Apellido').fill(`Prueba${sufijo}`);
  await page.getByLabel('Plan', { exact: true }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Elimina Prueba${sufijo}` })).toBeVisible();
  const ficha = page.url();

  await page.getByRole('button', { name: 'Eliminar datos del socio' }).click();
  const dialogo = page.getByRole('dialog', { name: '¿Eliminar los datos de este socio?' });
  const confirmar = dialogo.getByRole('button', { name: 'Eliminar datos', exact: true });
  await expect(confirmar).toBeDisabled();

  // Un RUT que no es el del socio no habilita el botón.
  await dialogo.getByLabel('Para confirmar, escribe el RUT del socio').fill('11.111.111-1');
  await expect(confirmar).toBeDisabled();

  await dialogo.getByLabel('Para confirmar, escribe el RUT del socio').fill(rut);
  await expect(confirmar).toBeEnabled();
  await confirmar.click();

  await expect(page).toHaveURL(/\/socios$/);
  await expect(page.getByText('Datos eliminados.')).toBeVisible();

  // Ya no aparece en la lista, ni por su RUT ni por su nombre.
  await page.getByLabel('Buscar').fill(rut);
  await expect(page.getByText('No encontramos socios con esos filtros')).toBeVisible();
  await page.goto(ficha);
  await expect(page.getByText('No encontramos ese socio.')).toBeVisible();
});
