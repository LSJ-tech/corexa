import { expect, test, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';
import { entrenadorConSesion } from './entrenador';

/**
 * Avisos al celular (diseño 2026-12-05, etapa 2). El push real necesita red hacia el servicio de
 * push del navegador y un teléfono: se prueba a mano. Aquí se comprueba lo que el panel hace por
 * sí solo: quién ve la tarjeta, que el service worker sea seguro y que ninguna prueba salga a
 * internet.
 */
const TITULO_TARJETA = 'Avisos en este celular';

/**
 * Chromium sin pantalla (el de los E2E) siempre dice que las notificaciones están bloqueadas,
 * aunque se conceda el permiso. Se fija lo que el navegador diría en un celular real; lo que se
 * prueba aquí es lo que el panel hace con esa respuesta, no el navegador.
 */
async function fijarPermiso(page: Page, permiso: 'default' | 'denied'): Promise<void> {
  await page.addInitScript((valor) => {
    Object.defineProperty(Notification, 'permission', { get: () => valor, configurable: true });
  }, permiso);
}

test('el administrador ve la tarjeta de avisos y el entrenador no', async ({ page, browser }) => {
  await fijarPermiso(page, 'default');
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);

  await irAlMenu(page, 'Solicitudes');
  await expect(page.getByRole('heading', { name: 'Solicitudes', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: TITULO_TARJETA })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activar avisos' })).toBeVisible();

  const pidioClave: string[] = [];
  entrenador.on('request', (pedido) => {
    if (pedido.url().includes('/v1/avisos')) pidioClave.push(pedido.url());
  });
  await irAlMenu(entrenador, 'Solicitudes');
  await expect(
    entrenador.getByRole('heading', { name: 'Mis solicitudes', level: 1 }),
  ).toBeVisible();
  await expect(entrenador.getByRole('heading', { name: TITULO_TARJETA })).toHaveCount(0);
  expect(pidioClave).toEqual([]);

  await entrenador.context().close();
});

test('el service worker es JavaScript, no se guarda en caché y no toca la red', async ({
  request,
}) => {
  const respuesta = await request.get('/sw.js');
  expect(respuesta.status()).toBe(200);
  expect(respuesta.headers()['content-type']).toContain('javascript');
  expect(respuesta.headers()['cache-control']).toBe('no-cache, no-store, must-revalidate');
  expect(respuesta.headers()['set-cookie']).toBeUndefined();

  const codigo = await respuesta.text();
  expect(codigo).toContain("addEventListener('push'");
  expect(codigo).toContain("addEventListener('notificationclick'");
  // Sin interceptar pedidos ni guardar nada: nunca muestra datos privados sin conexión.
  expect(codigo).not.toMatch(/addEventListener\(\s*['"]fetch['"]/);
  expect(codigo).not.toMatch(/\bcaches\b|indexedDB|localStorage/);
});

test('el estado de los avisos se lee sin llamar a ningún servicio externo', async ({ page }) => {
  await fijarPermiso(page, 'default');
  const externos: string[] = [];
  page.on('request', (pedido) => {
    const { hostname } = new URL(pedido.url());
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') externos.push(pedido.url());
  });
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Solicitudes');
  await expect(page.getByRole('button', { name: 'Activar avisos' })).toBeVisible();

  // Con los avisos bloqueados en el navegador, la tarjeta lo explica y no ofrece activarlos.
  await fijarPermiso(page, 'denied');
  await page.reload();
  await expect(page.getByText(/bloqueados en este aparato/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activar avisos' })).toHaveCount(0);

  expect(externos).toEqual([]);
});
