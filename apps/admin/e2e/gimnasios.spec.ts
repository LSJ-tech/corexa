import { expect, test } from '@playwright/test';
import { crearStaff } from './crear-staff';
import { entrar } from './datos';

test('el superadmin elimina un usuario staff sin actividad, confirmando con su correo', async ({
  page,
}) => {
  const nombre = `Gimnasio con staff ${Date.now()}`;
  const correo = `staff.${Date.now()}@example.com`;
  await entrar(page, 'superadmin@example.com');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(nombre);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(`admin.${Date.now()}@example.com`);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();
  await crearStaff(nombre, 'Recepción por error', correo);

  await page.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await expect(page.getByText(correo)).toBeVisible();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  const confirmacion = page.getByRole('dialog');
  const eliminar = confirmacion.getByRole('button', { name: 'Eliminar usuario' });
  await expect(eliminar).toBeDisabled();
  await confirmacion.getByLabel('Para confirmar, escribe su correo').fill(correo);
  await eliminar.click();

  await expect(page.getByText('Recepción por error se eliminó.')).toBeVisible();
  await expect(page.getByText(correo)).toHaveCount(0);
});

test('el superadmin crea un gimnasio y lo elimina desde su página', async ({ page }) => {
  const nombre = `Gimnasio a borrar ${Date.now()}`;
  await entrar(page, 'superadmin@example.com');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(nombre);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(`admin.${Date.now()}@example.com`);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();

  await expect(page.getByText('El correo está en modo simulado')).toBeVisible();
  await page.getByRole('button', { name: 'Listo' }).click();

  await page.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await page.getByRole('button', { name: 'Eliminar gimnasio', exact: true }).click();
  const confirmacion = page.getByRole('dialog');
  await confirmacion.getByRole('button', { name: 'Eliminar gimnasio', exact: true }).click();

  await expect(page).toHaveURL(/\/gimnasios$/);
  await expect(page.getByText(`${nombre} se eliminó.`)).toBeVisible();
  await expect(page.getByRole('link', { name: `Abrir ${nombre}` })).toHaveCount(0);
});
