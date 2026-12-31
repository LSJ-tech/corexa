import { expect, test, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

/** Crea un plan por meses desde Planes y devuelve su tarjeta. */
async function crearPlan(page: Page, nombre: string) {
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Nuevo plan' });
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill('25000');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  const tarjeta = page.getByRole('listitem').filter({ hasText: nombre });
  await expect(tarjeta).toBeVisible();
  return tarjeta;
}

/** Abre "Editar" de un plan y pulsa "Eliminar plan" para llegar a la confirmación. */
async function pedirEliminar(page: Page, nombre: string) {
  await page
    .getByRole('listitem')
    .filter({ hasText: nombre })
    .getByRole('button', { name: 'Editar' })
    .click();
  await page
    .getByRole('dialog', { name: 'Editar plan' })
    .getByRole('button', { name: 'Eliminar plan' })
    .click();
  return page.getByRole('dialog', { name: 'Eliminar plan' });
}

test('elimina un plan sin socios tras confirmar', async ({ page }) => {
  const nombre = `Plan E2E Borrar ${String(Date.now()).slice(-6)}`;
  await entrarComoAdmin(page);
  const tarjeta = await crearPlan(page, nombre);

  const confirmacion = await pedirEliminar(page, nombre);
  await expect(confirmacion.getByText('No se puede deshacer')).toBeVisible();
  await confirmacion.getByRole('button', { name: 'Eliminar plan' }).click();

  await expect(page.getByText('Plan eliminado.')).toBeVisible();
  await expect(tarjeta).toHaveCount(0);
});

test('un plan con socios no se elimina y el mensaje sugiere desactivarlo', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const nombre = `Plan E2E Con Socio ${sufijo}`;
  await entrarComoAdmin(page);
  const tarjeta = await crearPlan(page, nombre);

  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Marta');
  await page.getByLabel('Apellido').fill(`Eliminar${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${nombre} · $25.000 · 1 mes` });
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Marta Eliminar${sufijo}` })).toBeVisible();

  await irAlMenu(page, 'Planes');
  const confirmacion = await pedirEliminar(page, nombre);
  await confirmacion.getByRole('button', { name: 'Eliminar plan' }).click();

  await expect(confirmacion.getByText('Este plan ya tuvo socios')).toBeVisible();
  await confirmacion.getByRole('button', { name: 'Cancelar' }).click();
  await expect(tarjeta).toBeVisible();
});

test('los planes desactivados van en la sección plegable "Desactivados"', async ({ page }) => {
  const nombre = `Plan E2E Desactivar ${String(Date.now()).slice(-6)}`;
  await entrarComoAdmin(page);
  const tarjeta = await crearPlan(page, nombre);

  await tarjeta.getByRole('button', { name: 'Editar' }).click();
  const edicion = page.getByRole('dialog', { name: 'Editar plan' });
  await edicion.getByLabel('Plan activo').uncheck();
  await edicion.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Plan actualizado.')).toBeVisible();

  // Cerrada, la sección no muestra el plan; al abrirla sí.
  await expect(tarjeta).toBeHidden();
  await page.getByText(/^Desactivados \(\d+\)$/).click();
  await expect(tarjeta).toBeVisible();
});
