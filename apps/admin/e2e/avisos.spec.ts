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

const ENDPOINT_DE_PRUEBA = 'https://fcm.googleapis.com/fcm/send/aparato-de-prueba';
const CLAVE_VIGENTE = 'clave-publica-simulada';

/**
 * Deja al navegador con una suscripción ya hecha, como si el aparato se hubiera activado antes.
 * `claveDeLaSuscripcion` es la clave con la que esa suscripción se creó: si no coincide con la que
 * entrega la API, es una suscripción de antes de que se cambiaran las claves.
 */
async function simularSuscripcion(page: Page, claveDeLaSuscripcion: string): Promise<void> {
  await page.addInitScript(
    ({ endpoint, clave, vigente }) => {
      const aBytes = (texto: string): ArrayBuffer => {
        const relleno = '='.repeat((4 - (texto.length % 4)) % 4);
        const crudo = atob((texto + relleno).replaceAll('-', '+').replaceAll('_', '/'));
        const bytes = new Uint8Array(crudo.length);
        for (let i = 0; i < crudo.length; i += 1) bytes[i] = crudo.charCodeAt(i);
        return bytes.buffer;
      };
      const registros = { bajas: [] as string[], nuevas: [] as ArrayBuffer[] };
      Object.assign(window, { __avisos: registros });
      const suscripcion = {
        endpoint,
        options: { applicationServerKey: aBytes(clave) },
        toJSON: () => ({ endpoint, keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } }),
        unsubscribe: () => {
          registros.bajas.push(endpoint);
          return Promise.resolve(true);
        },
      };
      let actual: unknown = suscripcion;
      const pushManager = {
        getSubscription: () => Promise.resolve(actual),
        subscribe: (opciones: { applicationServerKey: ArrayBuffer }) => {
          registros.nuevas.push(opciones.applicationServerKey);
          actual = { ...suscripcion, options: { applicationServerKey: aBytes(vigente) } };
          return Promise.resolve(actual);
        },
      };
      const registro = { pushManager };
      const piezas: Record<string, unknown> = {
        getRegistration: () => Promise.resolve(registro),
        register: () => Promise.resolve(registro),
        ready: Promise.resolve(registro),
      };
      for (const [nombre, valor] of Object.entries(piezas)) {
        Object.defineProperty(navigator.serviceWorker, nombre, {
          value: valor,
          configurable: true,
        });
      }
      Object.defineProperty(Notification, 'permission', {
        get: () => 'granted',
        configurable: true,
      });
      Object.defineProperty(Notification, 'requestPermission', {
        value: () => Promise.resolve('granted'),
        configurable: true,
      });
    },
    { endpoint: ENDPOINT_DE_PRUEBA, clave: claveDeLaSuscripcion, vigente: CLAVE_VIGENTE },
  );
}

test('un aparato ya activado se vuelve a registrar en la API al abrir la tarjeta', async ({
  page,
}) => {
  await simularSuscripcion(page, CLAVE_VIGENTE);
  const registros: string[] = [];
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().endsWith('/v1/avisos/suscripcion')) {
      registros.push(pedido.postData() ?? '');
    }
  });
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Solicitudes');

  await expect(page.getByRole('button', { name: 'Desactivar avisos' })).toBeVisible();
  // La tarjeta no se fía solo del navegador: confirma el aparato en la API (si estaba dado de
  // baja o se perdió, vuelve a quedar activo).
  await expect.poll(() => registros.length).toBeGreaterThan(0);
  expect(registros[0]).toContain(ENDPOINT_DE_PRUEBA);
});

test('si las claves de la API cambiaron, el aparato queda inactivo y activar renueva la suscripción', async ({
  page,
}) => {
  await simularSuscripcion(page, 'clave-publica-anterior');
  const registros: string[] = [];
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().endsWith('/v1/avisos/suscripcion')) {
      registros.push(pedido.url());
    }
  });
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Solicitudes');

  // La suscripción vieja ya no sirve: no se muestra como activa ni se registra en la API.
  await expect(page.getByRole('button', { name: 'Activar avisos' })).toBeVisible();
  expect(registros).toEqual([]);

  await page.getByRole('button', { name: 'Activar avisos' }).click();
  await expect(page.getByRole('button', { name: 'Desactivar avisos' })).toBeVisible();
  const { bajas, nuevas } = await page.evaluate(() => {
    const datos = (window as unknown as { __avisos: { bajas: string[]; nuevas: ArrayBuffer[] } })
      .__avisos;
    return { bajas: datos.bajas, nuevas: datos.nuevas.length };
  });
  expect(bajas).toEqual([ENDPOINT_DE_PRUEBA]);
  expect(nuevas).toBe(1);
  expect(registros).toHaveLength(1);
});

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
