import { calcularDigitoVerificador, formatearRut } from '@corexa/shared';
import { expect, type Page } from '@playwright/test';

/** Contraseña del seed en los E2E (base de tests, datos ficticios). */
export const PASSWORD_SEED_E2E = 'clave-del-seed-para-e2e';

export const ADMIN_COSMOS = 'admin.cosmos@example.com';
export const STAFF_COSMOS = 'staff.cosmos@example.com';

/** RUT ficticio válido, distinto en cada ejecución, escrito con puntos. */
export function rutUnico(): string {
  const cuerpo = String(45_000_000 + (Date.now() % 4_000_000));
  return formatearRut(`${cuerpo}-${calcularDigitoVerificador(cuerpo)}`);
}

export async function entrar(
  page: Page,
  email: string,
  password = PASSWORD_SEED_E2E,
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Correo').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

export async function entrarComoAdmin(page: Page): Promise<void> {
  await entrar(page, ADMIN_COSMOS);
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
