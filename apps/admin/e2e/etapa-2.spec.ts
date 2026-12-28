import { expect, test } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

test('el inicio muestra lo esperado del mes y la lista por cobrar suma montos', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  await expect(page.getByRole('heading', { name: /^Esperado en / })).toBeVisible();
  await expect(page.getByText(/^Falta por vencer/)).toBeVisible();

  const pestanas = page.getByRole('group', { name: 'Lista por cobrar' });
  await expect(pestanas.getByRole('button', { name: /^Todos por cobrar \d+ \$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(pestanas.getByRole('button', { name: /^Morosos \d+ \$/ })).toBeVisible();
});

test('socios se filtra por plan y morosos por atraso', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  await expect(page.getByText(/^\d+ socios?$/)).toBeVisible();
  await page.getByLabel('Plan', { exact: true }).selectOption({ label: 'Estudiante' });
  await expect(page).toHaveURL(/planId=/);
  await expect(page.getByRole('main').getByRole('listitem').first()).toContainText('Estudiante');
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Trimestral' }),
  ).toHaveCount(0);

  await irAlMenu(page, 'Morosos');
  const atraso = page.getByRole('group', { name: 'Filtrar por atraso' });
  await atraso.getByRole('button', { name: /^Más de 30 días/ }).click();
  await expect(page).toHaveURL(/atraso=mas30$/);
  await expect(page.getByRole('main').getByRole('listitem').first()).toContainText(
    /\d{2,} días de atraso/,
  );
  await expect(page.getByText(/^Deuda total: \$/)).toBeVisible();
});
