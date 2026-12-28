import { expect, test } from '@playwright/test';
import { anotarSocioCreado, crearStaff } from './crear-staff';
import { ADMIN_COSMOS, entrar, sinDesborde } from './datos';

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
  // Activa y con el gimnasio abierto: todavía no se pueden eliminar sus datos.
  const fila = page.getByRole('listitem').filter({ hasText: correo });
  await expect(fila.getByRole('button', { name: 'Eliminar sus datos' })).toHaveCount(0);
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

test('en un gimnasio cerrado, el superadmin elimina los datos de una cuenta escribiendo su nombre', async ({
  page,
}) => {
  const nombre = `Gimnasio cerrado ${Date.now()}`;
  const correo = `cerrado.${Date.now()}@example.com`;
  await entrar(page, 'superadmin@example.com');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(nombre);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(`admin.${Date.now()}@example.com`);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();
  await crearStaff(nombre, 'Recepción Cerrada', correo);

  await page.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await page.getByRole('button', { name: 'Cerrar el acceso' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar el acceso' }).click();
  await expect(page.getByText('Acceso cerrado')).toBeVisible();

  const fila = page.getByRole('listitem').filter({ hasText: correo });
  await expect(fila.getByRole('button', { name: 'Eliminar', exact: true })).toHaveCount(0);
  await fila.getByRole('button', { name: 'Eliminar sus datos' }).click();
  const ventana = page.getByRole('dialog', { name: '¿Eliminar los datos de esta cuenta?' });
  const confirmar = ventana.getByRole('button', { name: 'Eliminar sus datos' });
  await expect(confirmar).toBeDisabled();
  await ventana.getByLabel('Escribe su nombre para confirmar').fill('Recepción');
  await expect(confirmar).toBeDisabled();
  // Ni las mayúsculas ni los espacios de los extremos importan.
  await ventana.getByLabel('Escribe su nombre para confirmar').fill('  recepción cerrada ');
  await confirmar.click();

  await expect(page.getByText('Se eliminaron los datos de Recepción Cerrada.')).toBeVisible();
  await expect(page.getByText(correo)).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: 'Recepción Cerrada' })).toHaveCount(0);

  // Sin administrador, la página lo dice en vez de dejar el hueco.
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Ana Admin' })
    .getByRole('button', { name: 'Eliminar sus datos' })
    .click();
  await ventana.getByLabel('Escribe su nombre para confirmar').fill('Ana Admin');
  await confirmar.click();
  await expect(page.getByText('Sin administrador')).toBeVisible();
  await page.getByRole('button', { name: 'Editar datos' }).click();
  const edicion = page.getByRole('dialog');
  await expect(
    edicion.getByText(
      'Este gimnasio no tiene administrador. Puedes corregir sus datos igual; para crear uno, ve a Usuarios.',
    ),
  ).toBeVisible();
  await expect(edicion.getByLabel('Correo')).toHaveCount(0);
  await edicion.getByLabel('Teléfono').fill('2 2987 6543');
  await edicion.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText(`${nombre} se actualizó.`)).toBeVisible();
});

test('una cuenta que hizo algo queda solo con su nombre, sin correo ni botones', async ({
  page,
  browser,
}) => {
  const nombre = `Recepción Antigua ${Date.now()}`;
  const correo = `antigua.${Date.now()}@example.com`;
  await crearStaff('Gimnasio Cosmos', nombre, correo, false);
  await anotarSocioCreado(correo);

  await entrar(page, 'superadmin@example.com');
  await page.getByRole('link', { name: 'Abrir Gimnasio Cosmos' }).click();
  const desactivada = page.getByRole('listitem').filter({ hasText: correo });
  await expect(desactivada.getByRole('button', { name: 'Eliminar sus datos' })).toBeVisible();
  await expect(desactivada.getByRole('button', { name: 'Eliminar', exact: true })).toHaveCount(0);
  await desactivada.getByRole('button', { name: 'Eliminar sus datos' }).click();
  const ventana = page.getByRole('dialog', { name: '¿Eliminar los datos de esta cuenta?' });
  await ventana.getByLabel('Escribe su nombre para confirmar').fill(nombre);
  await ventana.getByRole('button', { name: 'Eliminar sus datos' }).click();

  const fila = page.getByRole('listitem').filter({ hasText: nombre });
  await expect(fila).toContainText('Datos eliminados');
  await expect(fila.getByRole('button')).toHaveCount(0);
  await expect(page.getByText(correo)).toHaveCount(0);
  await sinDesborde(page);

  // El administrador del gimnasio ve lo mismo en su lista.
  const contexto = await browser.newContext();
  const suPagina = await contexto.newPage();
  await entrar(suPagina, ADMIN_COSMOS);
  await expect(suPagina.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await suPagina.goto('/usuarios');
  const suFila = suPagina.getByRole('listitem').filter({ hasText: nombre });
  await expect(suFila).toContainText('Datos eliminados');
  await expect(suFila.getByRole('button')).toHaveCount(0);
  await expect(suFila).not.toContainText('Aún no crea su contraseña');
  await sinDesborde(suPagina);
  await contexto.close();
});
