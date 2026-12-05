import { MENSAJES_INGRESO } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { abrirCobro, entrar, entrarComoAdmin, irAlMenu } from './datos';

/**
 * Solicitudes de aprobación (diseño 2026-12-05, etapa 1): el entrenador pide y el administrador
 * resuelve desde la bandeja. Corre en escritorio y en celular, siempre con un solo trabajador.
 * El bloqueo del ingreso con deuda se enciende solo en el segundo test y se apaga siempre.
 */
const CLAVE_ENTRENADOR = 'una-clave-nueva-y-larga-123';
const ETIQUETA_BLOQUEO = 'No registrar el ingreso de quien tiene deuda o no está inscrito';

/** El administrador crea un entrenador y este entra, ya con su propia contraseña. */
async function entrenadorConSesion(admin: Page, browser: Browser): Promise<Page> {
  const correo = `entrenador.solicitudes.${Date.now()}@example.com`;
  await admin.goto('/usuarios');
  await admin.getByRole('button', { name: 'Nuevo usuario' }).click();
  const formulario = admin.getByRole('dialog', { name: 'Nuevo usuario' });
  await formulario.getByLabel('Nombre').fill('Entrenadora de Solicitudes');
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

/** Abre una socia de la lista de morosos y deja la página en su ficha. */
async function abrirMoroso(page: Page, cual: 'primero' | 'ultimo'): Promise<string> {
  await irAlMenu(page, 'Socios');
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  await page
    .getByRole('group', { name: 'Estado de cobranza' })
    .getByRole('button', { name: /Morosos/ })
    .click();
  const filas = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Moroso' });
  const fila = cual === 'primero' ? filas.first() : filas.last();
  await expect(fila).toContainText(/\d{1,2}\.\d{3}\.\d{3}-[\dK]/);
  await fila.getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'Asistencia' })).toBeVisible();
  return page.url();
}

/** El contador del menú se lee como descripción del enlace; en celular hay que abrir el menú. */
async function abrirSolicitudes(page: Page): Promise<void> {
  // Se vuelve al inicio para que el contador se lea de nuevo, y se espera a que cargue el menú.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const abrir = page.getByRole('button', { name: 'Más', exact: true });
  if (await abrir.isVisible()) await abrir.click();
  const enlace = page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Solicitudes', exact: true });
  await expect(enlace).toHaveAccessibleDescription(/^[1-9]\d* por aprobar$/);
  await enlace.click();
  await expect(page.getByRole('heading', { name: 'Solicitudes', level: 1 })).toBeVisible();
}

async function fijarBloqueo(page: Page, encendido: boolean): Promise<void> {
  await irAlMenu(page, 'Configuración');
  const casilla = page.getByLabel(ETIQUETA_BLOQUEO);
  await expect(casilla).toBeVisible();
  await casilla.setChecked(encendido);
  const guardado = page.waitForResponse(
    (r) => r.url().endsWith('/v1/configuracion') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  expect((await guardado).ok()).toBe(true);
}

test('el entrenador pide anular un pago y el administrador lo aprueba desde la bandeja', async ({
  page,
  browser,
}) => {
  const motivo = `Cobrado dos veces ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);

  // El administrador cobra al primer moroso; la anulación lo devolverá a su estado de antes.
  const ficha = await abrirMoroso(page, 'primero');
  const { cobro, enVentana } = await abrirCobro(page);
  await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
  if (enVentana) await expect(cobro).toBeHidden();
  await expect(page.getByRole('button', { name: /^Anular el pago del/ })).toHaveCount(1);

  // La entrenadora no puede anular: pide la aprobación con un motivo.
  await entrenador.goto(ficha);
  await expect(entrenador.getByRole('button', { name: /^Anular el pago del/ })).toHaveCount(0);
  await entrenador.getByRole('button', { name: /^Pedir la anulación del pago del/ }).click();
  const pedido = entrenador.getByRole('dialog', { name: '¿Pedir que se anule este pago?' });
  await pedido.getByLabel('Motivo de la anulación').fill(motivo);
  await pedido.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(entrenador.getByText(/Pedimos la aprobación al administrador/)).toBeVisible();

  // Ella la ve esperando en "Mis solicitudes", sin botones para resolverla.
  await irAlMenu(entrenador, 'Solicitudes');
  const suya = entrenador.getByRole('listitem').filter({ hasText: motivo });
  await expect(suya).toContainText(/Anular el pago de \$[\d.]+ del \d{2}-\d{2}-\d{4}/);
  await expect(suya).toContainText('Vence en 24 h');
  await expect(suya.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  // El administrador ve el contador, aprueba y la ficha muestra el pago anulado.
  await abrirSolicitudes(page);
  await page
    .getByRole('listitem')
    .filter({ hasText: motivo })
    .getByRole('button', { name: 'Aprobar' })
    .click();
  // Anular un pago pide confirmar: un toque de más no lo anula.
  const confirmar = page.getByRole('dialog', { name: '¿Aprobar esta solicitud?' });
  await expect(confirmar).toContainText('El vencimiento volverá al');
  await confirmar.getByRole('button', { name: 'Sí, anular el pago' }).click();
  await expect(page.getByText('Solicitud aprobada.')).toBeVisible();
  await page.goto(ficha);
  await expect(page.getByText(`Anulado: ${motivo}`)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Anular el pago del/ })).toHaveCount(0);

  // En "Resueltas" queda constancia de quién la aprobó.
  await irAlMenu(page, 'Solicitudes');
  await page.getByRole('button', { name: 'Resueltas' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: motivo })).toContainText(
    /Aprobada por/,
  );

  await entrenador.context().close();
});

test('el entrenador pide autorizar un ingreso con deuda y el administrador lo rechaza con motivo', async ({
  page,
  browser,
}) => {
  const motivo = `Dice que paga mañana ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);
  await fijarBloqueo(page, true);
  try {
    const ficha = await abrirMoroso(page, 'ultimo');

    await entrenador.goto(ficha);
    await entrenador.getByRole('button', { name: 'Registrar ingreso' }).click();
    const dialogo = entrenador.getByRole('dialog', { name: 'Ingreso no habilitado' });
    await expect(dialogo).toContainText(MENSAJES_INGRESO.recepcionPorDeuda);
    await expect(dialogo).toContainText('vence en 10 minutos');
    await dialogo.getByLabel('Motivo para pedir su ingreso').fill(motivo);
    await dialogo.getByRole('button', { name: 'Pedir autorización' }).click();
    await expect(entrenador.getByText(/Pedimos la autorización al administrador/)).toBeVisible();

    await abrirSolicitudes(page);
    const suya = page.getByRole('listitem').filter({ hasText: motivo });
    await expect(suya).toContainText(/Autorizar el ingreso de /);
    await suya.getByRole('button', { name: 'Rechazar', exact: true }).click();
    const rechazo = page.getByRole('dialog', { name: '¿Rechazar esta solicitud?' });
    await rechazo.getByRole('button', { name: 'Rechazar solicitud' }).click();
    await expect(rechazo.getByText('Cuéntale al entrenador por qué.')).toBeVisible();
    await rechazo.getByLabel('Motivo del rechazo').fill('Primero debe regularizar el pago');
    await rechazo.getByRole('button', { name: 'Rechazar solicitud' }).click();
    await expect(page.getByText('Solicitud rechazada.')).toBeVisible();

    // La entrenadora ve el rechazo y su motivo en "Mis solicitudes".
    await irAlMenu(entrenador, 'Solicitudes');
    await entrenador.getByRole('button', { name: 'Resueltas' }).click();
    const suyaResuelta = entrenador.getByRole('listitem').filter({ hasText: motivo });
    await expect(suyaResuelta).toContainText('Rechazada');
    await expect(suyaResuelta).toContainText(
      'Motivo del rechazo: Primero debe regularizar el pago',
    );
  } finally {
    await fijarBloqueo(page, false);
    await entrenador.context().close();
  }
});
