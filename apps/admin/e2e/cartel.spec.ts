import { expect, test, type Browser, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

/** Un socio del seed que ninguna otra prueba usa para marcar ingresos. */
const SOCIO = 'Tomás López';
const RESPUESTA = 'Listo. Si estás inscrito en Gimnasio Cosmos, tu ingreso quedó registrado.';

async function rutDelSocio(page: Page): Promise<string> {
  await irAlMenu(page, 'Socios');
  // El Dashboard también lo puede nombrar (últimas llegadas): se espera la lista.
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  const fila = page.getByRole('main').getByRole('listitem').filter({ hasText: SOCIO });
  return /\d{1,2}\.\d{3}\.\d{3}-[\dK]/.exec((await fila.textContent()) ?? '')?.[0] ?? '';
}

async function verSeccionDelCartel(page: Page) {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await expect(page.getByRole('heading', { name: 'Cartel de entrada' })).toBeVisible();
}

/** Crea el cartel, o cambia su QR si ya había uno, y devuelve el enlace que lleva. */
async function nuevoCartel(page: Page): Promise<string> {
  await verSeccionDelCartel(page);
  const crear = page.getByRole('button', { name: 'Crear cartel' });
  const cambiar = page.getByRole('button', { name: 'Cambiar QR' });
  const enlace = page.getByRole('link', { name: 'Abrir la página del cartel' });
  await expect(crear.or(cambiar)).toBeVisible();
  if (await crear.isVisible()) {
    await crear.click();
    await expect(enlace).toBeVisible();
  } else {
    const anterior = await enlace.getAttribute('href');
    await cambiar.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cambiar QR' }).click();
    await expect(enlace).not.toHaveAttribute('href', anterior ?? '');
  }
  return (await enlace.getAttribute('href')) ?? '';
}

/** El celular de un socio: sin la sesión del panel. */
async function celularDelSocio(browser: Browser, enlace: string): Promise<Page> {
  const contexto = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const celular = await contexto.newPage();
  await celular.goto(enlace);
  await expect(celular.getByRole('heading', { name: 'Gimnasio Cosmos' })).toBeVisible();
  return celular;
}

async function escribirYMarcar(celular: Page, rut: string) {
  await celular.getByLabel('RUT', { exact: true }).fill(rut);
  await celular.getByRole('button', { name: 'Marcar mi ingreso' }).click();
}

test('un socio marca con el cartel, se ve en Hoy y su celular recuerda el RUT', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  const rut = await rutDelSocio(page);
  const enlace = await nuevoCartel(page);

  const celular = await celularDelSocio(browser, enlace);
  await escribirYMarcar(celular, rut);
  await expect(celular.getByRole('status')).toHaveText(RESPUESTA);
  expect(
    await celular.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  await celular.reload();
  await expect(celular.getByText(rut)).toBeVisible();
  await celular.getByRole('button', { name: 'Marcar mi ingreso' }).click();
  await expect(celular.getByRole('status')).toHaveText(RESPUESTA);
  await celular.reload();
  await celular.getByRole('button', { name: 'Usar otro RUT' }).click();
  await expect(celular.getByLabel('RUT', { exact: true })).toHaveValue('');
  await celular.reload();
  await expect(celular.getByLabel('RUT', { exact: true })).toBeVisible();

  await irAlMenu(page, 'Asistencia');
  await expect(page.getByRole('link', { name: new RegExp(SOCIO) })).toContainText('Cartel');
});

test('un RUT que no es socio recibe lo mismo y uno mal escrito se avisa antes', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  const celular = await celularDelSocio(browser, await nuevoCartel(page));

  await escribirYMarcar(celular, '11.111.111-2');
  await expect(celular.getByText('Revisa tu RUT, parece mal escrito.')).toBeVisible();
  await expect(celular.getByRole('status')).toHaveCount(0);

  await escribirYMarcar(celular, '11.111.111-1');
  await expect(celular.getByRole('status')).toHaveText(RESPUESTA);
  // Aunque ese RUT haya quedado guardado y no sea de un socio, se puede cambiar.
  await celular.reload();
  await expect(celular.getByRole('button', { name: 'Usar otro RUT' })).toBeVisible();
});

test('al cambiar el QR o desactivar el cartel, el enlace anterior deja de servir', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  const antiguo = await nuevoCartel(page);
  const nuevo = await nuevoCartel(page);
  const inactivo = 'Este cartel ya no está activo. Acércate a recepción.';

  const contexto = await browser.newContext();
  const celular = await contexto.newPage();
  await celular.goto(antiguo);
  await expect(celular.getByText(inactivo)).toBeVisible();

  await page.getByRole('link', { name: 'Imprimir cartel' }).click();
  await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();

  await verSeccionDelCartel(page);
  await page.getByRole('button', { name: 'Desactivar cartel' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Desactivar cartel' }).click();
  await expect(page.getByRole('button', { name: 'Crear cartel' })).toBeVisible();
  await celular.goto(nuevo);
  await expect(celular.getByText(inactivo)).toBeVisible();
});
