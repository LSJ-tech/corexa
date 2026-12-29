import { expect, test, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { ADMIN_COSMOS, entrarComoAdmin, ingresar } from './datos';

/**
 * Una falla pasajera al renovar la sesión (servidor caído o límite de uso) no es "sin sesión":
 * no se manda al ingreso, se avisa y se reintenta.
 */

const RENOVAR = `${URL_API}/v1/auth/refresh`;
const AVISO = 'No pudimos conectar con el servidor';

/** La API responde `estado` a la renovación, con las cabeceras para que el navegador lo lea. */
async function responderRenovacion(page: Page, estado: number): Promise<{ pedidos: number }> {
  const cuenta = { pedidos: 0 };
  await page.unroute(RENOVAR);
  await page.route(RENOVAR, (ruta) => {
    cuenta.pedidos += 1;
    return ruta.fulfill({
      status: estado,
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: { error: { codigo: 'ERROR', mensaje: 'Respuesta de prueba.' } },
    });
  });
  return cuenta;
}

const titulo = (page: Page) => page.getByRole('heading', { level: 1, name: 'Socios' });

async function abrirSocios(page: Page) {
  await entrarComoAdmin(page);
  await page.goto('/socios');
  await expect(titulo(page)).toBeVisible();
}

for (const estado of [503, 429]) {
  test(`al recargar con un ${String(estado)} avisa, y "Reintentar" recupera la misma página`, async ({
    page,
  }) => {
    await abrirSocios(page);
    await responderRenovacion(page, estado);

    await page.reload();
    await expect(page.getByText(AVISO)).toBeVisible();
    await expect(page).toHaveURL(/\/socios$/);

    await page.unroute(RENOVAR);
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(titulo(page)).toBeVisible();
    await expect(page).toHaveURL(/\/socios$/);
  });
}

test('si después no hay sesión, va al ingreso y vuelve a la página pedida', async ({ page }) => {
  await abrirSocios(page);
  await responderRenovacion(page, 503);
  await page.reload();
  await expect(page.getByText(AVISO)).toBeVisible();

  await responderRenovacion(page, 401);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.unroute(RENOVAR);
  await ingresar(page, ADMIN_COSMOS);
  await expect(titulo(page)).toBeVisible();
});

test('si la respuesta de la renovación se pierde, al recargar la persona sigue dentro', async ({
  page,
  context,
}) => {
  await abrirSocios(page);
  const anteriores = await context.cookies();
  const recargar = async () => {
    const renovacion = page.waitForResponse(RENOVAR);
    await page.reload();
    return (await renovacion).status();
  };

  expect(await recargar()).toBe(200);
  await expect(titulo(page)).toBeVisible();

  // Como si la cookie nueva nunca hubiera llegado: el navegador sigue con la anterior.
  await context.clearCookies();
  await context.addCookies(anteriores);

  expect(await recargar()).toBe(200);
  await expect(titulo(page)).toBeVisible();
  await expect(page).toHaveURL(/\/socios$/);
});

test('una renovación que falla mientras se usa no saca de la página y se reintenta', async ({
  page,
}) => {
  await page.clock.install();
  await abrirSocios(page);
  const renovacion = await responderRenovacion(page, 503);

  // El access token está por vencer: toca renovarlo.
  await page.clock.fastForward('20:00');
  await expect.poll(() => renovacion.pedidos).toBe(1);
  await expect(titulo(page)).toBeVisible();

  // El reintento va 15 segundos después de la falla; se avanza hasta que ocurra.
  await expect
    .poll(async () => {
      await page.clock.runFor(15_000);
      return renovacion.pedidos;
    })
    .toBeGreaterThanOrEqual(2);
  await expect(titulo(page)).toBeVisible();
  await expect(page).toHaveURL(/\/socios$/);
});
