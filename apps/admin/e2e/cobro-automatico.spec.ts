import {
  diaDe,
  formatearFecha,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
} from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { codigoDeAviso, fijarCobroEnLinea, quitarCobroAutomatico } from './ajustar-suscripcion';
import { atrasarMembresia } from './atrasar-membresia';
import { abrirCobro, entrar, irAlMenu, rutUnico, telefonoUnico } from './datos';
import { entrenadorConSesion } from './entrenador';

/**
 * Cobro automático de punta a punta con el proveedor simulado (`PAGOS_MODO=fake`): el administrador
 * lo enciende, el socio inscribe su tarjeta desde su enlace (la página de Mercado Pago es de
 * mentira y "el socio autorizó" se da por la ruta que solo existe en las pruebas), la ficha lo
 * muestra y se cancela. Usa un plan comercial y un gimnasio propios en cada ejecución.
 *
 * Un cargo de Mercado Pago también se simula (ruta de pruebas) y se avisa como lo haría Mercado
 * Pago: Corexa lo vuelve a consultar y mueve el vencimiento un periodo, una sola vez.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';
/** La lista de planes comerciales de una base de tests usada muchas veces tarda en mostrarse. */
const LENTO = 60_000;
const esperarLento = expect.configure({ timeout: LENTO });
const PRECIO = 25_000;
const CORREO_SOCIO = 'socio.prueba@example.com';
const TEXTO_AVISO_MANO =
  'Este socio tiene cobro automático; si pagas aquí, el próximo cargo igual se hará.';

let sufijo = '';
let gimnasio = '';
let correoAdmin = '';
let plan = '';
let planComercial = '';
let planBasico = '';
/** Dora y su suscripción en Mercado Pago (simulado): la usan la prueba del socio vencido y la del cargo. */
let dora: Socio;
let suscripcionDeDora = '';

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

/**
 * El botón "Editar" del plan comercial de la prueba. Se busca por el texto de su fila: la lista de
 * planes de una base de tests usada muchas veces es larga, y buscar por rol en toda ella es lento.
 */
const editarPlan = (page: Page) =>
  page
    .locator('li')
    .filter({ hasText: planComercial })
    .getByRole('button', { name: /^Editar/ });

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
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill(nombre);
  await page.getByLabel('Apellido').fill(apellido);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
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
 * (simulado), inscribe su tarjeta y vuelve. Devuelve el número de su suscripción en Mercado Pago
 * (simulado), con el que la prueba hace "cobrar" a Mercado Pago.
 */
async function inscribirTarjeta(socio: Page, datos: Socio): Promise<string> {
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
  // Mercado Pago titula su pantalla final "Tu prueba gratis comenzó": se avisa antes de ir.
  await expect(
    socio.getByText('Mercado Pago lo mostrará como “prueba gratis” hasta tu primer cobro.'),
  ).toBeVisible();
  await sinDesborde(socio);
  await capturar(socio, 'pagar-automatico');

  await socio.getByLabel('Tu correo').fill(CORREO_SOCIO);
  await socio.getByRole('button', { name: 'Pagar automático cada periodo' }).click();
  await expect(socio.getByRole('heading', { name: 'Mercado Pago (simulado)' })).toBeVisible();
  const suscripcionId = new URL(socio.url()).pathname.split('/').pop() ?? '';

  const respuesta = await socio.request.post(`${URL_API}/v1/pruebas/suscripciones/autorizar`, {
    data: { suscripcionId },
  });
  expect(respuesta.status()).toBe(200);
  const { urlVuelta } = (await respuesta.json()) as { urlVuelta: string };
  expect(urlVuelta).toBe(`${datos.enlace}/automatico`);
  await socio.goto(urlVuelta);
  await expect(socio.getByRole('heading', { name: 'Cobro automático activado' })).toBeVisible();
  await sinDesborde(socio);
  return suscripcionId;
}

test('el superadmin vende el plan y el administrador enciende el cobro automático', async ({
  browser,
  page,
}) => {
  test.slow();
  sufijo = String(Date.now()).slice(-8);
  gimnasio = `Gimnasio Auto ${sufijo}`;
  correoAdmin = `admin.auto.${sufijo}@example.com`;
  plan = `Mensual ${sufijo}`;
  planComercial = `Plan Pro Auto E2E ${sufijo}`;
  planBasico = `Plan Basico Auto E2E ${sufijo}`;

  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(planComercial);
  await nuevoPlan.getByLabel('Precio mensual').fill('49990');
  // El cobro automático necesita el cobro en línea: sin él la casilla está deshabilitada.
  const casillaAutomatico = nuevoPlan.getByLabel('Cobro automático (plan Pro)');
  await expect(casillaAutomatico).toBeDisabled();
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').check();
  await expect(casillaAutomatico).toBeEnabled();
  await casillaAutomatico.check();
  // Desmarcar el cobro en línea desmarca también el automático.
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').uncheck();
  await expect(casillaAutomatico).not.toBeChecked();
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').check();
  await casillaAutomatico.check();
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planComercial} se creó.`)).toBeVisible({ timeout: LENTO });

  // Un plan Básico, sin funciones, para probar el aviso al cambiar de plan.
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const basico = page.getByRole('dialog');
  await basico.getByLabel('Nombre del plan').fill(planBasico);
  await basico.getByLabel('Precio mensual').fill('9990');
  await basico.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planBasico} se creó.`)).toBeVisible({ timeout: LENTO });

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

/** Los datos de un socio con correo, para probar la invitación (nunca marca "paga ahora" por su cuenta). */
async function abrirAltaConCorreo(page: Page, nombre: string, correo: string): Promise<string> {
  const apellido = `Invita${sufijo}`;
  await page.goto('/socios/nuevo');
  await page.getByRole('textbox', { name: 'RUT' }).fill(rutUnico());
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill(nombre);
  await page.getByLabel('Apellido').fill(apellido);
  await page.getByLabel('Correo (opcional)').fill(correo);
  await page.getByLabel('Acepta avisos por correo').check();
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
  return `${nombre} ${apellido}`;
}

test('recepción invita al cobro automático desde "Nuevo socio" y desde la ficha', async ({
  page,
}) => {
  test.slow();
  await entrarAlGimnasio(page);
  const invitar = page.getByLabel('Enviar invitación al cobro automático');
  const botonInvitar = page.getByRole('button', { name: 'Enviar invitación al cobro automático' });
  const diario = `Diario ${sufijo}`;

  // Un plan por días: no tiene "periodo" que cobrar, así que no se ofrece invitar.
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogoPlan = page.getByRole('dialog');
  await dialogoPlan.getByLabel('Nombre').fill(diario);
  await dialogoPlan.getByLabel('Precio').fill('10000');
  await dialogoPlan.getByLabel('Se mide en').selectOption('dias');
  await dialogoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: diario })).toBeVisible();

  // Sin correo la casilla se ve, deshabilitada y con el motivo.
  await page.goto('/socios/nuevo');
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
  await expect(invitar).toBeDisabled();
  await expect(
    page.getByText('Para enviarla, el socio necesita un correo y aceptar avisos por correo.'),
  ).toBeVisible();
  const valorDiario = await page
    .getByLabel('Plan', { exact: true })
    .locator('option')
    .filter({ hasText: diario })
    .getAttribute('value');
  await page.getByLabel('Plan', { exact: true }).selectOption(valorDiario ?? '');
  await expect(invitar).toHaveCount(0);

  // Un plan por meses con correo y consentimiento: la casilla se marca y el alta manda la invitación.
  const nombreUno = await abrirAltaConCorreo(page, 'Irene', 'irene.invitada@example.com');
  await expect(invitar).toBeEnabled();
  await expect(invitar).not.toBeChecked();
  await sinDesborde(page);
  await capturar(page, 'nuevo-socio-invitar');
  await invitar.check();
  // Sin "paga ahora" y con el periodo pagado desde hoy, el vencimiento también queda a futuro.
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: nombreUno })).toBeVisible();
  await expect(
    page.getByText('Le enviamos la invitación al cobro automático por correo.'),
  ).toBeVisible();

  // En su ficha el botón sigue disponible, pero el día ya se usó: lo dice con claridad.
  await expect(page.getByRole('heading', { name: 'Invitación al cobro automático' })).toBeVisible();
  await botonInvitar.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Ya le enviaste la invitación hoy.' }),
  ).toBeVisible();

  // Otro socio, dado de alta sin la casilla: la invita desde la ficha.
  const nombreDos = await abrirAltaConCorreo(page, 'Julia', 'julia.invitada@example.com');
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: nombreDos })).toBeVisible();
  await expect(page.getByText('Le enviamos la invitación')).toHaveCount(0);
  await sinDesborde(page);
  await capturar(page, 'ficha-invitar');
  await botonInvitar.click();
  await expect(page.getByText('Invitación enviada hoy a Julia.')).toBeVisible();
  await expect(botonInvitar).toHaveCount(0);
  // Al volver a abrir la ficha, mandarla de nuevo el mismo día no se deja.
  await page.reload();
  await botonInvitar.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Ya le enviaste la invitación hoy.' }),
  ).toBeVisible();

  // En un celular angosto nada se sale de la pantalla.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(botonInvitar).toBeVisible();
  await sinDesborde(page);
  await page.goto('/socios/nuevo');
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
  await page.getByLabel('Correo (opcional)').fill('angosto@example.com');
  await page.getByLabel('Acepta avisos por correo').check();
  await expect(invitar).toBeEnabled();
  await sinDesborde(page);

  // Con el interruptor apagado la casilla desaparece; al encenderlo vuelve.
  await irAlMenu(page, 'Configuración');
  const automatico = page.getByRole('switch', { name: /Cobro automático/ });
  await automatico.click();
  await page
    .getByRole('dialog', { name: '¿Apagar el cobro automático?' })
    .getByRole('button', { name: 'Sí, apagar y cancelar' })
    .click();
  await expect(page.getByText(/El cobro automático quedó apagado/)).toBeVisible();
  await page.goto('/socios/nuevo');
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 · 1 mes` });
  await expect(page.getByLabel('Acepta avisos por correo')).toBeVisible();
  await expect(invitar).toHaveCount(0);
  await irAlMenu(page, 'Configuración');
  await page.getByRole('switch', { name: /Cobro automático/ }).click();
  await expect(page.getByText('El cobro automático quedó encendido.')).toBeVisible();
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
  dora = await crearSocio(page, 'Dora');
  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  suscripcionDeDora = await inscribirTarjeta(sesion, dora);

  // Se le pasó el vencimiento (por ejemplo, falló un cargo): sigue activo, pero puede ponerse al día.
  await atrasarMembresia(dora.rut, sumarDias(hoyEnChile(), -5));
  await sesion.goto(dora.enlace);
  await expect(sesion.getByText(/^Cobro automático activo: próximo cargo/)).toBeVisible();
  // El botón sigue (puede ponerse al día), pero la página le dice que no lo necesita para el cargo.
  await expect(sesion.getByText('Tienes cobro automático: no necesitas pagar aquí.')).toBeVisible();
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

test('un cargo simulado de Mercado Pago mueve el vencimiento, una sola vez, y el socio ve su próximo cargo', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  // Dora venció hace 5 días: es el reintento de Mercado Pago el que le cobra su periodo.
  const vencia = sumarDias(hoyEnChile(), -5);
  const nuevo = sumarMesesConDia(vencia, 1, diaDe(vencia));
  await page.goto(dora.ficha);
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vencia));

  // La ruta de pruebas hace de "Mercado Pago cobró"; después Mercado Pago avisa, y avisa dos veces.
  const cobro = await page.request.post(`${URL_API}/v1/pruebas/suscripciones/cobrar`, {
    data: { suscripcionId: suscripcionDeDora },
  });
  expect(cobro.status()).toBe(200);
  const { cargoId } = (await cobro.json()) as { cargoId: string };
  const aviso = `${URL_API}/v1/cobro-en-linea/avisos/${await codigoDeAviso(gimnasio)}?type=subscription_authorized_payment&data.id=${cargoId}`;
  for (let vez = 0; vez < 2; vez += 1) {
    const respuesta = await page.request.post(aviso, { data: { data: { id: cargoId } } });
    expect(respuesta.status()).toBe(200);
  }

  // El vencimiento avanzó un periodo (no dos) y la ficha ve el nuevo próximo cargo.
  await page.reload();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(nuevo));
  const tarjeta = tarjetaCobro(page);
  await expect(tarjeta.getByText('Activo', { exact: true })).toBeVisible();
  await expect(dato(tarjeta, 'Próximo cargo')).toHaveText(formatearFecha(nuevo));
  await capturar(page, 'ficha-cargo-aplicado');

  // El socio ve su próximo cargo y ya no está atrasado.
  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  await sesion.goto(dora.enlace);
  await expect(
    sesion.getByText(`Cobro automático activo: próximo cargo $25.000 el ${formatearFecha(nuevo)}`),
  ).toBeVisible();
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-cargo-aplicado');
  await sesion.context().close();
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

/**
 * Responde la lectura de la página con un cambio: sirve para ver los textos del estado en que
 * Corexa no puede avisarle a Mercado Pago (cuenta desconectada o renovación rechazada), que con el
 * proveedor simulado no se puede provocar de verdad. El estado real lo cubren los tests de la API.
 */
async function conLecturaCambiada(
  donde: Page,
  patron: string,
  cambiar: (cuerpo: Record<string, unknown>) => void,
): Promise<void> {
  await donde.route(patron, async (ruta) => {
    if (ruta.request().method() !== 'GET') {
      await ruta.continue();
      return;
    }
    const respuesta = await ruta.fetch();
    const cuerpo = (await respuesta.json()) as Record<string, unknown>;
    cambiar(cuerpo);
    await ruta.fulfill({ response: respuesta, json: cuerpo });
  });
}

test('con el cobro en línea apagado el socio igual ve su cobro automático y puede cancelarlo', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const elisa = await crearSocio(page, 'Elisa');
  const sesion = await pestanaNueva(browser);
  await sesion.setViewportSize({ width: 360, height: 800 });
  await inscribirTarjeta(sesion, elisa);

  // Si Corexa no puede avisarle a Mercado Pago, la ficha no promete que dejarán de cobrar.
  await conLecturaCambiada(page, '**/v1/socios/*', (cuerpo) => {
    const socio = cuerpo.socio as { cobroAutomatico: { llegaAMercadoPago: boolean } | null };
    if (socio.cobroAutomatico !== null) socio.cobroAutomatico.llegaAMercadoPago = false;
  });
  await page.goto(elisa.ficha);
  await tarjetaCobro(page).getByRole('button', { name: 'Cancelar cobro automático' }).click();
  const dialogoFicha = page.getByRole('dialog', { name: '¿Cancelar el cobro automático?' });
  await expect(
    dialogoFicha.getByText(/hoy no llega a Mercado Pago.*puede seguir cobrándole a Elisa/),
  ).toBeVisible();
  await expect(dialogoFicha.getByText(/Dejará de cobrarse/)).toHaveCount(0);
  await capturar(page, 'ficha-cancelar-sin-mercado-pago');
  await dialogoFicha.getByRole('button', { name: 'Volver' }).click();
  await page.unroute('**/v1/socios/*');

  // Mercado Pago rechazó la renovación del token: el cobro quedó apagado con el cobro de Elisa en curso.
  await fijarCobroEnLinea(gimnasio, { encendido: false, automaticoEncendido: false });
  await sesion.goto(elisa.enlace);
  await expect(sesion.getByText('Hola, Elisa.')).toBeVisible();
  await expect(
    sesion.getByText('Por ahora no puedes pagar desde este enlace. Acércate a recepción.'),
  ).toBeVisible();
  await expect(
    sesion.getByText(
      `Cobro automático activo: próximo cargo $25.000 el ${formatearFecha(elisa.vencimiento)}`,
    ),
  ).toBeVisible();
  // Ni pagar ni inscribirse: solo cancelar.
  await expect(sesion.getByRole('button', { name: 'Pagar con Mercado Pago' })).toHaveCount(0);
  await expect(sesion.getByRole('button', { name: 'Pagar automático cada periodo' })).toHaveCount(
    0,
  );
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-solo-cancelar');

  // Si Mercado Pago no recibe la cancelación, se le dice al socio que también cancele allá.
  await conLecturaCambiada(sesion, '**/v1/pagar/*', (cuerpo) => {
    const automatico = cuerpo.automatico as { llegaAMercadoPago: boolean };
    automatico.llegaAMercadoPago = false;
  });
  await sesion.reload();
  await sesion.getByRole('button', { name: 'Cancelar cobro automático' }).click();
  const dialogoSocio = sesion.getByRole('dialog', { name: '¿Cancelar el cobro automático?' });
  await expect(
    dialogoSocio.getByText(
      /Mercado Pago puede seguir cobrándote.*dentro de tu cuenta de Mercado Pago/,
    ),
  ).toBeVisible();
  await sinDesborde(sesion);
  await capturar(sesion, 'pagar-cancelar-sin-mercado-pago');
  await dialogoSocio.getByRole('button', { name: 'Volver' }).click();
  await sesion.unroute('**/v1/pagar/*');

  // Con el estado real (la cuenta sirve) cancela sin pedir permiso a nadie.
  await sesion.reload();
  await sesion.getByRole('button', { name: 'Cancelar cobro automático' }).click();
  await sesion
    .getByRole('dialog', { name: '¿Cancelar el cobro automático?' })
    .getByRole('button', { name: 'Sí, cancelar' })
    .click();
  await expect(
    sesion.getByText('Cancelamos tu cobro automático. Ya no se te cobrará solo.'),
  ).toBeVisible();
  await expect(sesion.getByText('El pago en línea no está disponible.')).toBeVisible();
  await expect(sesion.getByRole('button', { name: 'Cancelar cobro automático' })).toHaveCount(0);
  await sesion.context().close();

  // La ficha del administrador lo ve cancelado.
  await page.goto(elisa.ficha);
  await expect(tarjetaCobro(page).getByText('Cancelado', { exact: true })).toBeVisible();

  // Lo deja como estaba para la prueba siguiente.
  await fijarCobroEnLinea(gimnasio, { encendido: true, automaticoEncendido: true });
});

test('quitar la función o cambiar de plan avisa de los cobros vivos, y el administrador puede cancelarlos todos', async ({
  browser,
  page,
}) => {
  test.slow();
  // Dora sigue con su cobro activo de la prueba anterior: hay 1 cobro vivo.
  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await page.getByRole('button', { name: 'Editar suscripción' }).click();
  const suscripcion = page.getByRole('dialog', { name: 'Editar suscripción' });
  const selector = suscripcion.getByLabel('Plan', { exact: true });

  // Un plan sin la función cancela los cobros al guardarse: se dice cuántos.
  await selector.selectOption({ label: `${planBasico} · $9.990 al mes` });
  await expect(suscripcion.getByRole('status')).toContainText(
    'Se cancelará 1 cobro automático: este plan no incluye el cobro automático',
  );
  await capturar(page, 'suscripcion-aviso-cancelacion');
  // El plan con la función no avisa nada.
  await selector.selectOption({ label: `${planComercial} · $49.990 al mes` });
  await expect(suscripcion.getByRole('status')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Quitarle la función al plan con cobros vivos no se deja: dice cuántos y en cuántos gimnasios.
  await irAlMenu(page, 'Planes comerciales');
  await editarPlan(page).click();
  const edicion = page.getByRole('dialog', { name: 'Editar plan' });
  const casilla = edicion.getByLabel('Cobro automático (plan Pro)');
  await esperarLento(casilla).toBeChecked();
  await casilla.uncheck();
  await edicion.getByRole('button', { name: 'Guardar' }).click();
  await esperarLento(
    edicion.getByText(
      'Hay 1 cobro automático activo en 1 gimnasio con este plan. Cambia de plan a ese gimnasio antes de quitarle la función.',
    ),
  ).toBeVisible();
  await edicion.getByRole('button', { name: 'Cancelar' }).click();

  // Cambiar solo el precio no le quita la función al plan.
  await editarPlan(page).click();
  await edicion.getByLabel('Precio mensual').fill('52990');
  await edicion.getByRole('button', { name: 'Guardar' }).click();
  await esperarLento(page.getByText(`${planComercial} se actualizó.`)).toBeVisible({
    timeout: LENTO,
  });
  await editarPlan(page).click();
  await esperarLento(edicion.getByLabel('Cobro automático (plan Pro)')).toBeChecked();
  await edicion.getByRole('button', { name: 'Cancelar' }).click();

  // Si el plan igual pierde la función (aquí, a mano en la base), el interruptor desaparece pero
  // el administrador ve que hay cobros vivos y puede cancelarlos todos.
  await quitarCobroAutomatico(planComercial);
  const admin = await pestanaNueva(browser);
  await admin.setViewportSize({ width: 360, height: 800 });
  await entrar(admin, correoAdmin, CLAVE_ADMIN);
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  // Si Corexa no puede avisarle a Mercado Pago, el diálogo no promete que dejarán de cobrar.
  await conLecturaCambiada(admin, '**/v1/cobro-en-linea/estado', (cuerpo) => {
    (cuerpo.automatico as { llegaAMercadoPago: boolean }).llegaAMercadoPago = false;
  });
  await admin.goto('/configuracion');
  await admin.getByRole('button', { name: 'Cancelar todos los cobros automáticos' }).click();
  const sinMercadoPago = admin.getByRole('dialog', { name: '¿Apagar el cobro automático?' });
  await expect(
    sinMercadoPago.getByText(
      /hoy Corexa no puede avisarle a Mercado Pago.*puede seguir cobrándoles/,
    ),
  ).toBeVisible();
  await sinDesborde(admin);
  await capturar(admin, 'configuracion-apagar-sin-mercado-pago');
  await sinMercadoPago.getByRole('button', { name: 'Volver' }).click();
  await admin.unroute('**/v1/cobro-en-linea/estado');
  await admin.goto('/configuracion');
  await expect(admin.getByRole('switch', { name: /Cobro en línea/ })).toBeVisible();
  await expect(admin.getByRole('switch', { name: /Cobro automático/ })).toHaveCount(0);
  await expect(
    admin.getByText(
      /Hay 1 socio con cobro automático activo, y el interruptor ya no está disponible/,
    ),
  ).toBeVisible();
  await sinDesborde(admin);
  await capturar(admin, 'configuracion-cancelar-todos');
  await admin.getByRole('button', { name: 'Cancelar todos los cobros automáticos' }).click();
  const confirmar = admin.getByRole('dialog', { name: '¿Apagar el cobro automático?' });
  await expect(
    confirmar.getByText(/Se cancelará el cobro automático de todos tus socios/),
  ).toBeVisible();
  await confirmar.getByRole('button', { name: 'Sí, apagar y cancelar' }).click();
  await expect(
    admin.getByText('El cobro automático quedó apagado y cancelamos el de tus socios.'),
  ).toBeVisible();
  await expect(
    admin.getByRole('button', { name: 'Cancelar todos los cobros automáticos' }),
  ).toHaveCount(0);
  await admin.context().close();
});
