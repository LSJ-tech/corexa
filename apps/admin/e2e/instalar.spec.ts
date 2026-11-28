import { expect, test, type Page } from '@playwright/test';
import { entrarComoAdmin } from './datos';

/** Simula el aviso con que Chrome ofrece instalar. */
const ofrecerInstalacion = (page: Page) =>
  page.evaluate(() => {
    const evento = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(evento, {
      prompt: () => {
        document.body.dataset.instalacionPedida = 'si';
        return Promise.resolve();
      },
    });
    window.dispatchEvent(evento);
  });

test('sugiere instalar, abre la instalación y respeta el "Ahora no" por ese día', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const aviso = page.getByRole('region', { name: 'Instalar la aplicación' });
  await expect(aviso).toHaveCount(0);

  await ofrecerInstalacion(page);
  await expect(aviso).toBeVisible();
  if (process.env.DIR_CAPTURAS !== undefined) {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/instalar.png` });
  }
  await aviso.getByRole('button', { name: 'Instalar' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-instalacion-pedida', 'si');

  await ofrecerInstalacion(page);
  await aviso.getByRole('button', { name: 'Ahora no' }).click();
  await expect(aviso).toHaveCount(0);
  await ofrecerInstalacion(page);
  await expect(aviso).toHaveCount(0);

  // Como si el "Ahora no" hubiera sido ayer.
  await page.evaluate(() => {
    const ayer = new Date(Date.now() - 86_400_000).toDateString();
    localStorage.setItem('corexa-instalar-descartado', ayer);
  });
  await ofrecerInstalacion(page);
  await expect(aviso).toBeVisible();
});
