import { expect, test, type Page, type Route } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { dejarAvisoEnviado, reiniciarAvisosCorexa } from './ajustar-suscripcion';
import { ADMIN_COSMOS, diaDeCobroHoy, entrar, ingresar, irAlMenu, sinDesborde } from './datos';

/**
 * Avisos de COREXA en el panel: el superadmin los enciende y pone su correo, ve en la ficha el
 * último aviso enviado, y quien abre el enlace de un correo sin sesión llega a la página que pidió
 * después de entrar. Los ajustes son de toda la plataforma: el archivo parte y termina con los
 * avisos apagados y sin correo.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';
const STAFF_NORTE = 'staff.norte@example.com';
const MUESTRA_ENVIADA =
  'Te enviamos dos correos de muestra. Si no llegan, revisa la carpeta de spam.';

let gimnasio = '';
let correoAdmin = '';
let temporal = '';

test.beforeAll(reiniciarAvisosCorexa);
test.afterAll(reiniciarAvisosCorexa);

/**
 * Comprueba el ancho de un teléfono chico (375 px) y, con DIR_CAPTURAS definida, guarda capturas
 * al tamaño del proyecto y a 375 px.
 */
async function revisarDiseno(page: Page, nombre: string): Promise<void> {
  const carpeta = process.env.DIR_CAPTURAS;
  const antes = page.viewportSize();
  const capturar = async (tamano: string) => {
    if (carpeta === undefined) return;
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    const archivo = `${nombre}-${test.info().project.name}-${tamano}.png`;
    await page.screenshot({ path: `${carpeta}/${archivo}`, fullPage: true });
  };
  await capturar('normal');
  await page.setViewportSize({ width: 375, height: 812 });
  await sinDesborde(page);
  await capturar('375');
  if (antes !== null) await page.setViewportSize(antes);
}

/** Responde como la API cuando falla, sin llegar a ella. */
const responderError = (ruta: Route, status: number): Promise<void> =>
  ruta.fulfill({
    status,
    headers: {
      'access-control-allow-origin': URL_PANEL,
      'access-control-allow-credentials': 'true',
    },
    json: { error: { codigo: 'ERROR', mensaje: 'Mensaje de la API' } },
  });

const enInicio = async (page: Page): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await expect(page).toHaveURL(`${URL_PANEL}/`);
};

const enSuscripcion = async (page: Page): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Mi suscripción', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(`${URL_PANEL}/suscripcion`);
};

async function entrarComoSuperadmin(page: Page): Promise<void> {
  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
}

test('el superadmin guarda su correo, enciende los avisos y pide la muestra', async ({ page }) => {
  await entrarComoSuperadmin(page);
  await irAlMenu(page, 'Planes comerciales');

  const tarjeta = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Avisos por correo' }),
  });
  const interruptor = tarjeta.getByRole('switch', {
    name: /Avisar a los gimnasios cuando vence su mensualidad/,
  });
  const campo = tarjeta.getByLabel('Correo para alertas');
  const guardar = tarjeta.getByRole('button', { name: 'Guardar', exact: true });
  const muestra = tarjeta.getByRole('button', { name: 'Enviarme una muestra' });

  await expect(interruptor).not.toBeChecked();
  await expect(interruptor).toHaveAccessibleName(
    /5 días antes y el día que vence\. En prueba, 3 días antes\./,
  );
  await expect(campo).toHaveValue('');
  await expect(campo).toHaveAccessibleDescription(
    'Fallas del sistema y pagos que esperan tu respuesta.',
  );
  await expect(guardar).toBeDisabled();
  await expect(muestra).toBeDisabled();

  // Un correo mal escrito se dice junto al campo y no se guarda.
  await campo.fill('alertas');
  await guardar.click();
  await expect(campo).toHaveAttribute('aria-invalid', 'true');

  // Sin guardar todavía no hay a dónde mandar la muestra.
  const correo = `alertas.${String(Date.now())}@example.com`;
  await campo.fill(correo);
  await expect(muestra).toBeDisabled();
  await interruptor.check();
  await guardar.click();
  await expect(page.getByText('Los avisos por correo se guardaron.')).toBeVisible();

  await page.reload();
  await expect(interruptor).toBeChecked();
  await expect(campo).toHaveValue(correo);
  await expect(guardar).toBeDisabled();
  await revisarDiseno(page, 'avisos-tarjeta');

  await expect(muestra).toBeEnabled();
  // Si la API no puede enviarla, se muestra su mensaje.
  const rutaMuestra = `${URL_API}/v1/plataforma/avisos/muestra`;
  await page.route(rutaMuestra, (ruta) =>
    ruta.request().method() === 'OPTIONS' ? ruta.fallback() : responderError(ruta, 503),
  );
  await muestra.click();
  await expect(tarjeta.getByRole('alert')).toHaveText('Mensaje de la API');
  await page.unroute(rutaMuestra);

  await muestra.click();
  await expect(page.getByText(MUESTRA_ENVIADA)).toBeVisible();

  // Con un cambio sin guardar, la muestra iría a la dirección anterior: no se ofrece.
  await campo.fill(`otro.${correo}`);
  await expect(muestra).toBeDisabled();

  // El campo vacío quita el correo.
  await campo.fill('');
  await guardar.click();
  await expect(page.getByText('Los avisos por correo se guardaron.')).toBeVisible();
  await page.reload();
  await expect(campo).toHaveValue('');
  await expect(interruptor).toBeChecked();
  await expect(muestra).toBeDisabled();
});

test('la ficha del gimnasio muestra el último aviso enviado', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-8);
  gimnasio = `Gimnasio Avisos ${sufijo}`;
  correoAdmin = `admin.avisos.${sufijo}@example.com`;
  const plan = `Plan Avisos ${sufijo}`;

  await entrarComoSuperadmin(page);
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(plan);
  await nuevoPlan.getByLabel('Precio mensual').fill('39990');
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${plan} se creó.`)).toBeVisible();

  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correoAdmin);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const respaldo = page.getByRole('dialog', { name: 'Contraseña temporal' });
  temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $39.990 al mes` });
  await asignar.getByLabel('Día de cobro').fill(diaDeCobroHoy());
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();

  const dato = page.getByText('Último aviso por correo').locator('..');
  await expect(dato).toContainText('Todavía no se le ha enviado ninguno');

  // En UTC ya es 20, pero en Chile son las 23:00 del 19: la ficha muestra la fecha de Chile.
  await dejarAvisoEnviado(gimnasio, 'vencimiento', '2027-01-20T02:00:00Z');
  await page.reload();
  await expect(dato).toContainText('Aviso de vencimiento enviado el 19-01-2027');

  await dejarAvisoEnviado(gimnasio, 'prueba', '2027-02-03T15:00:00Z');
  await page.reload();
  await expect(dato).toContainText('Aviso de fin de la prueba enviado el 03-02-2027');
  await revisarDiseno(page, 'avisos-ficha');

  await dejarAvisoEnviado(gimnasio, 'por_vencer', '2027-03-10T15:00:00Z');
  await page.reload();
  await expect(dato).toContainText('Aviso de vencimiento enviado el 10-03-2027');
});

test('quien sale sin cambiar la contraseña temporal no deja su página a otra cuenta', async ({
  page,
}) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, temporal);
  await expect(page.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await ingresar(page, ADMIN_COSMOS);
  await enInicio(page);
});

test('con la contraseña temporal, después de cambiarla llega a la página pedida', async ({
  page,
}) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, temporal);
  await expect(page.getByRole('heading', { name: 'Cambia tu contraseña' })).toBeVisible();
  await page.getByLabel('Contraseña temporal').fill(temporal);
  await page.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await page.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await page.getByRole('button', { name: 'Guardar contraseña' }).click();
  await enSuscripcion(page);
});

test('sin sesión, el enlace a Mi suscripción pide entrar y después llega ahí', async ({ page }) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enSuscripcion(page);
  await sinDesborde(page);
});

async function cerrarSesion(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Cuenta de/ }).click();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
}

test('quien cierra sesión en Mi suscripción y vuelve a entrar llega a Inicio', async ({ page }) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enSuscripcion(page);
  await cerrarSesion(page);
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enInicio(page);
});

test('volver atrás después de cerrar sesión no cambia a dónde se entra', async ({ page }) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enSuscripcion(page);
  await irAlMenu(page, 'Socios');
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  await cerrarSesion(page);
  await expect(page).toHaveURL(`${URL_PANEL}/login`);

  await page.goBack();
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enInicio(page);
});

test('a quien se le vence la sesión con el panel abierto vuelve a entrar en Inicio', async ({
  page,
}) => {
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enSuscripcion(page);

  // El servidor deja de reconocer la sesión y ya no hay cookie para renovarla.
  await page.context().clearCookies();
  const consultas = `${URL_API}/v1/**`;
  await page.route(consultas, (ruta) =>
    ruta.request().method() === 'OPTIONS' ? ruta.fallback() : responderError(ruta, 401),
  );
  await irAlMenu(page, 'Socios');
  await expect(page).toHaveURL(`${URL_PANEL}/login`);
  await page.unroute(consultas);

  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enInicio(page);
});

test('si el navegador no deja guardar nada, se entra a Inicio sin error', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('Bloqueado', 'SecurityError');
      },
    });
  });
  await page.goto('/suscripcion');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enInicio(page);
});

test('un staff que abre el enlace de Mi suscripción entra a su Inicio, sin error', async ({
  page,
}) => {
  await page.goto('/suscripcion');
  await ingresar(page, STAFF_NORTE);
  await enInicio(page);
});

test('una dirección que no está en el menú lleva a la página de siempre', async ({ page }) => {
  await page.goto('/socios/123');
  await ingresar(page, correoAdmin, CLAVE_ADMIN);
  await enInicio(page);
});
