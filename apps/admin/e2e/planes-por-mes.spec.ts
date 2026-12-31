import { formatearFecha, hoyEnChile, sumarMesesConDia, diaDe, type FechaISO } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { abrirCobro, entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

const unMesDespues = (fecha: FechaISO) => sumarMesesConDia(fecha, 1, diaDe(fecha));

test('un plan por meses vence el mismo día y la vista previa del pago coincide', async ({
  page,
}) => {
  const sufijo = String(Date.now()).slice(-6);
  const nombre = `Mensual E2E ${sufijo}`;
  const hoy = hoyEnChile();
  const primero = unMesDespues(hoy);
  const segundo = sumarMesesConDia(primero, 1, diaDe(hoy));

  await entrarComoAdmin(page);
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill('25000');
  await expect(dialogo.getByLabel('Duración (meses)')).toHaveValue('1');
  await dialogo.getByLabel('Máximo de visitas por semana (opcional)').fill('2');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  const tarjeta = page.getByRole('listitem').filter({ hasText: nombre });
  await expect(tarjeta).toContainText('1 mes');
  await expect(tarjeta).toContainText('máximo 2 por semana');

  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Marta');
  await page.getByLabel('Apellido').fill(`Mensual${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${nombre} · $25.000 · 1 mes` });
  // Estos flujos parten con el periodo ya pagado y sin pagos registrados.
  await page.getByLabel('El socio paga ahora').uncheck();
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Marta Mensual${sufijo}` })).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(primero));

  const { cobro: pago } = await abrirCobro(page);
  await expect(pago.getByText(`Nuevo vencimiento: ${formatearFecha(segundo)}`)).toBeVisible();
  await pago.getByRole('button', { name: 'Confirmar pago' }).click();
  await expect(page.getByText(/^Pago registrado\./)).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(segundo));
});
