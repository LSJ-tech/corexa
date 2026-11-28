import { randomBytes } from 'node:crypto';
import { MENSAJE_ENLACE_ENVIADO } from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { entrar, irAlMenu } from './datos';
import { crearTokenDeRecuperacion } from './enlace-recuperacion';

/**
 * Corre en escritorio y en celular. Usa el gimnasio Demo Norte, que ningún otro test
 * modifica: con los datos del seed (5 días de aviso y 3 de gracia) tiene 4 morosos, y sin
 * días de gracia, 7. La cuenta se recupera primero, así la contraseña nueva sirve también
 * para el resto y se gasta un solo inicio de sesión (la API limita los intentos por IP).
 */
const ADMIN_NORTE = 'admin.norte@example.com';

async function guardarDias(page: Page, aviso: number, gracia: number): Promise<void> {
  await irAlMenu(page, 'Configuración');
  await page.getByLabel('Días de aviso antes del vencimiento').fill(String(aviso));
  await page.getByLabel('Días de gracia').fill(String(gracia));
  const guardado = page.waitForResponse(
    (r) => r.url().endsWith('/v1/configuracion') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  expect((await guardado).ok()).toBe(true);
}

async function verMorosos(page: Page, cantidad: number): Promise<void> {
  await irAlMenu(page, 'Morosos');
  await expect(page.getByText(`${cantidad} socios morosos`, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Registrar pago/ })).toHaveCount(cantidad);
}

test('recuperar la contraseña, ver los morosos y cambiar los días de gracia', async ({ page }) => {
  const passwordNueva = `nueva-${randomBytes(12).toString('hex')}`;

  await test.step('pedir el enlace responde lo mismo exista o no la cuenta', async () => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Olvidé mi contraseña' }).click();
    // El login también tiene un campo "Correo": se espera a la pantalla nueva.
    await expect(page.getByRole('heading', { name: 'Recupera tu contraseña' })).toBeVisible();
    await page.getByLabel('Correo').fill('nadie.registrado@example.com');
    const pedido = page.waitForResponse(
      (r) => r.url().endsWith('/v1/auth/olvide-password') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    // La API de los E2E multiplica los límites (3 por hora → 30): un reintento no recibe 429.
    expect((await pedido).headers()['x-ratelimit-limit']).toBe('30');
    await expect(page.getByText(`${MENSAJE_ENLACE_ENVIADO}.`)).toBeVisible();
  });

  const token = await crearTokenDeRecuperacion(ADMIN_NORTE);
  const elegirPassword = async () => {
    await page.getByLabel('Contraseña nueva', { exact: true }).fill(passwordNueva);
    await page.getByLabel('Repite la contraseña nueva').fill(passwordNueva);
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
  };

  await test.step('cambiar la contraseña con el enlace', async () => {
    await page.goto(`/restablecer#token=${token}`);
    // El token no se queda en la barra de direcciones ni en el historial.
    await expect(page).toHaveURL(/\/restablecer$/);
    await elegirPassword();
    await expect(page.getByText('Tu contraseña quedó cambiada.')).toBeVisible();
  });

  await test.step('el mismo enlace no sirve dos veces', async () => {
    await page.goto('/login');
    await page.goto(`/restablecer#token=${token}`);
    await elegirPassword();
    await expect(page.getByRole('link', { name: 'Pedir un enlace nuevo' })).toBeVisible();
  });

  await test.step('entrar con la contraseña nueva', async () => {
    await entrar(page, ADMIN_NORTE, passwordNueva);
    await expect(page.getByRole('heading', { name: 'Resumen del gimnasio' })).toBeVisible();
  });

  await test.step('la lista muestra el correo de quien lo tiene', async () => {
    await verMorosos(page, 4);
    const correo = page.getByRole('main').locator('a[href^="mailto:"]').first();
    await expect(correo).toHaveText(/@example\.com$/);
    await expect(correo).toHaveAttribute('href', `mailto:${await correo.innerText()}`);
    // En celular el correo largo se corta: la página no se desplaza hacia los lados.
    const sobra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sobra).toBeLessThanOrEqual(0);
  });

  await test.step('una página enorme en la dirección muestra la primera', async () => {
    await page.goto('/morosos?pagina=999999999999999999');
    await expect(page.getByRole('link', { name: /^Registrar pago/ }).first()).toBeVisible();
  });

  await test.step('los días de gracia cambian quién es moroso', async () => {
    // Se parte de los valores del seed, aunque un intento anterior haya quedado a medias.
    await guardarDias(page, 5, 3);
    await verMorosos(page, 4);

    await guardarDias(page, 5, 0);
    await verMorosos(page, 7);

    await guardarDias(page, 5, 3);
    await verMorosos(page, 4);
  });
});
