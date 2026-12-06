import { expect, type Browser, type Page } from '@playwright/test';
import { entrar } from './datos';

/** Contraseña que elige el entrenador de prueba al crear su cuenta. */
export const CLAVE_ENTRENADOR = 'una-clave-nueva-y-larga-123';

/** El administrador crea un entrenador y este entra, ya con su propia contraseña. */
export async function entrenadorConSesion(admin: Page, browser: Browser): Promise<Page> {
  const correo = `entrenador.prueba.${Date.now()}@example.com`;
  await admin.goto('/usuarios');
  await admin.getByRole('button', { name: 'Nuevo usuario' }).click();
  const formulario = admin.getByRole('dialog', { name: 'Nuevo usuario' });
  await formulario.getByLabel('Nombre').fill('Entrenadora de Prueba');
  await formulario.getByLabel('Correo').fill(correo);
  await formulario.getByLabel('Rol').selectOption('entrenador');
  await formulario.getByRole('button', { name: 'Crear usuario' }).click();
  const respaldo = admin.getByRole('dialog', { name: 'Contraseña temporal' });
  const temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();

  const contexto = await browser.newContext();
  const suPagina = await contexto.newPage();
  await entrar(suPagina, correo, temporal);
  await expect(suPagina.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
  await suPagina.getByLabel('Contraseña temporal').fill(temporal);
  await suPagina.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ENTRENADOR);
  await suPagina.getByLabel('Repite la contraseña nueva').fill(CLAVE_ENTRENADOR);
  await suPagina.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(suPagina.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  return suPagina;
}
