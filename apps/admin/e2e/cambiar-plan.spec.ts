import { formatearFecha, hoyEnChile, sumarDias, sumarMesesConDia, diaDe } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { abrirCobro, entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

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

async function crearPlan(page: Page, nombre: string, precio: string, meses = '1'): Promise<void> {
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill(precio);
  await dialogo.getByLabel('Duración (meses)').fill(meses);
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nombre })).toBeVisible();
}

test('el admin corrige el inicio y cambia el plan desde la ficha', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const primero = `Cambio Base ${sufijo}`;
  const segundo = `Cambio Nuevo ${sufijo}`;
  const trimestre = `Cambio Trimestre ${sufijo}`;
  const tardio = `Cambio Tarde ${sufijo}`;
  const hoy = hoyEnChile();
  const inicio = sumarDias(hoy, -5);
  const vence = sumarMesesConDia(inicio, 1, diaDe(inicio));
  const dialogo = page.getByRole('dialog', { name: 'Cambiar plan' });

  await entrarComoAdmin(page);
  await irAlMenu(page, 'Planes');
  await crearPlan(page, primero, '25000');
  await crearPlan(page, segundo, '40000');
  await crearPlan(page, trimestre, '90000', '3');

  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Carla');
  await page.getByLabel('Apellido').fill(`Cambio${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${primero} · $25.000 · 1 mes` });
  // Estos flujos parten con el periodo ya pagado y sin pagos registrados.
  await page.getByLabel('El socio paga ahora').uncheck();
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

  await test.step('un plan que dura lo mismo conserva el precio especial', async () => {
    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    await dialogo
      .getByLabel('Plan', { exact: true })
      .selectOption({ label: `${segundo} · $40.000 · 1 mes` });
    await expect(dialogo.getByText('El plan nuevo rige desde el próximo pago.')).toBeVisible();
    await expect(dialogo.getByText('El precio especial se mantiene: $20.000.')).toBeVisible();
    await expect(dialogo.getByText(`Vence el ${formatearFecha(alPagar)}.`)).toBeVisible();
    await dialogo.getByRole('button', { name: 'Guardar cambio' }).click();

    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Plan')).toHaveText(segundo);
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(alPagar));
    await expect(page.getByRole('button', { name: 'Cambiar precio especial' })).toBeVisible();
  });

  await test.step('un plan que dura distinto pide confirmar el precio especial', async () => {
    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    await dialogo
      .getByLabel('Plan', { exact: true })
      .selectOption({ label: `${trimestre} · $90.000 · 3 meses` });
    const guardar = dialogo.getByRole('button', { name: 'Guardar cambio' });
    await expect(guardar).toBeDisabled();
    await expect(dialogo.getByLabel('Mantener $20.000 por 3 meses')).not.toBeChecked();

    await dialogo.getByLabel('Otro monto').check();
    await dialogo.getByLabel('Precio especial por 3 meses').fill('55000');
    await guardar.click();

    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Plan')).toHaveText(trimestre);
    const { cobro, enVentana } = await abrirCobro(page);
    await expect(cobro.getByLabel('Monto')).toHaveValue('$55.000');
    if (enVentana) await cobro.getByRole('button', { name: 'Cancelar' }).click();
  });

  await test.step('un cobro abierto con el plan anterior no se registra y se explica', async () => {
    const { cobro } = await abrirCobro(page);

    const otra = await page.context().newPage();
    await otra.goto(page.url());
    await otra.getByRole('button', { name: 'Cambiar plan' }).click();
    const cambio = otra.getByRole('dialog', { name: 'Cambiar plan' });
    await cambio
      .getByLabel('Plan', { exact: true })
      .selectOption({ label: `${primero} · $25.000 · 1 mes` });
    await cambio.getByLabel('Mantener $55.000 por 1 mes').check();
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

  await test.step('con un plan creado después de abrir la ficha se puede cobrar', async () => {
    // En computador sigue abierto el cobro fijo; en celular se cierra la ventana.
    const cancelar = page.getByRole('dialog').getByRole('button', { name: 'Cancelar' });
    if (await cancelar.isVisible()) await cancelar.click();
    const otra = await page.context().newPage();
    await otra.goto('/planes');
    await crearPlan(otra, tardio, '30000');
    await otra.close();

    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    await dialogo
      .getByLabel('Plan', { exact: true })
      .selectOption({ label: `${tardio} · $30.000 · 1 mes` });
    await dialogo.getByRole('button', { name: 'Guardar cambio' }).click();
    await expect(dialogo).toBeHidden();

    const { cobro, enVentana } = await abrirCobro(page);
    await expect(cobro.getByRole('button', { name: 'Confirmar pago' })).toBeEnabled();
    await expect(cobro.getByText(/Nuevo vencimiento: \d/)).toBeVisible();
    if (enVentana) await cobro.getByRole('button', { name: 'Cancelar' }).click();
  });

  await test.step('congelado, el motivo se ve apenas se abre', async () => {
    await page.getByRole('button', { name: 'Congelar membresía' }).click();
    await page.getByRole('dialog').getByLabel('Motivo').fill('Lesión');
    await page.getByRole('dialog').getByRole('button', { name: 'Congelar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Reactivar membresía' })).toBeVisible();

    await page.getByRole('button', { name: 'Cambiar plan' }).click();
    await expect(
      dialogo.getByText('La membresía está congelada. Reactívala antes de continuar.'),
    ).toBeVisible();
    await expect(dialogo.getByRole('button', { name: 'Guardar cambio' })).toHaveCount(0);
  });
});
