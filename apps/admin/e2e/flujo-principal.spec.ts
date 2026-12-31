import { expect, test } from '@playwright/test';
import { entrar, entrarComoAdmin, rutUnico, STAFF_COSMOS, telefonoUnico } from './datos';

test('el admin entra, crea un plan, registra un socio y lo encuentra por RUT', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const nombrePlan = `Plan E2E ${sufijo}`;
  const rut = rutUnico();

  await entrarComoAdmin(page);
  await expect(page.getByText('Socios activos', { exact: true })).toBeVisible();
  // El admin ve el dinero: indicador, gráfico y pagos por medio.
  await expect(
    page.getByRole('heading', { name: 'Ingresos de los últimos 6 meses' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: /por medio$/ })).toBeVisible();
  // En computador el gimnasio administrado va en el menú.
  await expect(page.locator('aside').getByText('Gimnasio Cosmos')).toBeVisible();

  // Crear plan
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Planes' })
    .click();
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombrePlan);
  await dialogo.getByLabel('Precio').fill('$19.990');
  await dialogo.getByLabel('Se mide en').selectOption('dias');
  await dialogo.getByLabel('Duración (días)').fill('30');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('heading', { name: nombrePlan })).toBeVisible();
  await expect(page.getByText('$19.990').first()).toBeVisible();

  // Registrar socio con ese plan
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Socios', exact: true })
    .click();
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rut);
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Antonia');
  await page.getByLabel('Apellido').fill(`Prueba${sufijo}`);
  await page.getByLabel('Acepta que Gimnasio Cosmos le escriba por WhatsApp').check();
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${nombrePlan} · $19.990 · 30 días` });
  await page.getByRole('button', { name: 'Registrar socio' }).click();

  await expect(page.getByRole('heading', { name: `Antonia Prueba${sufijo}` })).toBeVisible();
  await expect(page.getByText('Al día')).toBeVisible();
  await expect(page.getByText(nombrePlan)).toBeVisible();

  // Buscarlo por RUT con puntos
  await page.getByRole('link', { name: '← Volver a socios' }).click();
  await page.getByLabel('Buscar').fill(rut);
  await expect(
    page.getByRole('link', { name: new RegExp(`Antonia Prueba${sufijo}`) }),
  ).toBeVisible();
  await expect(page.getByText('1 socio', { exact: true })).toBeVisible();
});

test('un usuario con contraseña temporal debe cambiarla antes de usar el panel', async ({
  page,
}) => {
  await entrar(page, STAFF_COSMOS);
  await expect(page.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
  await page.goto('/socios');
  await expect(page.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
});

test('con datos inválidos el formulario de socio muestra los errores junto a cada campo', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  await page.goto('/socios/nuevo');
  await page.getByRole('textbox', { name: 'RUT' }).fill('12.345.678-9');
  await page.getByLabel('Teléfono').fill('123');
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByText('Ingresa un RUT válido, por ejemplo 12.345.678-5.')).toBeVisible();
  await expect(
    page.getByText('Ingresa un teléfono chileno válido, por ejemplo +56 9 1234 5678.'),
  ).toBeVisible();
});
