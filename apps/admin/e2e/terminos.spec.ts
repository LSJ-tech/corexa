import { expect, test } from '@playwright/test';
import { ADMIN_COSMOS, entrar, entrarComoAdmin, ingresar, irAlMenu } from './datos';
import { restablecerTerminos } from './restablecer-terminos';

/**
 * Términos de uso y aviso de privacidad (2026-12-03). El superadmin completa quién presta el
 * servicio, el administrador del gimnasio debe aceptar los términos antes de usar el panel, y
 * los socios leen el aviso de privacidad desde el cartel. Deja la base sin esos datos al
 * terminar: el ajuste es global y bloquearía a los demás tests. Un solo trabajador, escritorio.
 */
const PROVEEDOR = 'Proveedor de Prueba E2E, RUT 11.111.111-1, Calle Falsa 123';

test.beforeAll(restablecerTerminos);
test.afterAll(restablecerTerminos);

test('el administrador acepta los términos una vez y los socios ven el aviso de privacidad', async ({
  browser,
  page,
}) => {
  const baseURL = test.info().project.use.baseURL;
  const contextoAdmin = await browser.newContext({ baseURL });
  const admin = await contextoAdmin.newPage();

  // Sin datos del proveedor no hay nada que aceptar: el administrador entra directo.
  await entrarComoAdmin(admin);
  await contextoAdmin.clearCookies();

  // El superadmin completa quién presta el servicio.
  await entrar(page, 'superadmin@example.com');
  await irAlMenu(page, 'Planes comerciales');
  await page.getByLabel('Datos del proveedor').fill(PROVEEDOR);
  await page.getByRole('button', { name: 'Guardar datos' }).last().click();
  await expect(page.getByText('Los datos del proveedor se guardaron.')).toBeVisible();

  // Ahora el administrador debe aceptar antes de usar el panel, aunque venga de un enlace.
  await admin.goto('/suscripcion');
  await ingresar(admin, ADMIN_COSMOS);
  await expect(admin).toHaveURL(/\/aceptar-terminos$/);
  await expect(
    admin.getByRole('heading', { name: 'Términos de uso y acuerdo de tratamiento de datos' }),
  ).toBeVisible();
  await expect(admin.getByText(PROVEEDOR)).toBeVisible();
  const aceptar = admin.getByRole('button', { name: 'Aceptar y continuar' });
  await expect(aceptar).toBeDisabled();
  await admin.getByLabel(/Leí y acepto/).check();
  await aceptar.click();
  const miSuscripcion = admin.getByRole('heading', { name: 'Mi suscripción', level: 1 });
  await expect(miSuscripcion).toBeVisible();

  // Ya aceptó esta versión: recargar no lo vuelve a pedir.
  await admin.reload();
  await expect(miSuscripcion).toBeVisible();

  // El socio llega al aviso de privacidad desde el cartel de ingreso.
  await irAlMenu(admin, 'Asistencia');
  await admin.getByRole('link', { name: 'Tablets y códigos' }).click();
  const crear = admin.getByRole('button', { name: 'Crear cartel' });
  const cambiar = admin.getByRole('button', { name: 'Cambiar QR' });
  const enlace = admin.getByRole('link', { name: 'Abrir la página del cartel' });
  await expect(crear.or(cambiar)).toBeVisible();
  if (await crear.isVisible()) {
    await crear.click();
    await expect(enlace).toBeVisible();
  }
  const contextoSocio = await browser.newContext({ baseURL });
  const socio = await contextoSocio.newPage();
  await socio.goto((await enlace.getAttribute('href')) ?? '');
  await socio.getByRole('link', { name: 'Aviso de privacidad' }).click();
  await expect(
    socio.getByRole('heading', { name: 'Aviso de privacidad de Gimnasio Cosmos' }),
  ).toBeVisible();
  await expect(socio.getByRole('heading', { name: 'Tus derechos' })).toBeVisible();

  await contextoAdmin.close();
  await contextoSocio.close();
});
