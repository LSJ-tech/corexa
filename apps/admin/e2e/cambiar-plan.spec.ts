import { formatearFecha, hoyEnChile, sumarDias, sumarMesesConDia, diaDe } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { abrirCobro, entrarComoAdmin, irAlMenu, rutUnico } from './datos';

/**
 * Corregir el inicio y cambiar el plan desde la ficha (diseño 2026-12-06, entrega 2). Corre en
 * escritorio y en celular contra la misma base: los datos cambian cada vez.
 */

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

async function crearPlan(page: Page, nombre: string, precio: string): Promise<void> {
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill(precio);
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nombre })).toBeVisible();
}

test('el admin corrige el inicio y cambia el plan desde la ficha', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const primero = `Cambio base ${sufijo}`;
  const segundo = `Cambio nuevo ${sufijo}`;
  const hoy = hoyEnChile();
  const inicio = sumarDias(hoy, -5);
  const vence = sumarMesesConDia(inicio, 1, diaDe(inicio));
  const dialogo = page.getByRole('dialog', { name: 'Cambiar plan' });

  await entrarComoAdmin(page);
  await irAlMenu(page, 'Planes');
  await crearPlan(page, primero, '25000');
  await crearPlan(page, segundo, '40000');

  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill('9 4321 8765');
  await page.getByLabel('Nombre', { exact: true }).fill('Carla');
  await page.getByLabel('Apellido').fill(`Cambio${sufijo}`);
  await page.getByLabel('Plan').selectOption({ label: `${primero} · $25.000 · 1 mes` });
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Carla Cambio${sufijo}` })).toBeVisible();

  await test.step('sin pagos, corregir el inicio mueve el vencimiento', async () => {
    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    const guardar = dialogo.getByRole('button', { name: 'Guardar cambio' });
    await expect(guardar).toBeDisabled();
    await expect(dialogo.getByText('No hay cambios para guardar.')).toHaveCount(0);

    await dialogo.getByLabel('Inicio del periodo pagado').fill(inicio);
    await expect(dialogo.getByText(`Vence el ${formatearFecha(vence)}.`)).toBeVisible();
    await guardar.click();

    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Inicio')).toHaveText(formatearFecha(inicio));
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vence));
  });

  const alPagar = sumarMesesConDia(vence, 1, diaDe(inicio));
  await test.step('con un pago y precio especial', async () => {
    const { cobro } = await abrirCobro(page);
    await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
    await expect(page.getByText(/^Pago registrado\./)).toBeVisible();
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(alPagar));

    await page.getByRole('button', { name: 'Poner precio especial' }).click();
    const precio = page.getByRole('dialog');
    await precio.getByLabel('Precio especial').fill('20000');
    await precio.getByLabel('Motivo').fill('Convenio');
    await precio.getByRole('button', { name: 'Guardar precio' }).click();
    await expect(precio).toBeHidden();
  });

  await test.step('el plan nuevo no mueve el vencimiento y quita el precio especial', async () => {
    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    await dialogo.getByLabel('Plan').selectOption({ label: `${segundo} · $40.000 · 1 mes` });
    await expect(dialogo.getByText('El plan nuevo rige desde el próximo pago.')).toBeVisible();
    await expect(dialogo.getByText('Se quitará el precio especial.')).toBeVisible();
    await expect(dialogo.getByText(`Vence el ${formatearFecha(alPagar)}.`)).toBeVisible();
    await dialogo.getByRole('button', { name: 'Guardar cambio' }).click();

    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Plan')).toHaveText(segundo);
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(alPagar));
    await expect(page.getByRole('button', { name: 'Poner precio especial' })).toBeVisible();
  });

  await test.step('un cobro abierto con el plan anterior no se registra y se explica', async () => {
    const { cobro } = await abrirCobro(page);
    await expect(cobro.getByLabel('Monto')).toHaveValue('$40.000');

    const otra = await page.context().newPage();
    await otra.goto(page.url());
    await otra.getByRole('button', { name: 'Cambiar plan' }).click();
    const cambio = otra.getByRole('dialog', { name: 'Cambiar plan' });
    await cambio.getByLabel('Plan').selectOption({ label: `${primero} · $25.000 · 1 mes` });
    await cambio.getByRole('button', { name: 'Guardar cambio' }).click();
    await expect(cambio).toBeHidden();
    await otra.close();

    await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
    await expect(
      page.getByText('El plan del socio cambió. Revisa los datos antes de cobrar.').first(),
    ).toBeVisible();
    await expect(dato(page, 'Plan')).toHaveText(primero);
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(alPagar));
  });
});
