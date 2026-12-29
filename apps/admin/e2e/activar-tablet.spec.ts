import { contenidoActivacion, esquemaCodigoActivacion, esquemaCodigoSocio } from '@corexa/shared';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { dejarCorrerLaCamara, escribirVideo, OPCIONES_CAMARA } from './camara';
import { entrarComoAdmin, irAlMenu, sinDesborde } from './datos';

/** Activar la tablet de entrada con un código, sin iniciar sesión en ella (diseño 2026-12-29). */
const ACTIVA = 'Muestra tu código QR a la cámara';
const RECHAZO = 'Ese código no sirve o ya venció. Crea otro en Asistencia → Tablets y códigos.';
/** Tiene el formato correcto, pero nadie lo creó. */
const INVENTADO = '22222222';
/** Lo que alcanza para que la cámara vuelva a leer muchas veces el mismo QR. */
const SEGUNDOS_DE_LECTURAS = 3;
/** Más de dos veces lo que la ventana espera entre una consulta y la siguiente. */
const VARIAS_CONSULTAS_MS = 7000;

test.use(OPCIONES_CAMARA);

async function captura(page: Page, nombre: string) {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({
    path: `${process.env.DIR_CAPTURAS}/${nombre}-${test.info().project.name}.png`,
    fullPage: true,
  });
}

/** La misma pantalla en computador, en celular y en una tablet vertical, sin desbordes. */
async function revisarAnchos(page: Page, nombre: string) {
  const original = page.viewportSize();
  for (const [ancho, alto] of [
    [1280, 800],
    [390, 844],
    [800, 1280],
  ] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await sinDesborde(page);
    await captura(page, `${nombre}-${String(ancho)}`);
  }
  if (original !== null) await page.setViewportSize(original);
}

const tarjetaActivar = (page: Page) =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Activar una tablet' }) });

async function verTablets(page: Page) {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await expect(tarjetaActivar(page)).toBeVisible();
}

/** Crea el código en el panel y devuelve la ventana que lo muestra. */
async function crearCodigo(page: Page, nombre: string) {
  await tarjetaActivar(page).getByLabel('Nombre de la tablet').fill(nombre);
  const respuesta = page.waitForResponse((r) => r.url().endsWith('/dispositivos/codigo'));
  await tarjetaActivar(page).getByRole('button', { name: 'Crear código' }).click();
  const { codigo } = esquemaCodigoActivacion.parse(await (await respuesta).json());
  const ventana = page.getByRole('dialog', { name: `Activar "${nombre}"` });
  await expect(ventana.getByRole('img', { name: 'QR de activación' })).toBeVisible();
  return { codigo, ventana };
}

/** Otro navegador, sin sesión: la tablet de la puerta. */
async function abrirTablet(browser: Browser, preparar?: (tablet: Page) => Promise<unknown>) {
  const contexto = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const tablet = await contexto.newPage();
  const activaciones: string[] = [];
  tablet.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/tablet/activar')) activaciones.push(r.url());
  });
  await preparar?.(tablet);
  await tablet.goto('/tablet');
  await expect(tablet.getByRole('heading', { name: 'Activa esta tablet' })).toBeVisible();
  return { contexto, tablet, activaciones };
}

async function escribirCodigo(tablet: Page, codigo: string) {
  await tablet.getByLabel('Código de activación').fill(codigo);
  await tablet.getByRole('button', { name: 'Activar', exact: true }).click();
}

async function quedoActivada(page: Page, ventana: Locator, nombre: string) {
  await expect(page.getByText(`${nombre} quedó activada.`)).toBeVisible();
  await expect(ventana).toBeHidden();
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: nombre }),
  ).toHaveCount(1);
}

const nombreUnico = () => `Tablet E2E ${String(Date.now())}`;

test('se activa escribiendo el código, aunque la cámara esté bloqueada', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  await verTablets(page);
  await expect(tarjetaActivar(page)).toContainText(`abre ${new URL(page.url()).origin}/tablet`);
  await expect(page.getByRole('heading', { name: 'Usar este mismo equipo' })).toBeVisible();
  await revisarAnchos(page, 'tarjeta');
  const nombre = nombreUnico();
  const { codigo, ventana } = await crearCodigo(page, nombre);
  const escrito = `${codigo.slice(0, 4)}-${codigo.slice(4)}`;
  await expect(ventana).toContainText(escrito);
  await expect(ventana).toContainText(/Vence en (10:00|9:\d\d)/);
  await revisarAnchos(page, 'ventana');

  const { contexto, tablet } = await abrirTablet(browser, (t) =>
    t.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('denegada', 'NotAllowedError'));
    }),
  );
  await expect(tablet.getByRole('button', { name: 'Activar', exact: true })).toBeVisible();
  await expect(tablet.getByText('Muestra aquí el QR de activación')).toBeHidden();
  await expect(tablet.getByLabel('Cámara de la entrada')).toBeHidden();
  await revisarAnchos(tablet, 'tablet-sin-camara');
  await escribirCodigo(tablet, escrito.toLowerCase());

  await expect(tablet.getByText('No pudimos usar la cámara.', { exact: false })).toBeVisible();
  await expect(tablet.getByText('Gimnasio Cosmos')).toBeVisible();
  await quedoActivada(page, ventana, nombre);
  expect(tablet.url()).not.toContain(codigo);
  await contexto.close();
});

test('se activa mostrando el QR, registra un ingreso y al desactivarla vuelve a pedirlo', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  const respuesta = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await page.getByRole('link', { name: /Francisca Araya/ }).click();
  const socio = esquemaCodigoSocio.parse(await (await respuesta).json());
  await verTablets(page);
  const nombre = nombreUnico();
  const { codigo, ventana } = await crearCodigo(page, nombre);
  escribirVideo(contenidoActivacion(codigo));

  const { contexto, tablet } = await abrirTablet(browser);
  await expect(tablet.getByText(ACTIVA)).toBeVisible({ timeout: 30_000 });
  await quedoActivada(page, ventana, nombre);

  escribirVideo(socio.contenido);
  await tablet.reload();
  await expect(tablet.getByRole('status')).toContainText('¡Te damos la bienvenida, Francisca!', {
    timeout: 30_000,
  });

  await page.getByRole('button', { name: `Desactivar ${nombre}` }).click();
  await page.getByRole('button', { name: 'Desactivar tablet', exact: true }).click();
  await expect(tablet.getByRole('heading', { name: 'Activa esta tablet' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(tablet.getByText('Si eres socio, acércate a recepción.')).toBeVisible();
  await contexto.close();
});

test('un QR rechazado se envía una sola vez; escribirlo a mano sí lo intenta', async ({
  browser,
}) => {
  escribirVideo(contenidoActivacion(INVENTADO));
  const { contexto, tablet, activaciones } = await abrirTablet(browser);
  await expect(tablet.getByText(RECHAZO)).toBeVisible({ timeout: 30_000 });
  await dejarCorrerLaCamara(tablet, SEGUNDOS_DE_LECTURAS);
  expect(activaciones).toHaveLength(1);
  await revisarAnchos(tablet, 'tablet-rechazo');

  await escribirCodigo(tablet, INVENTADO);
  await expect.poll(() => activaciones.length).toBe(2);
  await expect(tablet.getByText(RECHAZO)).toBeVisible();
  await contexto.close();
});

test('sin conexión no se da el código por rechazado: la cámara vuelve a intentarlo', async ({
  browser,
}) => {
  escribirVideo(contenidoActivacion(INVENTADO));
  let cortar = true;
  const { contexto, tablet, activaciones } = await abrirTablet(browser, (t) =>
    t.route('**/tablet/activar', async (ruta) => {
      if (cortar) await ruta.abort();
      else await ruta.continue();
    }),
  );
  await expect(tablet.getByText('Sin conexión, intenta en un momento.')).toBeVisible({
    timeout: 30_000,
  });
  cortar = false;
  await expect(tablet.getByText(RECHAZO)).toBeVisible({ timeout: 30_000 });
  expect(activaciones.length).toBeGreaterThanOrEqual(2);
  await contexto.close();
});

test('el QR de un socio no hace nada en una tablet sin activar', async ({ browser }) => {
  escribirVideo('CXA1:qr-de-un-socio-que-no-activa-nada');
  const { contexto, tablet, activaciones } = await abrirTablet(browser);
  await expect(tablet.getByText('Muestra aquí el QR de activación')).toBeVisible();
  await revisarAnchos(tablet, 'tablet-sin-activar');
  await dejarCorrerLaCamara(tablet, SEGUNDOS_DE_LECTURAS);
  expect(activaciones).toHaveLength(0);
  await contexto.close();
});

test('el código vencido se oculta, se puede crear otro y se deja de consultar', async ({
  page,
}) => {
  await page.clock.install();
  await entrarComoAdmin(page);
  await verTablets(page);
  const nombre = nombreUnico();
  const { codigo, ventana } = await crearCodigo(page, nombre);
  await page.clock.fastForward('10:01');
  await expect(ventana.getByRole('button', { name: 'Crear otro código' })).toBeVisible();
  await expect(ventana.getByRole('img', { name: 'QR de activación' })).toHaveCount(0);
  await expect(ventana).not.toContainText(codigo.slice(4));
  await revisarAnchos(page, 'ventana-vencida');

  let consultas = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/asistencia/dispositivos')) consultas += 1;
  });
  await page.clock.runFor(VARIAS_CONSULTAS_MS);
  expect(consultas).toBe(0);

  await ventana.getByRole('button', { name: 'Crear otro código' }).click();
  await expect(ventana.getByRole('img', { name: 'QR de activación' })).toBeVisible();
  await ventana.getByRole('button', { name: 'Cerrar' }).click();
  await expect(ventana).toBeHidden();
});
