import { calcularDigitoVerificador, diaDe, formatearRut, hoyEnChile } from '@corexa/shared';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomInt } from 'node:crypto';

/** Contraseña del seed en los E2E (base de tests, datos ficticios). */
export const PASSWORD_SEED_E2E = 'clave-del-seed-para-e2e';

export const ADMIN_COSMOS = 'admin.cosmos@example.com';
export const STAFF_COSMOS = 'staff.cosmos@example.com';

/** RUT ficticio válido, distinto en cada ejecución, escrito con puntos. */
export function rutUnico(): string {
  const cuerpo = String(45_000_000 + (Date.now() % 4_000_000));
  return formatearRut(`${cuerpo}-${calcularDigitoVerificador(cuerpo)}`);
}

/**
 * Celular ficticio distinto en cada llamada: con uno repetido, el alta pregunta si es otra persona.
 * Al azar, para que tampoco se repita entre proyectos ni entre corridas sobre la misma base.
 */
export function telefonoUnico(): string {
  const numero = String(randomInt(0, 100_000_000)).padStart(8, '0');
  return `9 ${numero.slice(0, 4)} ${numero.slice(4)}`;
}

/**
 * El día de hoy como día de cobro: con él, el primer pago de un gimnasio que parte hoy son meses
 * completos y no un tramo proporcional, así que el monto no depende de la fecha en que corre el test.
 */
export function diaDeCobroHoy(): string {
  return String(diaDe(hoyEnChile()));
}

export async function entrar(
  page: Page,
  email: string,
  password = PASSWORD_SEED_E2E,
): Promise<void> {
  await page.goto('/login');
  await ingresar(page, email, password);
}

/** Llena el ingreso al que llevó la redirección: ir a /login perdería la página que se pidió. */
export async function ingresar(
  page: Page,
  email: string,
  password = PASSWORD_SEED_E2E,
): Promise<void> {
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Correo').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

export async function entrarComoAdmin(page: Page): Promise<void> {
  await entrar(page, ADMIN_COSMOS);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
}

/** El cobro de la ficha: fijo al costado en computador; en celular se abre en una ventana. */
export async function abrirCobro(page: Page): Promise<{ cobro: Locator; enVentana: boolean }> {
  const abrir = page.getByRole('button', { name: 'Registrar pago', exact: true });
  const panel = page.getByRole('region', { name: 'Registrar pago' });
  await expect(panel.or(abrir)).toBeVisible();
  if (await panel.isVisible()) return { cobro: panel, enVentana: false };
  await abrir.click();
  return { cobro: page.getByRole('dialog', { name: 'Registrar pago' }), enVentana: true };
}

/**
 * En celular el menú está cerrado: primero se abre. Espera a llegar: si no, lo que sigue podría
 * tocar algo parecido en la página anterior (Inicio también enlaza a los socios que llegaron).
 */
export async function irAlMenu(page: Page, enlace: string): Promise<void> {
  const abrir = page.getByRole('button', { name: 'Más', exact: true });
  if (await abrir.isVisible()) await abrir.click();
  const opcion = page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: enlace, exact: true });
  const destino = await opcion.getAttribute('href');
  await opcion.click();
  await expect(page).toHaveURL((url) => url.pathname === destino);
}

/** Que la página no se ensanche más que la pantalla. */
export async function sinDesborde(page: Page): Promise<void> {
  const ancho = await page.evaluate(() => ({
    contenido: document.documentElement.scrollWidth,
    pantalla: document.documentElement.clientWidth,
  }));
  expect(ancho.contenido).toBeLessThanOrEqual(ancho.pantalla);
}

/** Con DIR_CAPTURAS, guarda la pantalla completa, con el nombre del proyecto. */
export async function captura(page: Page, nombre: string): Promise<void> {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
}

/** Sin desborde y con captura en computador (1280) y en celular (390). Deja el ancho que había. */
export async function capturaEnDosAnchos(page: Page, nombre: string): Promise<void> {
  const antes = page.viewportSize();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await sinDesborde(page);
    await captura(page, `${nombre}-${String(width)}`);
  }
  if (antes !== null) await page.setViewportSize(antes);
}
