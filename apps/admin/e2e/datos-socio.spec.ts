import { expect, test, type Browser, type Page } from '@playwright/test';
import { entrar, rutUnico, sinDesborde } from './datos';
import { entrenadorConSesion, usuarioConSesion } from './entrenador';

const CLAVE_ADMIN = 'una-clave-del-gimnasio-datos-123';
const AYUDA_INTERRUPTOR = 'Enciéndela solo con la revisión legal del aviso de privacidad.';
const INACTIVO = 'Este código ya no está activo. Acércate a recepción.';
const LISTO = 'Listo. El gimnasio revisará tus datos.';
const SIN_CONEXION = 'No pudimos conectar con el servidor. Revisa tu conexión.';

interface Gimnasio {
  nombre: string;
  superadmin: Page;
  admin: Page;
}

/** El superadmin crea un gimnasio propio de la prueba y su administrador entra. */
async function gimnasioPropio(superadmin: Page, browser: Browser): Promise<Gimnasio> {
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
  return { nombre, superadmin, admin };
}

/** Desde la página del gimnasio, en "Editar datos". El administrador recarga su sesión. */
async function encender({ superadmin, admin, nombre }: Gimnasio): Promise<void> {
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

const captura = async (page: Page, nombre: string) => {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
};

const tituloQr = (page: Page) => page.getByRole('heading', { name: 'QR para actualizar datos' });

async function abrirDatos(page: Page): Promise<void> {
  await page.goto('/socios/datos');
  await expect(page.getByRole('heading', { name: 'Datos por aprobar', level: 1 })).toBeVisible();
}

async function copiarEnlace(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByText('Enlace copiado.').last()).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

async function crearQr(page: Page): Promise<string> {
  await abrirDatos(page);
  await page.getByRole('button', { name: 'Crear QR' }).click();
  await expect(page.getByRole('button', { name: 'Cambiar QR' })).toBeVisible();
  return copiarEnlace(page);
}

/** El celular de un socio: sin la sesión del panel. */
async function celularDelSocio(browser: Browser, enlace: string): Promise<Page> {
  const contexto = await browser.newContext({ viewport: { width: 375, height: 740 } });
  const celular = await contexto.newPage();
  await celular.goto(enlace);
  return celular;
}

const campos = (page: Page) => ({
  nombre: page.getByLabel('Nombre', { exact: true }),
  apellido: page.getByLabel('Apellido', { exact: true }),
  rut: page.getByLabel('RUT', { exact: true }),
  celular: page.getByLabel('Celular', { exact: true }),
  correo: page.getByLabel('Correo (opcional)', { exact: true }),
});

async function escribir(page: Page, rut: string) {
  const c = campos(page);
  await c.nombre.fill('Ana');
  await c.apellido.fill('Ejemplo');
  await c.rut.fill(rut);
  await c.celular.fill('9 1111 2222');
}

const enviar = (page: Page) => page.getByRole('button', { name: 'Enviar' });

test('el superadmin la enciende, el staff crea el QR e imprime el cartel y el entrenador no lo ve', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  const { admin } = gimnasio;

  // Apagada: la dirección muestra Socios, como la pestaña Rescate muestra "Hoy".
  await admin.goto('/socios/datos');
  await expect(admin).toHaveURL(/\/socios$/);

  await encender(gimnasio);

  const staff = await usuarioConSesion(admin, browser, 'staff', 'Recepción de Prueba');
  const enlace = await crearQr(staff);
  expect(enlace).toMatch(/^http:\/\/localhost:3100\/mis-datos\/[\w-]{22}$/);
  await sinDesborde(staff);
  await captura(staff, 'panel-qr');

  await staff.getByRole('link', { name: 'Imprimir cartel' }).click();
  await expect(staff.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  const hoja = staff.getByRole('main');
  await expect(hoja.getByText(gimnasio.nombre, { exact: true })).toBeVisible();
  await expect(hoja.getByText('Actualiza tus datos', { exact: true })).toBeVisible();
  await expect(staff.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  await sinDesborde(staff);
  await captura(staff, 'cartel');

  const entrenadora = await entrenadorConSesion(admin, browser);
  await abrirDatos(entrenadora);
  await expect(tituloQr(entrenadora)).toHaveCount(0);
  await expect(entrenadora.getByRole('button', { name: 'Crear QR' })).toHaveCount(0);
});

test('un socio envía sus datos desde su celular, sin perder lo escrito si algo falla', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  await encender(gimnasio);
  const celular = await celularDelSocio(browser, await crearQr(gimnasio.admin));
  let envios = 0;
  celular.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().includes('/v1/mis-datos/')) envios += 1;
  });

  await expect(celular.getByText(gimnasio.nombre, { exact: true })).toBeVisible();
  await expect(
    celular.getByRole('heading', { name: 'Actualiza tus datos', level: 1 }),
  ).toBeVisible();
  const c = campos(celular);
  await expect(c.nombre).toHaveAttribute('autocomplete', 'given-name');
  await expect(c.apellido).toHaveAttribute('autocomplete', 'family-name');
  await expect(c.rut).toHaveAttribute('autocomplete', 'off');
  await expect(c.celular).toHaveAttribute('autocomplete', 'tel');
  await expect(c.celular).toHaveAttribute('inputmode', 'tel');
  await expect(c.correo).toHaveAttribute('autocomplete', 'email');
  await expect(c.correo).toHaveAttribute('inputmode', 'email');
  const whatsapp = celular.getByRole('checkbox', { name: 'Quiero recibir avisos por WhatsApp' });
  const porCorreo = celular.getByRole('checkbox', { name: 'Quiero recibir avisos por correo' });
  await expect(whatsapp).not.toBeChecked();
  await expect(porCorreo).not.toBeChecked();
  await sinDesborde(celular);
  await captura(celular, 'socio');

  // Errores por campo antes de enviar, con foco en el primero.
  await enviar(celular).click();
  await expect(c.nombre).toBeFocused();
  for (const campo of [c.nombre, c.apellido, c.rut, c.celular]) {
    await expect(campo).toHaveAttribute('aria-invalid', 'true');
  }
  await expect(c.rut).toHaveAccessibleDescription(
    'Ingresa un RUT válido, por ejemplo 12.345.678-5.',
  );
  await expect(c.correo).toHaveAttribute('aria-invalid', 'false');
  await sinDesborde(celular);
  await captura(celular, 'socio-errores');

  const rut = rutUnico();
  await escribir(celular, rut);
  await porCorreo.check();
  await enviar(celular).click();
  await expect(c.correo).toBeFocused();
  await expect(c.correo).toHaveAccessibleDescription(
    'Para aceptar avisos por correo, ingresa un correo.',
  );
  await c.correo.fill('ana@ejemplo.cl');
  await c.celular.fill('2 2345 6789');
  await enviar(celular).click();
  await expect(c.celular).toBeFocused();
  await expect(c.celular).toHaveAccessibleDescription(
    'Ingresa un celular, por ejemplo +56 9 1234 5678.',
  );
  await c.celular.fill('9 1111 2222');
  expect(envios).toBe(0);

  // El aviso de privacidad se abre aparte: lo escrito sigue ahí.
  const aparte = celular.waitForEvent('popup');
  await celular.getByRole('link', { name: /Cómo usamos tus datos/ }).click();
  const aviso = await aparte;
  await expect(
    aviso.getByRole('heading', { name: `Aviso de privacidad de ${gimnasio.nombre}` }),
  ).toBeVisible();
  await sinDesborde(aviso);
  await aviso.close();
  await expect(c.rut).toHaveValue(rut);

  await celular.context().setOffline(true);
  await enviar(celular).click();
  await expect(celular.getByRole('alert').filter({ hasText: SIN_CONEXION })).toBeVisible();
  await expect(c.nombre).toHaveValue('Ana');
  await expect(c.rut).toHaveValue(rut);
  await expect(porCorreo).toBeChecked();
  await celular.context().setOffline(false);

  // Lo que la API rechace se marca en su campo.
  await celular.route('**/v1/mis-datos/**', (ruta) =>
    ruta.fulfill({
      status: 400,
      headers: {
        'access-control-allow-origin': 'http://localhost:3100',
        'access-control-allow-credentials': 'true',
      },
      json: {
        error: {
          codigo: 'DATOS_INVALIDOS',
          mensaje: 'Datos inválidos.',
          detalles: [{ campo: 'apellido', mensaje: 'Revisa tu apellido.' }],
        },
      },
    }),
  );
  await enviar(celular).click();
  await expect(c.apellido).toBeFocused();
  await expect(c.apellido).toHaveAccessibleDescription('Revisa tu apellido.');
  await celular.unroute('**/v1/mis-datos/**');

  envios = 0;
  await enviar(celular).dblclick();
  await expect(celular.getByRole('status')).toHaveText(LISTO);
  await expect(enviar(celular)).toHaveCount(0);
  await expect(c.rut).toHaveCount(0);
  expect(envios).toBe(1);
  // El RUT no queda guardado en el celular.
  const guardado = await celular.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]),
  );
  expect(guardado).not.toContain(rut);
  expect(guardado).not.toContain(rut.replaceAll('.', ''));
  await captura(celular, 'socio-listo');
});

test('al cambiar o desactivar el QR, el enlace anterior deja de servir', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  await encender(gimnasio);
  const { admin } = gimnasio;
  const antiguo = await crearQr(admin);
  const abierto = await celularDelSocio(browser, antiguo);
  const rut = rutUnico();
  await escribir(abierto, rut);

  await admin.getByRole('button', { name: 'Cambiar QR' }).click();
  const cambio = admin.getByRole('dialog', { name: '¿Cambiar el QR?' });
  await expect(cambio).toContainText('El QR impreso dejará de servir.');
  await cambio.getByRole('button', { name: 'Cambiar QR' }).click();
  await expect(cambio).toHaveCount(0);
  const nuevo = await copiarEnlace(admin);
  expect(nuevo).not.toBe(antiguo);

  // Con el formulario ya abierto: se dice por qué, y no se pierde lo escrito.
  await enviar(abierto).click();
  await expect(abierto.getByRole('alert').filter({ hasText: INACTIVO })).toBeVisible();
  await expect(campos(abierto).rut).toHaveValue(rut);
  await abierto.reload();
  await expect(abierto.getByText(INACTIVO)).toBeVisible();
  await expect(enviar(abierto)).toHaveCount(0);
  await expect(campos(abierto).rut).toHaveCount(0);
  await captura(abierto, 'socio-inactivo');

  await admin.getByRole('button', { name: 'Desactivar QR' }).click();
  const apagado = admin.getByRole('dialog', { name: '¿Desactivar el QR?' });
  await expect(apagado).toContainText('El QR impreso dejará de servir.');
  await apagado.getByRole('button', { name: 'Desactivar QR' }).click();
  await expect(admin.getByRole('button', { name: 'Crear QR' })).toBeVisible();
  await abierto.goto(nuevo);
  await expect(abierto.getByText(INACTIVO)).toBeVisible();
  await expect(enviar(abierto)).toHaveCount(0);
});
