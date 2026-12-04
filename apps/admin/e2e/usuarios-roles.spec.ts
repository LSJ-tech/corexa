import { expect, test } from '@playwright/test';
import { entrarComoAdmin, entrar } from './datos';

test('el administrador crea un entrenador, que entra y no ve lo contable', async ({
  page,
  browser,
}) => {
  const correo = `entrenador.${Date.now()}@example.com`;
  await entrarComoAdmin(page);
  await page.goto('/usuarios');
  await page.getByRole('button', { name: 'Nuevo usuario' }).click();

  const formulario = page.getByRole('dialog', { name: 'Nuevo usuario' });
  await expect(formulario).toContainText('Le enviamos un correo');
  await formulario.getByLabel('Nombre').fill('Entrenadora Prueba');
  await formulario.getByLabel('Correo').fill(correo);
  await formulario.getByLabel('Rol').selectOption('entrenador');
  await expect(formulario).toContainText('sin ver ingresos ni reportes');
  await formulario.getByRole('button', { name: 'Crear usuario' }).click();

  // Con el correo simulado se avisa y se entrega la contraseña de respaldo.
  const respaldo = page.getByRole('dialog', { name: 'Contraseña temporal' });
  await expect(respaldo).toContainText('modo simulado');
  const temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();

  const fila = page.getByRole('listitem').filter({ hasText: correo });
  await expect(fila).toContainText('Entrenador');
  await expect(fila.getByRole('button', { name: 'Reenviar acceso' })).toBeVisible();

  // Entra como entrenador en otra sesión y elige su propia contraseña.
  const contexto = await browser.newContext();
  const suPagina = await contexto.newPage();
  await entrar(suPagina, correo, temporal);
  await expect(suPagina.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
  await suPagina.getByLabel('Contraseña temporal').fill(temporal);
  await suPagina
    .getByLabel('Contraseña nueva', { exact: true })
    .fill('una-clave-nueva-y-larga-123');
  await suPagina.getByLabel('Repite la contraseña nueva').fill('una-clave-nueva-y-larga-123');
  await suPagina.getByRole('button', { name: 'Guardar contraseña' }).click();

  // Ve el panel operativo, pero ni el dinero cobrado ni lo que es del administrador.
  await expect(suPagina.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await expect(suPagina.getByText(/Cobrado en/)).toHaveCount(0);
  await expect(suPagina.getByText('Ingresos de los últimos 6 meses')).toHaveCount(0);
  await expect(suPagina.getByRole('link', { name: 'Usuarios' })).toHaveCount(0);
  await expect(suPagina.getByRole('link', { name: 'Configuración' })).toHaveCount(0);
  await expect(suPagina.getByRole('link', { name: 'Socios', exact: true }).first()).toBeVisible();
  await contexto.close();
});
