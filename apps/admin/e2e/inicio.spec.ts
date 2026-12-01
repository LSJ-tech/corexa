import { expect, test } from '@playwright/test';
import { entrarComoAdmin } from './datos';

test('desde el inicio se va a cobrar en un toque y el buscador encuentra socios', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const pestanas = page.getByRole('group', { name: 'Lista por cobrar' });
  await pestanas.getByRole('button', { name: /Morosos/ }).click();
  await expect(pestanas.getByRole('button', { name: /Morosos/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.getByRole('main').getByRole('link', { name: 'Cobrar' }).first().click();
  await expect(page).toHaveURL(/\/socios\/[^?]+\?cobrar=1$/);
  const cobro = page.getByRole('region', { name: 'Registrar pago' });
  await expect(cobro.getByLabel('Monto')).toBeFocused();

  // La barra "/" lleva al buscador, salvo que se esté escribiendo.
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.press('/');
  const buscador = page.getByRole('searchbox', { name: 'Encontrar un socio' });
  await expect(buscador).toBeFocused();
  await buscador.fill('Espinoza');
  await buscador.press('Enter');

  // El texto buscado no queda en la dirección.
  await expect(page).toHaveURL(/\/socios$/);
  await expect(page.getByLabel('Buscar')).toHaveValue('Espinoza');
  await expect(page.getByRole('main').getByRole('link', { name: /Espinoza/ })).toBeVisible();
});
