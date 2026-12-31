import { diaDe, formatearFecha, hoyEnChile, sumarDias, sumarMesesConDia } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { atrasarMembresia } from './atrasar-membresia';
import { abrirCobro, entrar, irAlMenu, rutUnico, telefonoUnico } from './datos';

/**
 * Pago en línea de punta a punta con el proveedor simulado (`PAGOS_MODO=fake`). Usa un plan
 * comercial y un gimnasio propios en cada ejecución: así no cambia lo que ven las demás pruebas
 * y se puede repetir contra la misma base. Mercado Pago se reemplaza en el navegador por dos
 * páginas de mentira (`pago.simulado`) y el "socio pagó" se da por la ruta que solo existe en
 * las pruebas.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';
const PRECIO = 25_000;

let sufijo = '';
let gimnasio = '';
let correoAdmin = '';
let plan = '';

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

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

async function entrarAlGimnasio(page: Page): Promise<void> {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
}

/** Registra un socio en el plan del gimnasio y lo deja con dos meses atrasados. */
async function crearMoroso(page: Page, nombre: string) {
  const apellido = `Pago${sufijo}`;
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
  await expect(page.getByRole('heading', { name: `${nombre} ${apellido}` })).toBeVisible();

  // Venció hace 45 días: debe el mes que empezó ahí y el que le sigue.
  const vencimiento = sumarDias(hoyEnChile(), -45);
  await atrasarMembresia(rut, vencimiento);
  await page.reload();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vencimiento));
  return { nombreCompleto: `${nombre} ${apellido}`, vencimiento };
}

/** El administrador copia el enlace desde la ficha que tiene abierta. */
async function copiarEnlace(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copiar enlace de pago' }).click();
  await expect(page.getByText('Enlace copiado.')).toBeVisible();
  const enlace = await page.evaluate(() => navigator.clipboard.readText());
  expect(enlace).toMatch(new RegExp(`^${URL_PANEL}/pagar/[A-Za-z0-9_-]{22}$`));
  return enlace;
}

/** El socio abre su enlace, paga 2 meses y sale a Mercado Pago. Devuelve la preferencia. */
async function pagarDosMeses(socio: Page, enlace: string, nombre: string): Promise<string> {
  await socio.route('https://pago.simulado/**', (ruta) =>
    ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>Mercado Pago (simulado)</h1>',
    }),
  );
  await socio.goto(enlace);
  await expect(socio.getByRole('heading', { name: gimnasio })).toBeVisible();
  await expect(socio.getByText(`Hola, ${nombre}.`)).toBeVisible();
  await expect(socio.getByText('Debes 2 meses')).toBeVisible();

  const meses = socio.getByLabel('¿Cuántos meses quieres pagar?');
  await meses.selectOption('1');
  await expect(socio.getByText('$25.000', { exact: true })).toBeVisible();
  await meses.selectOption('2');
  await expect(socio.getByText('$50.000', { exact: true })).toBeVisible();
  await capturar(socio, 'pagar');

  await socio.getByRole('button', { name: 'Pagar con Mercado Pago' }).click();
  await expect(socio.getByRole('heading', { name: 'Mercado Pago (simulado)' })).toBeVisible();
  return new URL(socio.url()).pathname.slice(1);
}

/** El socio paga en el proveedor simulado y vuelve, como lo haría desde Mercado Pago. */
async function aprobarYVolver(socio: Page, preferenciaId: string, enlace: string): Promise<void> {
  const respuesta = await socio.request.post(`${URL_API}/v1/pruebas/pagos/aprobar`, {
    data: { preferenciaId },
  });
  expect(respuesta.status()).toBe(200);
  const { referencia, urlVuelta } = (await respuesta.json()) as {
    referencia: string;
    urlVuelta: string;
  };
  expect(urlVuelta).toBe(`${enlace}/resultado`);
  await socio.goto(`${urlVuelta}?external_reference=${referencia}`);
}

test('el superadmin vende el cobro en línea y el administrador lo conecta y enciende', async ({
  browser,
  page,
}) => {
  sufijo = String(Date.now()).slice(-8);
  gimnasio = `Gimnasio Pago ${sufijo}`;
  correoAdmin = `admin.pago.${sufijo}@example.com`;
  plan = `Mensual ${sufijo}`;
  const planComercial = `Plan Pro E2E ${sufijo}`;

  // El superadmin marca "Cobro en línea" en un plan y se lo da a un gimnasio nuevo.
  await entrar(page, 'superadmin@example.com');
  // En celular el menú se abre con "Más": hay que esperar a que el panel esté dibujado.
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(planComercial);
  await nuevoPlan.getByLabel('Precio mensual').fill('49990');
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').check();
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planComercial} se creó.`)).toBeVisible();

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

  // Conecta su cuenta: la página de autorización de Mercado Pago es de mentira.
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
  const conectar = admin.getByRole('button', { name: 'Conectar con Mercado Pago' });
  await expect(conectar).toBeVisible();
  await capturar(admin, 'configuracion-sin-conectar');
  await conectar.click();
  await admin.getByRole('link', { name: 'Autorizar a Corexa' }).click();
  await expect(admin.getByText('Conectamos tu cuenta de Mercado Pago.')).toBeVisible();

  const interruptor = admin.getByRole('switch', { name: /Cobro en línea/ });
  await expect(interruptor).not.toBeChecked();
  await interruptor.click();
  await expect(admin.getByText('El cobro en línea quedó encendido.')).toBeVisible();
  await expect(interruptor).toBeChecked();
  await capturar(admin, 'configuracion-encendido');
  await admin.context().close();
});

test('el socio paga 2 meses desde su enlace y el vencimiento se mueve solo', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const { nombreCompleto, vencimiento } = await crearMoroso(page, 'Berta');
  const enlace = await copiarEnlace(page);
  await capturar(page, 'ficha-enlace');

  const socio = await pestanaNueva(browser);
  const preferenciaId = await pagarDosMeses(socio, enlace, 'Berta');
  await aprobarYVolver(socio, preferenciaId, enlace);
  await expect(socio.getByRole('heading', { name: 'Pago recibido' })).toBeVisible();
  await capturar(socio, 'resultado-recibido');

  const nuevo = sumarMesesConDia(vencimiento, 2, diaDe(vencimiento));
  await page.reload();
  await expect(page.getByRole('heading', { name: nombreCompleto })).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(nuevo));
  await expect(page.getByText('Pago en línea · Mercado Pago')).toBeVisible();
  await expect(page.getByText(/Link de pago · MP \d+/)).toBeVisible();
  await capturar(page, 'ficha-pagado');

  // Al volver a abrir su enlace ya no puede pagar de nuevo.
  await socio.goto(enlace);
  await expect(socio.getByText(`Estás al día hasta el ${formatearFecha(nuevo)}.`)).toBeVisible();
  await expect(socio.getByRole('button', { name: 'Pagar con Mercado Pago' })).toHaveCount(0);
  await capturar(socio, 'pagar-al-dia');
  await socio.context().close();
});

test('si pagó en recepción entre medio, el cobro en línea queda por revisar', async ({
  browser,
  page,
}) => {
  await entrarAlGimnasio(page);
  const { nombreCompleto, vencimiento } = await crearMoroso(page, 'Carlos');
  const enlace = await copiarEnlace(page);

  // El socio deja abierto Mercado Pago...
  const socio = await pestanaNueva(browser);
  const preferenciaId = await pagarDosMeses(socio, enlace, 'Carlos');

  // ...y mientras tanto paga en recepción.
  const pagado = sumarMesesConDia(vencimiento, 2, diaDe(vencimiento));
  const { cobro } = await abrirCobro(page);
  await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
  await expect(page.getByText(/^Pago registrado\./)).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(pagado));

  await aprobarYVolver(socio, preferenciaId, enlace);
  // La plata salió: al socio no se le dice que falló ni se le invita a pagar de nuevo.
  await expect(socio.getByRole('heading', { name: 'Estamos confirmando tu pago' })).toBeVisible();
  await expect(socio.getByRole('link', { name: 'Volver a intentar' })).toHaveCount(0);
  await capturar(socio, 'resultado-confirmando');
  await socio.context().close();

  // El vencimiento no se movió dos veces y el historial no tiene un segundo pago.
  await page.reload();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(pagado));
  await expect(page.getByText(/^Registrado por /)).toHaveCount(1);
  await expect(page.getByText('Pago en línea · Mercado Pago')).toHaveCount(0);

  await irAlMenu(page, 'Cobros en línea');
  const porRevisar = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Por revisar' }),
  });
  const fila = porRevisar.getByRole('listitem').filter({ hasText: nombreCompleto });
  await expect(fila.getByText('Ya cambió el vencimiento')).toBeVisible();
  await expect(fila.getByText('$50.000 · 2 meses')).toBeVisible();
  await expect(fila.getByRole('button', { name: 'Marcar como resuelto' })).toBeVisible();
  // En "Últimos 30 días" queda el pago en línea que sí se registró.
  await expect(page.getByText('Pagado y registrado')).toBeVisible();
  await capturar(page, 'cobros-en-linea');
});

test('a quien Mercado Pago le dijo que se aprobó no se le invita a pagar de nuevo', async ({
  page,
}) => {
  // La API responde "rechazado", como cuando todavía solo ve la primera tarjeta.
  const enviados: unknown[] = [];
  await page.route(`${URL_API}/v1/pagar/*/cobros/*/revisar`, (ruta) => {
    enviados.push(ruta.request().postDataJSON());
    return ruta.fulfill({
      headers: { 'access-control-allow-origin': URL_PANEL },
      json: { estado: 'rechazado' },
    });
  });
  await page.clock.install();
  const vuelta = `/pagar/${'A'.repeat(22)}/resultado`;
  const cobro = 'external_reference=00000000-0000-4000-8000-000000000000';
  const titulo = (name: string) => page.getByRole('heading', { name });
  const reintentar = page.getByRole('link', { name: 'Volver a intentar' });

  await page.goto(`${vuelta}?${cobro}&status=rejected&payment_id=111`);
  await expect(titulo('No se pudo cobrar')).toBeVisible();
  await expect(reintentar).toBeVisible();

  await page.goto(`${vuelta}?${cobro}&collection_status=approved&payment_id=222`);
  await expect(titulo('Estamos confirmando tu pago')).toBeVisible();
  // Pasado el minuto de consultas.
  await expect(async () => {
    await page.clock.runFor(5_000);
    await expect(page.getByText(/^Si ya pagaste, no pagues de nuevo/)).toBeVisible({
      timeout: 200,
    });
  }).toPass({ timeout: 45_000 });
  await expect(titulo('No se pudo cobrar')).toHaveCount(0);
  await expect(reintentar).toHaveCount(0);
  expect(enviados).toContainEqual({ pagoProveedorId: '222' });

  // Sin el cobro en la dirección tampoco.
  await page.goto(`${vuelta}?status=approved`);
  await expect(page.getByText(/^Si ya pagaste, no pagues de nuevo/)).toBeVisible();
  await expect(reintentar).toHaveCount(0);
});
