import { diaDe, formatearFecha, hoyEnChile, sumarMesesConDia } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { capturaEnDosAnchos, entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

async function crearPlanMensual(page: Page, nombre: string) {
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill('25000');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nombre })).toBeVisible();
}

async function abrirAlta(page: Page, nombre: string, apellido: string) {
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill(nombre);
  await page.getByLabel('Apellido').fill(apellido);
}

test('un socio nuevo que paga ahora queda con un mes y su pago anotado', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const plan = `Primer Pago E2E ${sufijo}`;
  const hoy = hoyEnChile();
  const unMes = formatearFecha(sumarMesesConDia(hoy, 1, diaDe(hoy)));

  await entrarComoAdmin(page);
  await crearPlanMensual(page, plan);
  await abrirAlta(page, 'Claudio', `Pagador${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });

  // Viene marcado: paga ahora, con el precio del plan y la fecha que quedará.
  await expect(page.getByLabel('El socio paga ahora')).toBeChecked();
  await expect(page.getByLabel('Monto')).toHaveValue('$25.000');
  await expect(page.getByText(`Vence el ${unMes}.`)).toBeVisible();

  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Claudio Pagador${sufijo}` })).toBeVisible();

  // Un solo mes, no dos, y el pago ya está en el historial.
  await expect(dato(page, 'Vencimiento')).toHaveText(unMes);
  const historial = page.locator('section').filter({ hasText: 'Historial de pagos' });
  await expect(historial.getByText('$25.000')).toBeVisible();
  await expect(historial.getByText('Efectivo')).toBeVisible();
});

test('un socio que ya venía con el periodo pagado no registra ningún pago', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const plan = `Ya Pagado E2E ${sufijo}`;
  const hoy = hoyEnChile();
  const unMes = formatearFecha(sumarMesesConDia(hoy, 1, diaDe(hoy)));

  await entrarComoAdmin(page);
  await crearPlanMensual(page, plan);
  await abrirAlta(page, 'Marta', `Antigua${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
  await page.getByLabel('El socio paga ahora').uncheck();

  await expect(page.getByLabel('Inicio del periodo pagado')).toBeVisible();
  await expect(page.getByLabel('Monto')).toHaveCount(0);
  await expect(page.getByText(`Vence el ${unMes}.`)).toBeVisible();

  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Marta Antigua${sufijo}` })).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(unMes);
  await expect(page.getByText('Aún no hay pagos registrados')).toBeVisible();
});

test('con un teléfono repetido pregunta: volver conserva lo escrito y confirmar crea uno solo', async ({
  page,
}) => {
  const sufijo = String(Date.now()).slice(-6);
  const plan = `Parecido E2E ${sufijo}`;
  const telefono = telefonoUnico();
  await entrarComoAdmin(page);
  await crearPlanMensual(page, plan);
  await abrirAlta(page, 'Hugo', `Primero${sufijo}`);
  await page.getByLabel('Teléfono').fill(telefono);
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Hugo Primero${sufijo}` })).toBeVisible();

  await abrirAlta(page, 'Ivo', `Segundo${sufijo}`);
  await page.getByLabel('Teléfono').fill(telefono);
  let altas = 0;
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().endsWith('/v1/socios')) altas += 1;
  });
  const registrar = page.getByRole('button', { name: 'Registrar socio' });
  await registrar.click();
  const dialogo = page.getByRole('dialog', { name: '¿Es otra persona?' });
  await expect(dialogo).toContainText(
    `Ya hay un socio parecido: Hugo Primero${sufijo} (mismo teléfono). Si es otra persona, confírmalo.`,
  );
  await expect(dialogo.getByRole('button', { name: 'Volver' })).toBeFocused();
  await capturaEnDosAnchos(page, 'parecido-al-inscribir');
  await dialogo.getByRole('button', { name: 'Volver' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(registrar).toBeFocused();
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Ivo');
  await expect(page.getByLabel('Teléfono')).toHaveValue(telefono);

  await registrar.click();
  await dialogo.getByRole('button', { name: 'Es otra persona, crear' }).click();
  await expect(page.getByRole('heading', { name: `Ivo Segundo${sufijo}` })).toBeVisible();
  // Dos preguntas y un solo alta confirmada.
  expect(altas).toBe(3);
  await irAlMenu(page, 'Socios');
  await page.getByLabel('Buscar').fill(`Segundo${sufijo}`);
  await expect(page.getByRole('link', { name: `Ivo Segundo${sufijo}` })).toHaveCount(1);
});
