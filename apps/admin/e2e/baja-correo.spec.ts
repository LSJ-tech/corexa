import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { ADMIN_COSMOS, entrarComoAdmin, rutUnico, sinDesborde } from './datos';
import { comoMigrador } from './sembrar-rescate';

/**
 * El enlace para dejar de recibir correos y los permisos en la ficha. El socio se escribe directo
 * en la base de tests, en el gimnasio de ejemplo: todo es ficticio.
 */

test.describe.configure({ mode: 'serial' });

const NO_DISPONIBLE =
  'Este enlace no está disponible. Pide en recepción que dejen de enviarte correos.';
const EXPLICACION = 'Si no quieres recibir más correos sobre tu plan y tus pagos, toca el botón.';
const LISTO = 'Listo. No te enviaremos más correos de avisos.';
const SIN_CONEXION = 'No pudimos conectar con el servidor. Revisa tu conexión.';
const AL_QUITAR = 'Al guardar queda anotado que pidió no recibir correos.';
// La fecha, por su forma: la prueba puede cruzar la medianoche.
const PIDIO_NO_RECIBIR = /^Pidió no recibir correos el \d{2}-\d{2}-\d{4}$/;
const DIALOGO_BAJA =
  /El socio pidió no recibir correos el \d{2}-\d{2}-\d{4}\. Vuelve a marcar el correo solo si te lo pidió\./;

let gimnasio = '';
let socioId = '';
let codigo = '';

/** Con DIR_CAPTURAS definida, una captura por ancho; siempre revisa que no haya desborde. */
async function capturar(page: Page, nombre: string): Promise<void> {
  const original = page.viewportSize() ?? { width: 1280, height: 800 };
  const proyecto = test.info().project.name;
  const anchos = proyecto === 'celular' ? [320, 390] : [320, 390, 1280];
  for (const ancho of anchos) {
    await page.setViewportSize({ width: ancho, height: original.height });
    await sinDesborde(page);
    if (process.env.DIR_CAPTURAS !== undefined) {
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
      await page.screenshot({
        path: `${process.env.DIR_CAPTURAS}/${nombre}-${proyecto}-${String(ancho)}.png`,
        fullPage: true,
      });
    }
  }
  await page.setViewportSize(original);
}

/** El celular del socio: sin la sesión del panel. */
async function celularDelSocio(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({
    baseURL: URL_PANEL,
    viewport: { width: 390, height: 780 },
  });
  return contexto.newPage();
}

const boton = (page: Page) => page.getByRole('button', { name: 'No recibir más avisos' });
const permiso = (page: Page, canal: 'correo' | 'WhatsApp') =>
  page.locator('dt', { hasText: `Avisos por ${canal}` }).locator('xpath=following-sibling::dd[1]');
const casillaCorreo = (page: Page) =>
  page.getByRole('checkbox', { name: /^Acepta avisos por correo/ });
const casillaWhatsapp = (page: Page) => page.getByRole('checkbox', { name: /por WhatsApp/ });
const dialogoBaja = (page: Page) => page.getByRole('dialog', { name: 'El socio pidió la baja' });

async function abrirFicha(page: Page): Promise<void> {
  await entrarComoAdmin(page);
  await page.goto(`/socios/${socioId}`);
  await expect(page.getByRole('heading', { name: 'Berta Ejemplo', level: 1 })).toBeVisible();
}

async function editar(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Editar datos' }).click();
}

const guardar = (page: Page) => page.getByRole('button', { name: 'Guardar cambios' }).click();

test.beforeAll(async () => {
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      `INSERT INTO socios (gimnasio_id, rut, nombre, apellido, telefono, email,
                           acepta_correo, acepta_correo_en)
       SELECT gimnasio_id, $2, 'Berta', 'Ejemplo', '+56911112222', 'berta@example.com', true, now()
         FROM usuarios WHERE email = $1
       RETURNING id, codigo_avisos AS codigo,
                 (SELECT nombre FROM gimnasios g WHERE g.id = gimnasio_id) AS gimnasio`,
      [ADMIN_COSMOS, rutUnico().replaceAll('.', '')],
    );
    const fila = rows[0] as unknown as { id: string; codigo: string; gimnasio: string };
    ({ id: socioId, codigo, gimnasio } = fila);
  });
});

test('abrir el enlace no da de baja a nadie', async ({ browser, page }) => {
  const celular = await celularDelSocio(browser);
  const bajas: string[] = [];
  celular.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().endsWith('/baja')) bajas.push(pedido.url());
  });
  const respuesta = await celular.goto(`/avisos-correo/${codigo}`);
  expect(respuesta?.headers()['cache-control']).toContain('no-store');
  expect(respuesta?.headers()['referrer-policy']).toBe('no-referrer');
  expect(respuesta?.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await expect(
    celular.getByRole('heading', { name: `Avisos de ${gimnasio}`, level: 1 }),
  ).toBeVisible();
  await expect(celular.getByText(EXPLICACION)).toBeVisible();
  await expect(boton(celular)).toBeVisible();
  await expect(celular.getByText('Berta')).toHaveCount(0);
  await expect(celular).toHaveTitle('Avisos por correo');
  await capturar(celular, 'baja-antes');
  expect(bajas).toEqual([]);
  await celular.context().close();

  await abrirFicha(page);
  await expect(permiso(page, 'correo')).toContainText('Autorizado el');
  await capturar(page, 'ficha-autorizado');
});

test('tocar el botón da de baja, y sin conexión el botón sigue ahí', async ({ browser, page }) => {
  const celular = await celularDelSocio(browser);
  await celular.goto(`/avisos-correo/${codigo}`);
  await expect(boton(celular)).toBeVisible();

  await celular.context().setOffline(true);
  await boton(celular).click();
  await expect(celular.getByRole('alert').filter({ hasText: SIN_CONEXION })).toBeVisible();
  await expect(boton(celular)).toBeEnabled();
  await capturar(celular, 'baja-sin-conexion');
  await celular.context().setOffline(false);

  await boton(celular).click();
  await expect(celular.getByRole('status')).toContainText(LISTO);
  await expect(celular.getByRole('status')).toContainText(
    'Si cambias de opinión, pídelo en recepción.',
  );
  await expect(celular.getByText(LISTO)).toBeFocused();
  await expect(boton(celular)).toHaveCount(0);
  await capturar(celular, 'baja-despues');
  await celular.context().close();

  await abrirFicha(page);
  await expect(permiso(page, 'correo')).toHaveText(PIDIO_NO_RECIBIR);
  await capturar(page, 'ficha-pidio-no-recibir');
});

test('reactivar el correo se confirma, y quitarlo vuelve a anotar la baja', async ({ page }) => {
  await abrirFicha(page);
  const marcarYGuardar = async () => {
    await editar(page);
    await casillaCorreo(page).check();
    await guardar(page);
    await expect(dialogoBaja(page)).toContainText(DIALOGO_BAJA);
  };

  await marcarYGuardar();
  await capturar(page, 'dialogo-baja-correo');
  await dialogoBaja(page).getByRole('button', { name: 'Guardar sin correo' }).click();
  await expect(permiso(page, 'correo')).toHaveText(PIDIO_NO_RECIBIR);

  await marcarYGuardar();
  await dialogoBaja(page).getByRole('button', { name: 'Sí, me lo pidió' }).click();
  await expect(permiso(page, 'correo')).toContainText('Autorizado el');

  await editar(page);
  await expect(casillaCorreo(page)).not.toHaveAccessibleName(new RegExp(AL_QUITAR));
  await casillaCorreo(page).uncheck();
  await expect(casillaCorreo(page)).toHaveAccessibleName(new RegExp(AL_QUITAR));
  await capturar(page, 'editar-quitar-correo');
  await guardar(page);
  await expect(permiso(page, 'correo')).toHaveText(PIDIO_NO_RECIBIR);
});

test('con las dos bajas se preguntan una después de otra, sin perder la primera', async ({
  page,
}) => {
  await comoMigrador(async (cliente) => {
    await cliente.query('UPDATE socios SET whatsapp_baja_en = now() WHERE id = $1', [socioId]);
  });
  await abrirFicha(page);
  await editar(page);
  await casillaWhatsapp(page).check();
  await casillaCorreo(page).check();
  await guardar(page);

  await expect(dialogoBaja(page)).toContainText('respondió BAJA');
  await dialogoBaja(page).getByRole('button', { name: 'Sí, me lo pidió' }).click();
  await expect(dialogoBaja(page)).toContainText('pidió no recibir correos');
  await dialogoBaja(page).getByRole('button', { name: 'Guardar sin correo' }).click();

  await expect(permiso(page, 'WhatsApp')).toContainText('Autorizado el');
  await expect(permiso(page, 'correo')).toHaveText(PIDIO_NO_RECIBIR);
});

test('quien nunca dio permiso sale como no autorizado', async ({ page }) => {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios SET acepta_correo = false, acepta_correo_en = NULL, correo_baja_en = NULL
        WHERE id = $1`,
      [socioId],
    );
  });
  await abrirFicha(page);
  await expect(permiso(page, 'correo')).toHaveText('No autorizado');
  await capturar(page, 'ficha-no-autorizado');
});

test('un enlace que no es de nadie no ofrece el botón', async ({ browser }) => {
  const celular = await celularDelSocio(browser);
  await celular.goto('/avisos-correo/abcdefghijklmnopqrstuv');
  await expect(celular.getByRole('status')).toHaveText(NO_DISPONIBLE);
  await expect(boton(celular)).toHaveCount(0);
  await capturar(celular, 'baja-no-valido');

  // Si no se puede preguntar por el enlace, se puede reintentar.
  await celular.route(`${URL_API}/v1/avisos-correo/**`, (ruta) => ruta.abort());
  await celular.reload();
  await expect(celular.getByRole('alert').filter({ hasText: SIN_CONEXION })).toBeVisible();
  await celular.unroute(`${URL_API}/v1/avisos-correo/**`);
  await celular.getByRole('button', { name: 'Reintentar' }).click();
  await expect(celular.getByRole('status')).toHaveText(NO_DISPONIBLE);
  await celular.context().close();
});
