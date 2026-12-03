import { MENSAJES_INGRESO } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';

/**
 * Bloqueo del ingreso con deuda (diseño 2026-12-03). Se enciende en Configuración y se apaga
 * siempre al terminar: los demás tests del cartel y de recepción dan por hecho que está apagado.
 * Corre en escritorio, con un solo trabajador, así que nadie más usa el gimnasio mientras tanto.
 */
const ETIQUETA = 'No registrar el ingreso de quien tiene deuda o no está inscrito';

async function fijarBloqueo(page: Page, encendido: boolean): Promise<void> {
  await irAlMenu(page, 'Configuración');
  const casilla = page.getByLabel(ETIQUETA);
  await expect(casilla).toBeVisible();
  await casilla.setChecked(encendido);
  const guardado = page.waitForResponse(
    (r) => r.url().endsWith('/v1/configuracion') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  expect((await guardado).ok()).toBe(true);
}

/** Un socio de la lista filtrada por estado: su nombre y su RUT. */
async function socioDelEstado(page: Page, boton: RegExp, etiqueta: string) {
  await irAlMenu(page, 'Socios');
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  await page
    .getByRole('group', { name: 'Estado de cobranza' })
    .getByRole('button', { name: boton })
    .click();
  // Se exige la etiqueta del estado en la fila: mientras el filtro no se aplica, la lista sigue
  // siendo la de todos. Y la última: otros tests cobran a los primeros y los dejarían al día.
  const fila = page.getByRole('main').getByRole('listitem').filter({ hasText: etiqueta }).last();
  await expect(fila).toContainText(/\d{1,2}\.\d{3}\.\d{3}-[\dK]/);
  const texto = (await fila.textContent()) ?? '';
  return {
    fila,
    nombre: (await fila.getByRole('link').first().textContent()) ?? '',
    rut: /\d{1,2}\.\d{3}\.\d{3}-[\dK]/.exec(texto)?.[0] ?? '',
  };
}

async function nuevoCartel(page: Page): Promise<string> {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await expect(page.getByRole('heading', { name: 'Cartel de entrada' })).toBeVisible();
  const crear = page.getByRole('button', { name: 'Crear cartel' });
  const cambiar = page.getByRole('button', { name: 'Cambiar QR' });
  const enlace = page.getByRole('link', { name: 'Abrir la página del cartel' });
  await expect(crear.or(cambiar)).toBeVisible();
  if (await crear.isVisible()) {
    await crear.click();
    await expect(enlace).toBeVisible();
  }
  return (await enlace.getAttribute('href')) ?? '';
}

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

test('el cartel no deja marcar a quien debe ni a quien no está inscrito, y les dice lo mismo', async ({
  page,
  browser,
}) => {
  await entrarComoAdmin(page);
  const moroso = await socioDelEstado(page, /Morosos/, 'Moroso');
  const alDia = await socioDelEstado(page, /Al día/, 'Al día');
  const enlace = await nuevoCartel(page);

  await fijarBloqueo(page, true);
  try {
    const celular = await celularDelSocio(browser, enlace);

    await escribirYMarcar(celular, moroso.rut);
    const aviso = celular.getByRole('alert').filter({ hasText: 'Ingreso no habilitado' });
    await expect(aviso).toHaveText(MENSAJES_INGRESO.noHabilitado);
    // El mensaje no delata quién es: ni el nombre ni la palabra "moroso".
    await expect(aviso).not.toContainText(moroso.nombre.split(' ')[0] ?? '');
    await expect(aviso).not.toContainText(/moroso/i);
    expect(
      await celular.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    // Alguien que no está inscrito recibe exactamente lo mismo.
    await celular.getByRole('button', { name: 'Volver' }).click();
    await escribirYMarcar(celular, '11.111.111-1');
    await expect(
      celular.getByRole('alert').filter({ hasText: 'Ingreso no habilitado' }),
    ).toHaveText(MENSAJES_INGRESO.noHabilitado);

    // Ese RUT no queda recordado en el celular.
    await celular.reload();
    await expect(celular.getByLabel('RUT', { exact: true })).toBeVisible();

    // El socio al día sí entra.
    await escribirYMarcar(celular, alDia.rut);
    await expect(celular.getByRole('status')).toHaveText(MENSAJES_INGRESO.registrado);
  } finally {
    await fijarBloqueo(page, false);
  }
});

test('en recepción, quien debe no se registra solo: un administrador lo autoriza con un motivo', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  await fijarBloqueo(page, true);
  try {
    const { fila } = await socioDelEstado(page, /Morosos/, 'Moroso');
    await fila.getByRole('link').first().click();
    await expect(page.getByRole('heading', { name: 'Asistencia' })).toBeVisible();

    await page.getByRole('button', { name: 'Registrar ingreso' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Ingreso no habilitado' });
    await expect(dialogo).toContainText(MENSAJES_INGRESO.recepcionPorDeuda);

    // Sin motivo no se autoriza.
    await dialogo.getByRole('button', { name: 'Autorizar ingreso' }).click();
    await expect(dialogo.getByText('Escribe el motivo.')).toBeVisible();

    await dialogo
      .getByLabel('Motivo para autorizar su ingreso')
      .fill('Pagó en efectivo, regulariza hoy');
    await dialogo.getByRole('button', { name: 'Autorizar ingreso' }).click();
    await expect(page.getByText('Ingreso registrado.')).toBeVisible();
    await expect(dialogo).toBeHidden();
  } finally {
    await fijarBloqueo(page, false);
  }
});
