import { expect, test, type Browser, type Page } from '@playwright/test';
import { entrar } from './datos';

/** Un gimnasio propio de cada prueba con "Actualiza tus datos", y cómo se recorre. */

const CLAVE_ADMIN = 'una-clave-del-gimnasio-datos-123';
const AYUDA_INTERRUPTOR = 'El socio completa sus datos con un QR y recepción los aprueba.';

export interface Gimnasio {
  nombre: string;
  correo: string;
  superadmin: Page;
  admin: Page;
}

/** El superadmin crea un gimnasio propio de la prueba y su administrador entra. */
export async function gimnasioPropio(superadmin: Page, browser: Browser): Promise<Gimnasio> {
  const marca = `${String(Date.now())}-${test.info().project.name}`;
  const nombre = `Gimnasio datos ${marca}`;
  const correo = `admin.datos.${marca}@example.com`;
  await entrar(superadmin, 'superadmin@example.com');
  await superadmin.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = superadmin.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(nombre);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correo);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const temporal = (await superadmin.locator('p.select-all').innerText()).trim();
  await superadmin.getByRole('button', { name: 'Listo' }).click();

  const contexto = await browser.newContext();
  const admin = await contexto.newPage();
  await entrar(admin, correo, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin).not.toHaveURL(/cambiar-password/);
  return { nombre, correo, superadmin, admin };
}

/** Desde la página del gimnasio, en "Editar datos". El administrador recarga su sesión. */
export async function encender({ superadmin, admin, nombre }: Gimnasio): Promise<void> {
  await superadmin.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await superadmin.getByRole('button', { name: 'Editar datos' }).click();
  const formulario = superadmin.getByRole('dialog', { name: 'Editar gimnasio' });
  const casilla = formulario.getByRole('checkbox', { name: /Actualiza tus datos/ });
  await expect(casilla).toHaveAccessibleName(`Actualiza tus datos ${AYUDA_INTERRUPTOR}`);
  await expect(casilla).not.toBeChecked();
  await casilla.check();
  await formulario.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(superadmin.getByText(`${nombre} se actualizó.`)).toBeVisible();
  await admin.reload();
}

export async function abrirDatos(page: Page): Promise<void> {
  await page.goto('/socios/datos');
  await expect(page.getByRole('heading', { name: 'Datos por aprobar', level: 1 })).toBeVisible();
}

export async function copiarEnlace(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByText('Enlace copiado.').last()).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

export async function crearQr(page: Page): Promise<string> {
  await abrirDatos(page);
  await page.getByRole('button', { name: 'Crear QR' }).click();
  await expect(page.getByRole('button', { name: 'Cambiar QR' })).toBeVisible();
  return copiarEnlace(page);
}

/** El celular de un socio: sin la sesión del panel. */
export async function celularDelSocio(browser: Browser, enlace: string): Promise<Page> {
  const contexto = await browser.newContext({ viewport: { width: 375, height: 740 } });
  const celular = await contexto.newPage();
  await celular.goto(enlace);
  return celular;
}

export const cabecera = (page: Page, nombre: string) =>
  page.getByRole('button', { name: new RegExp(`^${nombre}.*enviado`) });
export const tarjeta = (page: Page, nombre: string) =>
  page.getByRole('listitem').filter({ has: cabecera(page, nombre) });

export async function descartar(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  const dialogo = page.getByRole('dialog', { name: '¿Descartar estos datos?' });
  await expect(dialogo).toContainText('la ficha no cambia');
  await dialogo.getByRole('button', { name: 'Descartar', exact: true }).click();
}
