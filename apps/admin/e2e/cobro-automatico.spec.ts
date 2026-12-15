import { formatearFecha, hoyEnChile, sumarDias, type FechaISO } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { incluirCobroAutomatico } from './ajustar-suscripcion';
import { atrasarMembresia } from './atrasar-membresia';
import { abrirCobro, entrar, irAlMenu, rutUnico } from './datos';
import { entrenadorConSesion } from './entrenador';

/**
 * Cobro automático de punta a punta con el proveedor simulado (`PAGOS_MODO=fake`): el administrador
 * lo enciende, el socio inscribe su tarjeta desde su enlace (la página de Mercado Pago es de
 * mentira y "el socio autorizó" se da por la ruta que solo existe en las pruebas), la ficha lo
 * muestra y se cancela. Usa un plan comercial y un gimnasio propios en cada ejecución.
 *
 * No incluye que un cargo simulado mueva el vencimiento: aplicar los cargos es de otra etapa.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';
const PRECIO = 25_000;
const CORREO_SOCIO = 'socio.prueba@example.com';
const TEXTO_AVISO_MANO =
  'Este socio tiene cobro automático; si pagas aquí, el próximo cargo igual se hará.';

let sufijo = '';
let gimnasio = '';
let correoAdmin = '';
let plan = '';

interface Socio {
  nombre: string;
  nombreCompleto: string;
  rut: string;
  /** Su ficha y su enlace de pago. */
  ficha: string;
  enlace: string;
  vencimiento: FechaISO;
}

/** Con DIR_CAPTURAS definida, guarda una captura para revisar el diseño. */
async function capturar(page: Page, nombre: string): Promise<void> {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
}

/** Una pestaña aparte, con su propia sesión (o ninguna, como el socio). */
async function pestanaNueva(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  return contexto.newPage();
}

/** Que la página no se ensanche más que la pantalla. */
async function sinDesborde(page: Page): Promise<void> {
  const ancho = await page.evaluate(() => ({
    contenido: document.documentElement.scrollWidth,
    pantalla: document.documentElement.clientWidth,
  }));
  expect(ancho.contenido).toBeLessThanOrEqual(ancho.pantalla);
}

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (donde: Page | ReturnType<Page['locator']>, etiqueta: string) =>
  donde
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

/** La tarjeta "Cobro automático" de la ficha. */
const tarjetaCobro = (page: Page) =>
  page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Cobro automático', exact: true }),
  });

async function entrarAlGimnasio(page: Page): Promise<void> {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
}

/**
 * Registra un socio en el plan del gimnasio con el periodo ya pagado (vence en un mes). Con
 * `vencidoDesde`, además lo deja vencido desde esa fecha.
 */
async function crearSocio(page: Page, nombre: string, vencidoDesde?: FechaISO): Promise<Socio> {
  const apellido = `Auto${sufijo}`;
  const rut = rutUnico();
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rut);
  await page.getByLabel('Teléfono').fill('9 4321 8765');
  await page.getByLabel('Nombre', { exact: true }).fill(nombre);
  await page.getByLabel('Apellido').fill(apellido);
  await page.getByLabel('Plan').selectOption({ label: `${plan} · $25.000 · 1 mes` });
  await page.getByLabel('El socio paga ahora').uncheck();
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  const nombreCompleto = `${nombre} ${apellido}`;
  await expect(page.getByRole('heading', { name: nombreCompleto })).toBeVisible();

  if (vencidoDesde !== undefined) {
    await atrasarMembresia(rut, vencidoDesde);
    await page.reload();
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vencidoDesde));
  }
  const textoVencimiento = (await dato(page, 'Vencimiento').innerText()).trim();
  const [dia = '', mes = '', anio = ''] = textoVencimiento.split('-');
  return {
    nombre,
    nombreCompleto,
    rut,
    ficha: new URL(page.url()).pathname,
    enlace: await copiarEnlace(page),
    vencimiento: `${anio}-${mes}-${dia}` as FechaISO,
  };
}

/** El administrador copia el enlace de pago desde la ficha que tiene abierta. */
async function copiarEnlace(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copiar enlace de pago' }).click();
  await expect(page.getByText('Enlace copiado.')).toBeVisible();
  const enlace = await page.evaluate(() => navigator.clipboard.readText());
  expect(enlace).toMatch(new RegExp(`^${URL_PANEL}/pagar/[A-Za-z0-9_-]{22}$`));
  return enlace;
}

/**
 * El socio abre su enlace, elige "Pagar automático", escribe su correo, sale a Mercado Pago
 * (simulado), inscribe su tarjeta y vuelve. Devuelve la página en la que volvió.
 */
async function inscribirTarjeta(socio: Page, datos: Socio): Promise<void> {
  await socio.route('https://pago.simulado/**', (ruta) =>
    ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>Mercado Pago (simulado)</h1>',
    }),
  );
  await socio.goto(datos.enlace);
  await expect(socio.getByRole('heading', { name: gimnasio })).toBeVisible();
  await expect(socio.getByText(`Hola, ${datos.nombre}.`)).toBeVisible();
  await expect(
    socio.getByText(
      `Se cobrará $25.000 cada mes en tu tarjeta, a partir del ${formatearFecha(datos.vencimiento)} ` +
        '(tu próximo vencimiento), hasta que lo canceles.',
    ),
  ).toBeVisible();
  await sinDesborde(socio);
  await capturar(socio, 'pagar-automatico');

  await socio.getByLabel('Tu correo').fill(CORREO_SOCIO);
  await socio.getByRole('button', { name: 'Pagar automático cada periodo' }).click();
  await expect(socio.getByRole('heading', { name: 'Mercado Pago (simulado)' })).toBeVisible();
  const suscripcionId = new URL(socio.url()).pathname.split('/').pop();

  const respuesta = await socio.request.post(`${URL_API}/v1/pruebas/suscripciones/autorizar`, {
    data: { suscripcionId },
  });
  expect(respuesta.status()).toBe(200);
  const { urlVuelta } = (await respuesta.json()) as { urlVuelta: string };
  expect(urlVuelta).toBe(`${datos.enlace}/automatico`);
  await socio.goto(urlVuelta);
  await expect(socio.getByRole('heading', { name: 'Cobro automático activado' })).toBeVisible();
  await sinDesborde(socio);
}

test('el superadmin vende el plan y el administrador enciende el cobro automático', async ({
  browser,
  page,
}) => {
  sufijo = String(Date.now()).slice(-8);
  gimnasio = `Gimnasio Auto ${sufijo}`;
  correoAdmin = `admin.auto.${sufijo}@example.com`;
  plan = `Mensual ${sufijo}`;
  const planComercial = `Plan Pro Auto E2E ${sufijo}`;

  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(planComercial);
  await nuevoPlan.getByLabel('Precio mensual').fill('49990');
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').check();
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planComercial} se creó.`)).toBeVisible();
  // Todavía ningún plan real trae el cobro automático: se le suma solo a este plan de prueba.
  await incluirCobroAutomatico(planComercial);

  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correoAdmin);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const respaldo = page.getByRole('dialog', { name: 'Contraseña temporal' });
  const temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();

  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${planComercial} · $49.990 al mes` });
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();

  // El administrador entra, elige su contraseña y crea el plan de sus socios.
  const admin = await pestanaNueva(browser);
  await entrar(admin, correoAdmin, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();

  await irAlMenu(admin, 'Planes');
  await admin.getByRole('button', { name: 'Nuevo plan' }).click();
  const planDeSocios = admin.getByRole('dialog');
  await planDeSocios.getByLabel('Nombre').fill(plan);
  await planDeSocios.getByLabel('Precio').fill(String(PRECIO));
  await planDeSocios.getByRole('button', { name: 'Guardar' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: plan })).toBeVisible();

  // Conecta su cuenta (la página de autorización de Mercado Pago es de mentira) y enciende el cobro.
  await admin.route('https://pago.simulado/autorizar**', (ruta) => {
    const pedida = new URL(ruta.request().url());
    const vuelta = new URL(pedida.searchParams.get('redirect_uri') ?? '');
    vuelta.searchParams.set('code', 'codigo-simulado');
    vuelta.searchParams.set('state', pedida.searchParams.get('state') ?? '');
    return ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<a href="${vuelta.href.replaceAll('&', '&amp;')}">Autorizar a Corexa</a>`,
    });
  });
  await irAlMenu(admin, 'Configuración');
  await admin.getByRole('button', { name: 'Conectar con Mercado Pago' }).click();
  await admin.getByRole('link', { name: 'Autorizar a Corexa' }).click();
  await expect(admin.getByText('Conectamos tu cuenta de Mercado Pago.')).toBeVisible();

  // El interruptor del cobro automático solo aparece con el cobro en línea encendido.
  const automatico = admin.getByRole('switch', { name: /Cobro automático/ });
  await expect(automatico).toHaveCount(0);
  await admin.getByRole('switch', { name: /Cobro en línea/ }).click();
  await expect(admin.getByText('El cobro en línea quedó encendido.')).toBeVisible();
  await expect(automatico).toBeVisible();
  await expect(automatico).not.toBeChecked();
  await capturar(admin, 'configuracion-automatico-apagado');

  await automatico.click();
  await expect(admin.getByText('El cobro automático quedó encendido.')).toBeVisible();
  await expect(automatico).toBeChecked();
  await sinDesborde(admin);
  await capturar(admin, 'configuracion-automatico-encendido');

  // Apagarlo cancela el de todos los socios: pide confirmar y lo dice. Aquí se arrepiente.
  await automatico.click();
  const apagar = admin.getByRole('dialog', { name: '¿Apagar el cobro automático?' });
  await expect(
    apagar.getByText(/Se cancelará el cobro automático de todos tus socios/),
  ).toBeVisible();
  await apagar.getByRole('button', { name: 'Volver' }).click();
  await expect(automatico).toBeChecked();
  await admin.context().close();
});

test('el socio inscribe su tarjeta desde su enlace y la ficha muestra el cobro automático activo', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const berta = await crearSocio(page, 'Berta');
  const sesion = await pestanaNueva(browser);
  // El socio mira su enlace desde un celular angosto.
  await sesion.setViewportSize({ width: 360, height: 800 });
  await inscribirTarjeta(sesion, berta);
  await capturar(sesion, 'resultado-activado');

  // Al volver a abrir su enlace ve cuándo es el próximo cargo y puede cancelar.
  await sesion.goto(berta.enlace);
  await expect(
    sesion.getByText(
      `Cobro automático activo: próximo cargo $25.000 el ${formatearFecha(berta.vencimiento)}`,
    ),
  ).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Cancelar cobro automático' })).toBeVisible();
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-activo');
  await sesion.context().close();

  // La ficha lo muestra: estado, monto y próximo cargo.
  await page.goto(berta.ficha);
  const tarjeta = tarjetaCobro(page);
  await expect(tarjeta.getByText('Activo', { exact: true })).toBeVisible();
  await expect(dato(tarjeta, 'Monto')).toHaveText('$25.000 cada mes');
  await expect(dato(tarjeta, 'Próximo cargo')).toHaveText(formatearFecha(berta.vencimiento));
  await capturar(page, 'ficha-cobro-automatico');

  // Sin desborde a 360 px (con el tamaño de pantalla que tenga cada proyecto, después se restaura).
  const tamano = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(tarjeta.getByText('Activo', { exact: true })).toBeVisible();
  await sinDesborde(page);
  if (tamano !== null) await page.setViewportSize(tamano);

  // Socios ofrece el filtro "Con cobro automático" y lo aplica.
  await irAlMenu(page, 'Socios');
  const filtro = page.getByLabel('Cobro automático');
  await expect(filtro).toBeVisible();
  await filtro.selectOption('si');
  await expect(page.getByRole('link', { name: berta.nombreCompleto })).toBeVisible();
  await expect(page.getByText(/^1 socio con cobro automático$/)).toBeVisible();

  // Registrar un pago a mano avisa que el próximo cargo igual se hará.
  await page.goto(berta.ficha);
  const { cobro, enVentana } = await abrirCobro(page);
  await expect(cobro.getByText(TEXTO_AVISO_MANO)).toBeVisible();
  await capturar(page, 'ficha-aviso-pago-a-mano');
  if (enVentana) await cobro.getByRole('button', { name: 'Cancelar' }).click();
});

test('el administrador cancela desde la ficha y la página del socio ya no lo muestra activo', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  await irAlMenu(page, 'Socios');
  await page.getByLabel('Cobro automático').selectOption('si');
  await page.getByRole('link', { name: `Berta Auto${sufijo}` }).click();
  await expect(page.getByRole('heading', { name: `Berta Auto${sufijo}` })).toBeVisible();

  const tarjeta = tarjetaCobro(page);
  await tarjeta.getByRole('button', { name: 'Cancelar cobro automático' }).click();
  const confirmar = page.getByRole('dialog', { name: '¿Cancelar el cobro automático?' });
  await expect(confirmar.getByText(/Dejará de cobrarse en la tarjeta de Berta/)).toBeVisible();
  await confirmar.getByRole('button', { name: 'Sí, cancelar cobro automático' }).click();
  await expect(page.getByText('Cobro automático cancelado.')).toBeVisible();
  await expect(tarjeta.getByText('Cancelado', { exact: true })).toBeVisible();
  await expect(tarjeta.getByRole('button', { name: 'Cancelar cobro automático' })).toHaveCount(0);

  // El socio ya no lo ve activo: puede volver a inscribirse.
  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  const url = await copiarEnlace(page);
  await sesion.goto(url);
  await expect(sesion.getByText(/Cobro automático activo/)).toHaveCount(0);
  await expect(sesion.getByRole('button', { name: 'Pagar automático cada periodo' })).toBeVisible();
  await sinDesborde(sesion);
  await sesion.context().close();

  // Ya sin cobros activos, el filtro de Socios deja de ofrecerse.
  await irAlMenu(page, 'Socios');
  await expect(page.getByLabel('Cobro automático')).toHaveCount(0);
});

test('con el cobro activo y el socio vencido ve también "Pagar", y el entrenador no puede cancelar', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const dora = await crearSocio(page, 'Dora');
  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  await inscribirTarjeta(sesion, dora);

  // Se le pasó el vencimiento (por ejemplo, falló un cargo): sigue activo, pero puede ponerse al día.
  await atrasarMembresia(dora.rut, sumarDias(hoyEnChile(), -5));
  await sesion.goto(dora.enlace);
  await expect(sesion.getByText(/^Cobro automático activo: próximo cargo/)).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Pagar con Mercado Pago' })).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Pagar automático cada periodo' })).toHaveCount(
    0,
  );
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-activo-vencido');
  await sesion.context().close();

  // El entrenador ve la tarjeta, pero no el botón (y la API tampoco lo deja: ver los tests de la API).
  const entrenador = await entrenadorConSesion(page, browser);
  await entrenador.goto(dora.ficha);
  const tarjeta = tarjetaCobro(entrenador);
  await expect(tarjeta.getByText('Activo', { exact: true })).toBeVisible();
  await expect(dato(tarjeta, 'Monto')).toHaveText('$25.000 cada mes');
  await expect(tarjeta.getByRole('button', { name: 'Cancelar cobro automático' })).toHaveCount(0);
  await entrenador.context().close();

  // El administrador sí lo ve.
  await page.goto(dora.ficha);
  await expect(
    tarjetaCobro(page).getByRole('button', { name: 'Cancelar cobro automático' }),
  ).toBeVisible();
});

test('quien debe más de un periodo solo ve "Pagar" y se le pide ponerse al día', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const carlos = await crearSocio(page, 'Carlos', sumarDias(hoyEnChile(), -45));

  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  await sesion.goto(carlos.enlace);
  await expect(sesion.getByText('Debes 2 meses')).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Pagar con Mercado Pago' })).toBeVisible();
  await expect(sesion.getByText('Ponte al día para activar el cobro automático.')).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Pagar automático cada periodo' })).toHaveCount(
    0,
  );
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-ponte-al-dia');
  await sesion.context().close();
});
