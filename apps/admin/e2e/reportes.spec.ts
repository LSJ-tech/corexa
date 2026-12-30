import { readFile } from 'node:fs/promises';
import { hoyEnChile, mesesDeInforme } from '@corexa/shared';
import { expect, test, type Page, type Route } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { entrarComoAdmin, irAlMenu, sinDesborde } from './datos';
import { entrenadorConSesion, usuarioConSesion } from './entrenador';

const INFORME = `${URL_API}/v1/exportaciones/informe*`;

const boton = (page: Page) => page.getByRole('button', { name: 'Descargar informe' });
const selector = (page: Page) => page.getByLabel('Mes', { exact: true });

/** El mes en curso y el anterior, contados como los cuenta el panel. */
function ultimosMeses(): [actual: string, anterior: string] {
  const [actual, anterior] = mesesDeInforme(hoyEnChile());
  if (actual === undefined || anterior === undefined) throw new Error('Faltan meses.');
  return [actual, anterior];
}

async function descargarInforme(page: Page, mes: string): Promise<void> {
  const descarga = page.waitForEvent('download');
  await boton(page).click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toBe(`informe-${mes}.xlsx`);
  // Un .xlsx es un ZIP: parte con "PK".
  const contenido = await readFile(await archivo.path());
  expect(contenido.subarray(0, 2).toString()).toBe('PK');
}

test('el administrador descarga el informe del mes anterior', async ({ page }) => {
  const [actual, anterior] = ultimosMeses();
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Reportes');
  await expect(page.getByRole('heading', { level: 1, name: 'Reportes' })).toBeVisible();
  await expect(selector(page)).toHaveValue(actual);
  await expect(selector(page).locator('option')).toHaveCount(24);
  await expect(selector(page).locator('option').first()).toHaveText(/ de \d{4} \(en curso\)$/);

  await selector(page).selectOption(anterior);
  await descargarInforme(page, anterior);
});

test('el staff ve la entrada y descarga el informe', async ({ page, browser }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  const staff = await usuarioConSesion(page, browser, 'staff', 'Recepción de Prueba');

  await irAlMenu(staff, 'Reportes');
  await descargarInforme(staff, actual);
  await staff.context().close();
});

test('el entrenador no ve la entrada ni puede descargar', async ({ page, browser }) => {
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);

  // En celular el menú parte cerrado: sin abrirlo, no encontrar el enlace no probaría nada.
  const mas = entrenador.getByRole('button', { name: 'Más', exact: true });
  if (await mas.isVisible()) await mas.click();
  const menu = entrenador.getByRole('navigation', { name: 'Principal' });
  await expect(menu.getByRole('link', { name: 'Socios', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Reportes', exact: true })).toHaveCount(0);

  await entrenador.goto('/reportes');
  await expect(
    entrenador.getByText('Solo el administrador y el staff pueden ver los reportes.'),
  ).toBeVisible();
  await expect(boton(entrenador)).toHaveCount(0);
  await expect(selector(entrenador)).toHaveCount(0);
  await entrenador.context().close();
});

/** Responde como la API cuando falla, sin llegar a ella. */
const responderError = (ruta: Route): Promise<void> =>
  ruta.fulfill({
    status: 503,
    headers: {
      'access-control-allow-origin': URL_PANEL,
      'access-control-allow-credentials': 'true',
    },
    json: { error: { codigo: 'ERROR', mensaje: 'Mensaje de la API' } },
  });

test('si la API falla se avisa y el botón vuelve a servir', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Reportes');
  await page.route(INFORME, (ruta) =>
    ruta.request().method() === 'OPTIONS' ? ruta.fallback() : responderError(ruta),
  );
  await boton(page).click();
  await expect(page.getByText('Mensaje de la API')).toBeVisible();
  await expect(boton(page)).toBeEnabled();

  await page.unroute(INFORME);
  await descargarInforme(page, actual);
});

test('la página no se sale de una pantalla de 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Reportes');
  await expect(boton(page)).toBeVisible();
  await sinDesborde(page);
});
