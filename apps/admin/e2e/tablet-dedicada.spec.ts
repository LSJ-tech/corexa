import { contenidoActivacion, contenidoQr, esquemaCodigoSocio } from '@corexa/shared';
import { expect, test, type Page, type Route } from '@playwright/test';
import { URL_PANEL } from '../playwright.config';
import { dejarCorrerLaCamara, escribirVideo, OPCIONES_CAMARA } from './camara';
import { entrarComoAdmin, irAlMenu, sinDesborde } from './datos';

/** La tablet de entrada como equipo dedicado: ícono propio, pantalla y cámara (diseño 2026-12-29). */
const ACTIVA = 'Muestra tu código QR a la cámara';
const RECHAZO = 'Ese código no sirve o ya venció. Crea otro en Asistencia → Tablets y códigos.';
const SIN_CAMARA =
  'No pudimos usar la cámara. Permite el acceso en los ajustes del equipo y vuelve a esta pantalla.';
/** Tiene el formato correcto, pero nadie lo creó. */
const INVENTADO = '22222222';
/** Un QR que la tablet ignora. */
const SIN_EFECTO = 'nada-que-leer';
/** Mediodía en Chile: lejos de la madrugada en que la página se recarga sola. */
const MEDIODIA = new Date('2027-01-15T15:00:00Z');
const HORA_MS = 3_600_000;
const INTERVALO = '10:00';
/** Alcanza para que un segundo lector, si existiera, también hubiera enviado. */
const SEGUNDOS_DE_LECTURAS = 2;

test.use(OPCIONES_CAMARA);

interface Espia {
  /** Las señales que la página le ha pedido a la cámara. */
  camaras: MediaStream[];
  pantallas: number;
  consultasDePermiso: number;
  /** Mientras sea verdadero, pedir la cámara falla. */
  sinCamara: boolean;
  marca?: boolean;
}
type ConEspia = Window & Espia;

interface Fallas {
  /** Sin permiso, o tomada un momento por otro programa. */
  camara?: 'bloqueada' | 'ocupada';
  pantalla?: 'rechazada';
  permiso?: 'prompt' | 'sin la función';
}

/** Anota lo que la página le pide al equipo y simula que falle. */
async function espiar(page: Page, fallas: Fallas = {}) {
  await page.addInitScript((f: Fallas) => {
    const espia = window as unknown as ConEspia;
    espia.camaras = [];
    espia.pantallas = 0;
    espia.consultasDePermiso = 0;
    const pedirCamara = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    espia.sinCamara = f.camara !== undefined;
    navigator.mediaDevices.getUserMedia = async (opciones) => {
      if (espia.sinCamara) {
        const motivo = f.camara === 'ocupada' ? 'NotReadableError' : 'NotAllowedError';
        throw new DOMException('no se pudo', motivo);
      }
      const camara = await pedirCamara(opciones);
      espia.camaras.push(camara);
      return camara;
    };
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: () => {
          espia.pantallas += 1;
          if (f.pantalla === 'rechazada') {
            return Promise.reject(new DOMException('batería baja', 'NotAllowedError'));
          }
          return Promise.resolve({ release: () => Promise.resolve() });
        },
      },
    });
    const consultar = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = async (descriptor) => {
      espia.consultasDePermiso += 1;
      if (f.permiso === 'sin la función') throw new TypeError('no existe');
      const estado = await consultar(descriptor);
      return f.permiso === 'prompt' ? ({ state: 'prompt' } as PermissionStatus) : estado;
    };
  }, fallas);
}

const leerEspia = (page: Page, dato: 'pantallas' | 'consultasDePermiso') =>
  page.evaluate((d) => (window as unknown as ConEspia)[d], dato);
const camarasPedidas = (page: Page) =>
  page.evaluate(() => (window as unknown as ConEspia).camaras.length);

const desbloquearCamara = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as ConEspia).sinCamara = false;
  });

/** Como apagar y volver a encender la pantalla. */
const apagarYEncender = (page: Page) =>
  page.evaluate(() => {
    for (const estado of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: estado });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });

const responder = (ruta: Route, status: number, cuerpo: unknown) =>
  ruta.fulfill({
    status,
    json: cuerpo,
    headers: {
      'access-control-allow-origin': URL_PANEL,
      'access-control-allow-credentials': 'true',
    },
  });

const estadoActivo = (page: Page) =>
  page.route('**/tablet/estado', (ruta) => responder(ruta, 200, { gimnasio: 'Gimnasio Cosmos' }));

/** Una tablet ya activada (la API se simula), con el reloj fijo y una marca para ver si recarga. */
async function abrirActivada(page: Page, fallas: Fallas = {}) {
  escribirVideo(SIN_EFECTO);
  await page.clock.install({ time: MEDIODIA });
  await espiar(page, fallas);
  await estadoActivo(page);
  await page.goto('/tablet');
  await expect(page.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });
  await marcar(page);
}

const marcar = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as ConEspia).marca = true;
  });
const sigueSinRecargar = async (page: Page) => {
  expect(await page.evaluate(() => (window as unknown as ConEspia).marca)).toBe(true);
};
const pasarHoras = (page: Page, horas: number) =>
  page.clock.setSystemTime(new Date(MEDIODIA.getTime() + horas * HORA_MS));

/** Espera a que `hacer` recargue la página. */
async function recarga(page: Page, hacer: () => Promise<unknown>) {
  const cargada = page.waitForEvent('load');
  await hacer();
  await cargada;
  expect(await page.evaluate(() => 'marca' in window)).toBe(false);
}

/** Deja este navegador como tablet de entrada: la sesión del panel se cierra. */
async function activarEsteEquipo(page: Page) {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await page.getByRole('button', { name: 'Activar en este equipo' }).click();
  await page.getByRole('button', { name: 'Activar y cerrar mi sesión' }).click();
  await expect(page).toHaveURL(/\/tablet$/);
}

test('la tablet tiene su propio ícono, que abre /tablet a pantalla completa', async ({
  page,
  request,
}) => {
  const respuesta = await request.get('/tablet/manifest.webmanifest');
  expect(respuesta.headers()['content-type']).toContain('application/manifest+json');
  expect(respuesta.headers()['x-robots-tag']).toBe('noindex, nofollow');
  const panel = (await (await request.get('/manifest.webmanifest')).json()) as object;
  expect(panel).toMatchObject({ name: 'Corexa Gym', start_url: '/', display: 'standalone' });
  expect(await respuesta.json()).toEqual({
    ...panel,
    name: 'Ingreso',
    short_name: 'Ingreso',
    description: undefined,
    id: '/tablet',
    start_url: '/tablet',
    scope: '/tablet',
    display: 'fullscreen',
  });

  await page.goto('/tablet');
  await expect(page).toHaveTitle('Ingreso · Corexa Gym');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/tablet/manifest.webmanifest',
  );
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
    'content',
    'Ingreso',
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('pide que la pantalla no se apague, al abrir y cada vez que vuelve', async ({ page }) => {
  escribirVideo(SIN_EFECTO);
  await espiar(page);
  await page.goto('/tablet');
  await expect.poll(() => leerEspia(page, 'pantallas')).toBeGreaterThan(0);
  const alAbrir = await leerEspia(page, 'pantallas');
  await apagarYEncender(page);
  await expect.poll(() => leerEspia(page, 'pantallas')).toBe(alAbrir + 1);
});

test('si el equipo no deja la pantalla encendida, sigue leyendo sin avisar', async ({ page }) => {
  const errores: string[] = [];
  page.on('pageerror', (error) => errores.push(error.message));
  page.on('console', (mensaje) => {
    // El 401 de una tablet sin activar y el 400 del código inventado los escribe el navegador.
    if (mensaje.type() === 'error' && !mensaje.text().startsWith('Failed to load resource')) {
      errores.push(mensaje.text());
    }
  });
  escribirVideo(contenidoActivacion(INVENTADO));
  await espiar(page, { pantalla: 'rechazada' });
  await page.goto('/tablet');
  await expect(page.getByText(RECHAZO)).toBeVisible({ timeout: 30_000 });
  expect(await leerEspia(page, 'pantallas')).toBeGreaterThan(0);
  expect(errores).toEqual([]);
});

test('una cámara que falló al abrir se vuelve a pedir al volver y queda leyendo', async ({
  page,
}) => {
  escribirVideo(contenidoActivacion(INVENTADO));
  await espiar(page, { camara: 'bloqueada' });
  await page.goto('/tablet');
  await expect(page.getByRole('button', { name: 'Activar', exact: true })).toBeVisible();
  await expect(page.getByLabel('Cámara de la entrada')).toBeHidden();
  await desbloquearCamara(page);
  await apagarYEncender(page);
  await expect(page.getByText(RECHAZO)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('Cámara de la entrada')).toBeVisible();
});

test('con la tablet activada y sin cámara, dice cómo recuperarla', async ({ page }) => {
  await espiar(page, { camara: 'bloqueada' });
  await estadoActivo(page);
  escribirVideo(SIN_EFECTO);
  await page.goto('/tablet');
  await expect(page.getByText(SIN_CAMARA)).toBeVisible();
  await desbloquearCamara(page);
  await apagarYEncender(page);
  await expect(page.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });
});

test('si la cámara estaba ocupada, se vuelve a intentar sin que nadie la toque', async ({
  page,
}) => {
  escribirVideo(SIN_EFECTO);
  await page.clock.install({ time: MEDIODIA });
  await espiar(page, { camara: 'ocupada' });
  await estadoActivo(page);
  await page.goto('/tablet');
  await expect(page.getByText(SIN_CAMARA)).toBeVisible();
  await desbloquearCamara(page);
  await page.clock.fastForward('00:10');
  await expect(page.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });
});

test('con la cámara viva no la pide de nuevo; si quedó en pausa, la reanuda', async ({ page }) => {
  await abrirActivada(page);
  const video = page.getByLabel('Cámara de la entrada');
  const pedidas = await camarasPedidas(page);
  await video.evaluate((v: HTMLVideoElement) => {
    v.pause();
  });
  await apagarYEncender(page);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  expect(await camarasPedidas(page)).toBe(pedidas);
});

test('si la señal quedó silenciada, la cierra y pide otra', async ({ page }) => {
  await abrirActivada(page);
  const pedidas = await camarasPedidas(page);
  await page.evaluate(() => {
    const pista = (window as unknown as ConEspia).camaras.at(-1)?.getVideoTracks()[0];
    Object.defineProperty(pista, 'muted', { value: true });
  });
  await apagarYEncender(page);
  await expect.poll(() => camarasPedidas(page)).toBe(pedidas + 1);
  const estados = await page.evaluate(() =>
    (window as unknown as ConEspia).camaras.slice(-2).map((c) => c.getVideoTracks()[0]?.readyState),
  );
  expect(estados).toEqual(['ended', 'live']);
});

test('si el equipo cortó la cámara, al volver la prende y hay un solo lector', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  const respuesta = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await page.getByRole('link', { name: /Francisca Araya/ }).click();
  const socio = esquemaCodigoSocio.parse(await (await respuesta).json());

  escribirVideo(SIN_EFECTO);
  await espiar(page);
  await activarEsteEquipo(page);
  await expect(page.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });

  // El envío queda retenido: un segundo lector mandaría el suyo mientras tanto.
  const envios: Route[] = [];
  await page.route('**/tablet/ingresos', (ruta) => {
    envios.push(ruta);
  });
  await page.evaluate(() => {
    for (const pista of (window as unknown as ConEspia).camaras.at(-1)?.getTracks() ?? []) {
      pista.stop();
    }
  });
  escribirVideo(socio.contenido);
  const pedidas = await camarasPedidas(page);
  await apagarYEncender(page);
  await apagarYEncender(page);

  await expect.poll(() => envios.length, { timeout: 30_000 }).toBe(1);
  await dejarCorrerLaCamara(page, SEGUNDOS_DE_LECTURAS);
  expect(envios).toHaveLength(1);
  expect(await camarasPedidas(page)).toBe(pedidas + 1);
  await envios[0]?.continue();
  await expect(page.getByRole('status')).toContainText('Francisca');
});

test('con 12 horas abierta, se recarga al volver a la vista', async ({ page }) => {
  await abrirActivada(page);
  await pasarHoras(page, 13);
  await recarga(page, () => apagarYEncender(page));
  await expect(page.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });
});

test('de madrugada se recarga sola, sin que nadie la toque', async ({ page }) => {
  await abrirActivada(page);
  // Las 04:00 de Chile del día siguiente.
  await pasarHoras(page, 16);
  await recarga(page, () => page.clock.fastForward(INTERVALO));
});

test('antes de las 12 horas no se recarga', async ({ page }) => {
  await abrirActivada(page);
  await pasarHoras(page, 11);
  await apagarYEncender(page);
  expect(await leerEspia(page, 'consultasDePermiso')).toBe(0);
  await sigueSinRecargar(page);
  await pasarHoras(page, 13);
  await recarga(page, () => apagarYEncender(page));
});

test('una tablet sin activar no se recarga sola', async ({ page }) => {
  escribirVideo(SIN_EFECTO);
  await page.clock.install({ time: MEDIODIA });
  await espiar(page);
  await page.goto('/tablet');
  await expect(page.getByRole('heading', { name: 'Activa esta tablet' })).toBeVisible();
  await marcar(page);
  await pasarHoras(page, 13);
  await apagarYEncender(page);
  await page.clock.fastForward(INTERVALO);
  expect(await leerEspia(page, 'consultasDePermiso')).toBe(0);
  await sigueSinRecargar(page);
});

for (const caso of ['la API', 'la página'] as const) {
  test(`si al volver no responde ${caso}, espera y recarga en la siguiente revisión`, async ({
    page,
  }) => {
    await abrirActivada(page);
    let cortada = true;
    const patron = caso === 'la API' ? '**/tablet/estado' : '**/tablet';
    await page.route(patron, async (ruta) => {
      if (cortada && ruta.request().resourceType() === 'fetch') await ruta.abort();
      else await ruta.fallback();
    });
    await pasarHoras(page, 13);
    const fallida = page.waitForEvent('requestfailed', (r) => r.url().includes('/tablet'));
    await apagarYEncender(page);
    await fallida;
    await sigueSinRecargar(page);
    await expect(page.getByText(ACTIVA)).toBeVisible();

    // La 01:10 en Chile: solo recarga porque recuerda que acaba de volver.
    cortada = false;
    await recarga(page, () => page.clock.fastForward(INTERVALO));
  });
}

test('si la página responde con un error, no se recarga', async ({ page }) => {
  await abrirActivada(page);
  await page.route('**/tablet', async (ruta) => {
    if (ruta.request().resourceType() === 'fetch') await ruta.fulfill({ status: 503 });
    else await ruta.fallback();
  });
  await pasarHoras(page, 13);
  const respondida = page.waitForResponse((r) => r.status() === 503);
  await apagarYEncender(page);
  await respondida;
  await sigueSinRecargar(page);
});

for (const permiso of ['prompt', 'sin la función'] as const) {
  test(`no se recarga si el permiso de la cámara está «${permiso}»`, async ({ page }) => {
    await abrirActivada(page, { permiso });
    let consultasAlServidor = 0;
    page.on('request', (r) => {
      if (r.url().includes('/tablet')) consultasAlServidor += 1;
    });
    await pasarHoras(page, 13);
    await apagarYEncender(page);
    await expect.poll(() => leerEspia(page, 'consultasDePermiso')).toBe(1);
    await sigueSinRecargar(page);
    expect(consultasAlServidor).toBe(0);
  });
}

test('no se recarga mientras envía una lectura ni con el resultado en pantalla', async ({
  page,
}) => {
  await abrirActivada(page);
  const envios: Route[] = [];
  await page.route('**/tablet/ingresos', (ruta) => {
    envios.push(ruta);
  });
  // Al volver a prender la cámara se lee el video nuevo: el QR de un socio.
  await page.evaluate(() => {
    for (const pista of (window as unknown as ConEspia).camaras.at(-1)?.getTracks() ?? []) {
      pista.stop();
    }
  });
  escribirVideo(contenidoQr('a'.repeat(22)));
  await apagarYEncender(page);
  await expect.poll(() => envios.length, { timeout: 30_000 }).toBe(1);

  await pasarHoras(page, 13);
  await apagarYEncender(page);
  expect(await leerEspia(page, 'consultasDePermiso')).toBe(0);

  const envio = envios[0];
  if (envio === undefined) throw new Error('Falta el envío.');
  const respuesta = { resultado: 'registrado', tono: 'verde', repetido: false };
  await responder(envio, 200, { ...respuesta, mensaje: 'Adelante' });
  await expect(page.getByRole('status')).toHaveText('Adelante');
  await apagarYEncender(page);
  expect(await leerEspia(page, 'consultasDePermiso')).toBe(0);
  await sigueSinRecargar(page);
});

test('la tarjeta explica, plegado, cómo dejar la tablet solo para ingresos', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  const resumen = page.getByText('Cómo dejar la tablet solo para ingresos');
  const pasos = page.getByRole('group').filter({ has: resumen });
  await expect(pasos.getByText('Fijar aplicación')).toBeHidden();
  await resumen.press('Enter');
  for (const texto of ['Fijar aplicación', 'Acceso guiado', 'enchufada']) {
    await expect(pasos.getByText(texto)).toBeVisible();
  }
  for (const ancho of [1280, 390]) {
    await page.setViewportSize({ width: ancho, height: 844 });
    await sinDesborde(page);
    if (process.env.DIR_CAPTURAS !== undefined) {
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
      await page.screenshot({
        path: `${process.env.DIR_CAPTURAS}/plegado-${String(ancho)}-${test.info().project.name}.png`,
        fullPage: true,
      });
    }
  }
});
