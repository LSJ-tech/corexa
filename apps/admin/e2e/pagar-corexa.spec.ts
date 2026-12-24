import { formatearFecha, hoyEnChile } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { reiniciarPagosCorexa } from './ajustar-suscripcion';
import { diaDeCobroHoy, entrar, irAlMenu } from './datos';

/**
 * Pagar COREXA de punta a punta con el proveedor simulado (`PAGOS_MODO=fake`): el superadmin
 * conecta y enciende, el administrador de un gimnasio paga desde Mi suscripción y el superadmin
 * resuelve lo que quedó por revisar. La cuenta de COREXA es una sola para toda la plataforma:
 * el archivo parte y termina con ella apagada y desconectada.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';

const EN_REVISION = 'Recibimos tu pago y lo estamos revisando. No pagues de nuevo.';
const AYUDA_BOTON =
  'Con tarjeta de crédito, débito o prepago de cualquier banco. No necesitas cuenta de Mercado Pago.';
const CONFIRMANDO =
  'Estamos confirmando tu pago. Puedes cerrar esta página: lo registraremos igual.';
const SIN_PAGO =
  'No vimos un pago todavía. Si pagaste, lo registraremos igual; si no, puedes intentarlo de nuevo.';
const SIN_RESPUESTA =
  'No pudimos comprobar tu pago. Si pagaste, no pagues de nuevo: lo registraremos igual.';
const CLAVE_VUELTA = 'corexa.pago-corexa';
const RUTA_REVISAR = `${URL_API}/v1/suscripcion/pago-en-linea/*/revisar`;
const VUELTA = '/suscripcion?cobro=00000000-0000-4000-8000-000000000000';

let sufijo = '';
let gimnasio = '';
let correoAdmin = '';

test.beforeAll(reiniciarPagosCorexa);
test.afterAll(reiniciarPagosCorexa);

/** Que la página no se ensanche más que la pantalla. */
async function sinDesborde(page: Page): Promise<void> {
  const ancho = await page.evaluate(() => ({
    contenido: document.documentElement.scrollWidth,
    pantalla: document.documentElement.clientWidth,
  }));
  expect(ancho.contenido).toBeLessThanOrEqual(ancho.pantalla);
}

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

async function pestanaNueva(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  return contexto.newPage();
}

async function entrarComoSuperadmin(page: Page): Promise<void> {
  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
}

async function entrarASuscripcion(page: Page): Promise<void> {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Mi suscripción');
  await expect(page.getByRole('heading', { name: 'Tu plan' })).toBeVisible();
}

async function abrirGimnasio(superadmin: Page): Promise<void> {
  await irAlMenu(superadmin, 'Gimnasios');
  await superadmin.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await expect(superadmin.getByRole('heading', { name: gimnasio })).toBeVisible();
}

const tarjetaCorexa = (page: Page) =>
  page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Pagos en línea de COREXA' }),
  });

const interruptorDe = (page: Page) =>
  tarjetaCorexa(page).getByRole('switch', { name: /Pagos en línea/ });

const botonPagar = (page: Page) => page.getByRole('button', { name: 'Pagar con Mercado Pago' });

const vueltaGuardada = (page: Page) =>
  page.evaluate((clave) => localStorage.getItem(clave), CLAVE_VUELTA);

/** Responde las consultas del pago con lo que diga `responder`. Devuelve lo que se envió. */
async function simularRevision(
  page: Page,
  responder: (numero: number) => { estado: string; consultado?: boolean } | 'sin_red',
): Promise<unknown[]> {
  const enviados: unknown[] = [];
  await page.route(RUTA_REVISAR, (ruta) => {
    if (ruta.request().method() === 'OPTIONS') return ruta.fallback();
    enviados.push(ruta.request().postDataJSON());
    const respuesta = responder(enviados.length);
    if (respuesta === 'sin_red') return ruta.abort();
    return ruta.fulfill({
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: respuesta,
    });
  });
  return enviados;
}

/** Adelanta el reloj simulado hasta que se hayan hecho las 5 consultas. */
async function agotarConsultas(page: Page, enviados: unknown[]): Promise<void> {
  await expect(async () => {
    await page.clock.runFor(3_000);
    expect(enviados).toHaveLength(5);
  }).toPass({ timeout: 20_000 });
}

/** Como si el gimnasio debiera: ahí se ve cuál botón es el principal. */
async function mostrarVencida(page: Page): Promise<void> {
  await page.route(`${URL_API}/v1/suscripcion`, async (ruta) => {
    if (ruta.request().method() !== 'GET') return ruta.fallback();
    const respuesta = await ruta.fetch();
    const cuerpo = (await respuesta.json()) as { suscripcion: { estado: string } };
    cuerpo.suscripcion.estado = 'vencida';
    return ruta.fulfill({ response: respuesta, json: cuerpo });
  });
}

/** El administrador sale a Mercado Pago (de mentira). Devuelve la preferencia. */
async function irAPagar(admin: Page): Promise<string> {
  await admin.route('https://pago.simulado/**', (ruta) =>
    ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>Mercado Pago (simulado)</h1>',
    }),
  );
  await botonPagar(admin).click();
  await expect(admin.getByRole('heading', { name: 'Mercado Pago (simulado)' })).toBeVisible();
  return new URL(admin.url()).pathname.slice(1);
}

/** Paga en el proveedor simulado y vuelve, como lo haría desde Mercado Pago. */
async function aprobarYVolver(admin: Page, preferenciaId: string): Promise<void> {
  const respuesta = await admin.request.post(`${URL_API}/v1/pruebas/pagos/aprobar`, {
    data: { preferenciaId },
  });
  expect(respuesta.status()).toBe(200);
  const { urlVuelta } = (await respuesta.json()) as { urlVuelta: string };
  expect(urlVuelta).toMatch(new RegExp(`^${URL_PANEL}/suscripcion\\?cobro=`));
  await admin.goto(`${urlVuelta}&status=approved&payment_id=null`);
}

test('el superadmin conecta y enciende; el administrador paga y la vigencia se mueve sola', async ({
  browser,
  page,
}) => {
  sufijo = String(Date.now()).slice(-8);
  gimnasio = `Gimnasio Corexa ${sufijo}`;
  correoAdmin = `admin.corexa.${sufijo}@example.com`;
  const plan = `Plan Corexa ${sufijo}`;

  await entrarComoSuperadmin(page);
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(plan);
  await nuevoPlan.getByLabel('Precio mensual').fill('39990');
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${plan} se creó.`)).toBeVisible();

  // Conecta su cuenta: la página de autorización de Mercado Pago es de mentira.
  await page.route('https://pago.simulado/autorizar**', (ruta) => {
    const pedida = new URL(ruta.request().url());
    const vuelta = new URL(pedida.searchParams.get('redirect_uri') ?? '');
    vuelta.searchParams.set('code', 'codigo-simulado');
    vuelta.searchParams.set('state', pedida.searchParams.get('state') ?? '');
    return ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<a href="${vuelta.href.replaceAll('&', '&amp;')}">Autorizar a Corexa</a>`,
    });
  });
  const tarjeta = tarjetaCorexa(page);
  await expect(
    tarjeta.getByText(
      'Conecta tu cuenta de Mercado Pago para que los gimnasios te paguen con un botón.',
    ),
  ).toBeVisible();
  await revisarDiseno(page, 'planes-sin-conectar');
  await tarjeta.getByRole('button', { name: 'Conectar con Mercado Pago' }).click();
  await page.getByRole('link', { name: 'Autorizar a Corexa' }).click();
  await expect(page.getByText('Conectamos tu cuenta de Mercado Pago.')).toBeVisible();
  await expect(page).toHaveURL(`${URL_PANEL}/planes-comerciales`);

  const interruptor = interruptorDe(page);
  await expect(interruptor).not.toBeChecked();
  await expect(tarjeta.getByText(/Apagado: los gimnasios no ven el botón/)).toBeVisible();
  await interruptor.click();
  await expect(page.getByText('Los pagos en línea quedaron encendidos.')).toBeVisible();
  await expect(interruptor).toBeChecked();

  // Un gimnasio nuevo con ese plan.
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
    .selectOption({ label: `${plan} · $39.990 al mes` });
  // Cobra el día de hoy: el primer pago es un mes completo, no un tramo proporcional.
  await asignar.getByLabel('Día de cobro').fill(diaDeCobroHoy());
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();

  const admin = await pestanaNueva(browser);
  await entrar(admin, correoAdmin, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(admin, 'Mi suscripción');

  // El botón va con el próximo pago, y "Ya transferí" sigue disponible.
  await expect(botonPagar(admin)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Ya transferí' })).toBeVisible();
  await expect(admin.getByText(AYUDA_BOTON)).toBeVisible();
  await expect(botonPagar(admin)).toHaveAccessibleDescription(AYUDA_BOTON);
  await expect(admin.getByRole('button', { name: 'Ya transferí' })).toHaveAccessibleDescription('');
  const proximo = await admin.getByText(/^Próximo pago:/).innerText();
  expect(proximo).toContain('$39.990');
  const cubreHasta = /\d{2}-\d{2}-\d{4}/.exec(proximo)?.[0] ?? '';
  expect(cubreHasta).not.toBe('');
  await revisarDiseno(admin, 'suscripcion-con-boton');
  // Debe pagar: es el botón principal.
  await expect(botonPagar(admin)).toHaveClass(/bg-brand-primary/);

  // Si la API falla se muestra su mensaje y se puede volver a intentar.
  await admin.route(`${URL_API}/v1/suscripcion/pago-en-linea`, (ruta) =>
    ruta.request().method() === 'OPTIONS'
      ? ruta.fallback()
      : ruta.fulfill({
          status: 503,
          headers: {
            'access-control-allow-origin': URL_PANEL,
            'access-control-allow-credentials': 'true',
          },
          json: { error: { codigo: 'ERROR_INTERNO', mensaje: 'Mensaje de la API' } },
        }),
  );
  await botonPagar(admin).click();
  await expect(admin.getByText('Mensaje de la API')).toBeVisible();
  await expect(botonPagar(admin)).toBeEnabled();
  await admin.unroute(`${URL_API}/v1/suscripcion/pago-en-linea`);

  // Con un 409 algo cambió: además del mensaje, se vuelve a leer la suscripción.
  await admin.route(`${URL_API}/v1/suscripcion/pago-en-linea`, (ruta) =>
    ruta.request().method() === 'OPTIONS'
      ? ruta.fallback()
      : ruta.fulfill({
          status: 409,
          headers: {
            'access-control-allow-origin': URL_PANEL,
            'access-control-allow-credentials': 'true',
          },
          json: { error: { codigo: 'CONFLICTO', mensaje: 'Ya no se puede pagar.' } },
        }),
  );
  const relectura = admin.waitForRequest(
    (r) => r.url() === `${URL_API}/v1/suscripcion` && r.method() === 'GET',
  );
  await botonPagar(admin).click();
  await expect(admin.getByText('Ya no se puede pagar.')).toBeVisible();
  await relectura;
  await expect(botonPagar(admin)).toBeEnabled();
  await admin.unroute(`${URL_API}/v1/suscripcion/pago-en-linea`);

  await aprobarYVolver(admin, await irAPagar(admin));
  await expect(
    admin.getByText(`Recibimos tu pago. Tu plan está pagado hasta el ${cubreHasta}.`),
  ).toBeVisible();
  // La dirección queda limpia, sin el cobro ni los datos de Mercado Pago.
  await expect(admin).toHaveURL(`${URL_PANEL}/suscripcion`);
  await expect(admin.getByText(/^Pagado en línea · Mercado Pago · pagado hasta el/)).toBeVisible();
  await expect(admin.getByText(/^Transferido el/)).toHaveCount(0);
  // Ya está al día: el botón no invita a pagar otra vez.
  await expect(botonPagar(admin)).not.toHaveClass(/bg-brand-primary/);
  await revisarDiseno(admin, 'suscripcion-pagado');

  await page.reload();
  await expect(page.getByText(/^Pagado en línea · Mercado Pago · pagado hasta el/)).toBeVisible();
  await revisarDiseno(page, 'gimnasio-pago-en-linea');
  await admin.context().close();
});

test('con una transferencia avisada o los pagos apagados no está el botón', async ({
  browser,
  page,
}) => {
  await entrarASuscripcion(page);
  await expect(botonPagar(page)).toBeVisible();
  await page.getByRole('button', { name: 'Ya transferí' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enviar aviso' }).click();
  await expect(page.getByText(/Estamos confirmando tu pago/)).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);

  const superadmin = await pestanaNueva(browser);
  await entrarComoSuperadmin(superadmin);
  await abrirGimnasio(superadmin);
  await superadmin.getByRole('button', { name: 'Rechazar', exact: true }).click();
  const rechazo = superadmin.getByRole('dialog');
  await rechazo.getByLabel('Motivo').fill('No veo esa transferencia');
  await rechazo.getByRole('button', { name: 'Rechazar', exact: true }).click();
  await expect(superadmin.getByText('El aviso quedó rechazado.')).toBeVisible();
  await page.reload();
  await expect(botonPagar(page)).toBeVisible();

  await irAlMenu(superadmin, 'Planes comerciales');
  await interruptorDe(superadmin).click();
  await expect(superadmin.getByText('Los pagos en línea quedaron apagados.')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Próximo pago:/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ya transferí' })).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);
  await expect(page.getByText(AYUDA_BOTON)).toHaveCount(0);

  await interruptorDe(superadmin).click();
  await expect(superadmin.getByText('Los pagos en línea quedaron encendidos.')).toBeVisible();
  await superadmin.context().close();
});

test('si cambia el precio mientras paga, queda por revisar y el superadmin lo resuelve', async ({
  browser,
  page,
}) => {
  await entrarASuscripcion(page);
  const preferenciaId = await irAPagar(page);

  const superadmin = await pestanaNueva(browser);
  await entrarComoSuperadmin(superadmin);
  await abrirGimnasio(superadmin);
  await superadmin.getByRole('button', { name: 'Editar suscripción' }).click();
  const editar = superadmin.getByRole('dialog');
  await editar.getByLabel('Precio mensual de este gimnasio (opcional)').fill('45000');
  await editar.getByLabel('Motivo del precio').fill('Precio nuevo de prueba');
  await editar.getByRole('button', { name: 'Guardar' }).click();
  await expect(superadmin.getByText('La suscripción se guardó.')).toBeVisible();

  await aprobarYVolver(page, preferenciaId);
  await expect(page.getByText(EN_REVISION)).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Tu plan' })).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);
  await revisarDiseno(page, 'suscripcion-en-revision');
  // Al recargar (la dirección ya no trae el cobro) sigue avisando y sin el botón.
  await page.reload();
  await expect(page.getByText(EN_REVISION)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Ya transferí' })).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);

  await irAlMenu(superadmin, 'Planes comerciales');
  const fila = tarjetaCorexa(superadmin).getByRole('listitem').filter({ hasText: gimnasio });
  await expect(fila.getByText(/\$39\.990/)).toBeVisible();
  await expect(fila.getByText(formatearFecha(hoyEnChile()))).toBeVisible();
  await expect(fila.getByText(/^Número de operación: /)).toBeVisible();
  await revisarDiseno(superadmin, 'planes-por-revisar');

  // Si cambió mientras lo miraba, se muestra el mensaje de la API y se vuelve a leer la lista.
  const resolver = `${URL_API}/v1/plataforma/pago-corexa/cobros/*/resolver`;
  await superadmin.route(resolver, (ruta) =>
    ruta.request().method() === 'OPTIONS'
      ? ruta.fallback()
      : ruta.fulfill({
          status: 409,
          headers: {
            'access-control-allow-origin': URL_PANEL,
            'access-control-allow-credentials': 'true',
          },
          json: { error: { codigo: 'CONFLICTO', mensaje: 'Este pago cambió.' } },
        }),
  );
  const abrir = async () => {
    await fila.getByRole('button', { name: 'Marcar como resuelto' }).click();
    const dialogo = superadmin.getByRole('dialog', { name: 'Marcar como resuelto' });
    await expect(
      dialogo.getByText('Si este pago debe contar, regístralo primero en la página del gimnasio.'),
    ).toBeVisible();
    return dialogo;
  };
  const primero = await abrir();
  await primero.getByLabel('Qué hiciste').fill('Lo devolví en Mercado Pago');
  await primero.getByRole('button', { name: 'Marcar como resuelto' }).click();
  await expect(superadmin.getByText('Este pago cambió.')).toBeVisible();
  await expect(superadmin.getByRole('dialog')).toHaveCount(0);
  await superadmin.unroute(resolver);

  const dialogo = await abrir();
  await dialogo.getByRole('button', { name: 'Marcar como resuelto' }).click();
  await expect(dialogo.getByText('Cuenta qué hiciste con este pago.')).toBeVisible();
  await dialogo.getByLabel('Qué hiciste').fill('Lo devolví en Mercado Pago');
  await dialogo.getByRole('button', { name: 'Marcar como resuelto' }).click();
  await expect(superadmin.getByText('Pago marcado como resuelto.')).toBeVisible();
  await expect(fila).toHaveCount(0);
  await superadmin.context().close();

  await page.reload();
  await expect(botonPagar(page)).toBeVisible();
  await expect(page.getByText(EN_REVISION)).toHaveCount(0);
});

test('al volver consulta hasta 5 veces cada 3 segundos, sin repetir ni cortar la consulta', async ({
  page,
}) => {
  await entrarASuscripcion(page);
  let estado = 'confirmando';
  const enviados: unknown[] = [];
  await page.route(`${URL_API}/v1/suscripcion/pago-en-linea/*/revisar`, (ruta) => {
    if (ruta.request().method() === 'OPTIONS') return ruta.fallback();
    enviados.push(ruta.request().postDataJSON());
    return ruta.fulfill({
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: { estado },
    });
  });
  await page.clock.install();
  const vuelta = '/suscripcion?cobro=00000000-0000-4000-8000-000000000000';
  const confirmando = page.getByText(
    'Estamos confirmando tu pago. Puedes cerrar esta página: lo registraremos igual.',
  );
  const rechazado = page.getByText('Mercado Pago no aprobó el pago. Puedes intentarlo de nuevo.');

  await page.goto(`${vuelta}&status=in_process&payment_id=111`);
  await expect(confirmando).toBeVisible();
  await expect(page).toHaveURL(`${URL_PANEL}/suscripcion`);
  await expect(botonPagar(page)).toHaveCount(0);
  expect(enviados).toEqual([{ pagoProveedorId: '111' }]);
  await revisarDiseno(page, 'suscripcion-confirmando');
  await expect(async () => {
    await page.clock.runFor(3_000);
    expect(enviados).toHaveLength(5);
  }).toPass({ timeout: 20_000 });
  await page.clock.runFor(30_000);
  expect(enviados).toHaveLength(5);
  await expect(confirmando).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);

  // Con otro resultado se detiene en la primera consulta y el botón vuelve.
  estado = 'rechazado';
  enviados.length = 0;
  await page.goto(`${vuelta}&status=rejected&payment_id=null`);
  await expect(rechazado).toBeVisible();
  await expect(botonPagar(page)).toBeVisible();
  await page.clock.runFor(30_000);
  expect(enviados).toEqual([{}]);

  // Canceló (vuelve sin número de pago): mientras consulta no hay botón, y después sí.
  estado = 'confirmando';
  enviados.length = 0;
  await page.goto(`${vuelta}&status=null&payment_id=null`);
  await expect(confirmando).toBeVisible();
  await expect(botonPagar(page)).toHaveCount(0);
  await expect(async () => {
    await page.clock.runFor(3_000);
    expect(enviados).toHaveLength(5);
  }).toPass({ timeout: 20_000 });
  await expect(
    page.getByText(
      'No vimos un pago todavía. Si pagaste, lo registraremos igual; si no, puedes intentarlo de nuevo.',
    ),
  ).toBeVisible();
  await expect(confirmando).toHaveCount(0);
  await expect(botonPagar(page)).toBeVisible();
  await revisarDiseno(page, 'suscripcion-sin-pago');

  // A quien Mercado Pago le dijo que se aprobó no se le invita a pagar de nuevo.
  await page.goto(`${vuelta}&status=approved&payment_id=222`);
  await expect(confirmando).toBeVisible();
  await expect(rechazado).toHaveCount(0);
  await expect(botonPagar(page)).toHaveCount(0);

  // Debiendo, "Ya transferí" tampoco es el principal mientras se confirma o se revisa un pago.
  await page.route(`${URL_API}/v1/suscripcion`, async (ruta) => {
    if (ruta.request().method() !== 'GET') return ruta.fallback();
    const respuesta = await ruta.fetch();
    const cuerpo = (await respuesta.json()) as { suscripcion: { estado: string } };
    cuerpo.suscripcion.estado = 'vencida';
    return ruta.fulfill({ response: respuesta, json: cuerpo });
  });
  const transferi = page.getByRole('button', { name: 'Ya transferí' });
  await page.goto(`${vuelta}&status=approved&payment_id=222`);
  await expect(confirmando).toBeVisible();
  await expect(transferi).not.toHaveClass(/bg-brand-primary/);
  estado = 'en_revision';
  await page.goto(`${vuelta}&status=approved&payment_id=222`);
  await expect(page.getByText(EN_REVISION)).toBeVisible();
  await expect(transferi).not.toHaveClass(/bg-brand-primary/);
  await page.unroute(`${URL_API}/v1/suscripcion`);

  // Un cobro que no existe (lo responde la API) no rompe la página.
  await page.unroute(`${URL_API}/v1/suscripcion/pago-en-linea/*/revisar`);
  const respuesta = page.waitForResponse(
    (r) => r.url().endsWith('/revisar') && r.request().method() === 'POST',
  );
  await page.goto(vuelta);
  expect((await respuesta).status()).toBe(404);
  await expect(botonPagar(page)).toBeVisible();
  await expect(confirmando).toHaveCount(0);
  await expect(page).toHaveURL(`${URL_PANEL}/suscripcion`);
});

test('recargar o salir y volver no devuelve el botón mientras se confirma', async ({ page }) => {
  const errores: string[] = [];
  page.on('pageerror', (error) => errores.push(error.message));
  page.on('console', (mensaje) => {
    if (/hydrat/i.test(mensaje.text())) errores.push(mensaje.text());
  });
  await entrarASuscripcion(page);
  let estado = 'confirmando';
  const enviados = await simularRevision(page, () => ({ estado }));
  const confirmando = page.getByText(CONFIRMANDO);
  const esperarSinBoton = async () => {
    await expect(confirmando).toBeVisible();
    await expect.poll(() => enviados.length).toBeGreaterThan(0);
    expect(enviados[0]).toEqual({ pagoProveedorId: '333' });
    await expect(botonPagar(page)).toHaveCount(0);
  };

  await page.goto(`${VUELTA}&status=approved&payment_id=333`);
  await expect(page).toHaveURL(`${URL_PANEL}/suscripcion`);
  await esperarSinBoton();

  enviados.length = 0;
  await page.reload();
  await esperarSinBoton();

  await irAlMenu(page, 'Socios');
  await expect(page.getByRole('heading', { name: 'Socios', level: 1 })).toBeVisible();
  enviados.length = 0;
  await irAlMenu(page, 'Mi suscripción');
  await esperarSinBoton();

  // Confirmado: se olvida, y una recarga ya no consulta.
  estado = 'pagado';
  await page.reload();
  await expect(page.getByText(/^Recibimos tu pago\. Tu plan está pagado hasta el/)).toBeVisible();
  expect(await vueltaGuardada(page)).toBeNull();
  enviados.length = 0;
  await page.reload();
  await expect(botonPagar(page)).toBeVisible();
  await expect(confirmando).toHaveCount(0);
  expect(enviados).toEqual([]);
  expect(errores).toEqual([]);
});

test('lo guardado que está vencido o mal formado se borra, y sin almacenamiento no se rompe', async ({
  page,
}) => {
  await entrarASuscripcion(page);
  const enviados = await simularRevision(page, () => ({ estado: 'confirmando' }));
  const hace25Horas = Date.now() - 25 * 3_600_000;
  const vencida = JSON.stringify({
    cobroId: '00000000-0000-4000-8000-000000000000',
    pagoId: '444',
    dicePagado: true,
    guardadaEn: hace25Horas,
  });

  for (const texto of [vencida, 'esto no es JSON', '{"cobroId":7}']) {
    await page.evaluate(
      ([clave, valor]) => {
        localStorage.setItem(clave, valor);
      },
      [CLAVE_VUELTA, texto] as const,
    );
    await page.reload();
    await expect(botonPagar(page)).toBeVisible();
    await expect.poll(() => vueltaGuardada(page)).toBeNull();
  }
  expect(enviados).toEqual([]);

  await page.addInitScript(() => {
    const falla = () => {
      throw new Error('Almacenamiento no disponible');
    };
    Storage.prototype.getItem = falla;
    Storage.prototype.setItem = falla;
    Storage.prototype.removeItem = falla;
  });
  await page.goto(`${VUELTA}&status=approved&payment_id=444`);
  await expect(page.getByText(CONFIRMANDO)).toBeVisible();
  await expect.poll(() => enviados.length).toBeGreaterThan(0);
  await expect(botonPagar(page)).toHaveCount(0);
});

test('si no se pudo comprobar, no dice que no vio el pago ni ofrece pagar', async ({ page }) => {
  await entrarASuscripcion(page);
  await mostrarVencida(page);
  let modo: 'mp_caido' | 'sin_red' | 'bien' = 'mp_caido';
  // Con Mercado Pago caído solo falla la última: igual no se puede afirmar que no hay pago.
  const enviados = await simularRevision(page, (numero) => {
    if (modo === 'sin_red') return 'sin_red';
    return { estado: 'confirmando', consultado: modo === 'bien' || numero < 5 };
  });
  const sinRespuesta = page.getByText(SIN_RESPUESTA);
  const sinPago = page.getByText(SIN_PAGO);
  const comprobar = page.getByRole('button', { name: 'Comprobar de nuevo' });
  const transferi = page.getByRole('button', { name: 'Ya transferí' });
  const esperarSinRespuesta = async () => {
    await agotarConsultas(page, enviados);
    await expect(sinRespuesta).toBeVisible();
    await expect(sinPago).toHaveCount(0);
    await expect(botonPagar(page)).toHaveCount(0);
    await expect(transferi).not.toHaveClass(/bg-brand-primary/);
  };
  await page.clock.install();

  await page.goto(`${VUELTA}&status=null&payment_id=null`);
  await esperarSinRespuesta();
  expect(await vueltaGuardada(page)).toBeNull();
  await revisarDiseno(page, 'suscripcion-sin-respuesta');

  modo = 'sin_red';
  enviados.length = 0;
  await comprobar.click();
  await expect(page.getByText(CONFIRMANDO)).toBeVisible();
  await esperarSinRespuesta();

  modo = 'bien';
  enviados.length = 0;
  await comprobar.click();
  await expect(page.getByText(CONFIRMANDO)).toBeVisible();
  await expect(comprobar).toHaveCount(0);
  await agotarConsultas(page, enviados);
  await expect(sinPago).toBeVisible();
  await expect(sinRespuesta).toHaveCount(0);
  await expect(botonPagar(page)).toBeVisible();
});

test('desconectar pide confirmar y deja a los gimnasios sin el botón', async ({
  browser,
  page,
}) => {
  await entrarComoSuperadmin(page);
  await irAlMenu(page, 'Planes comerciales');
  const tarjeta = tarjetaCorexa(page);
  await interruptorDe(page).click();
  await expect(page.getByText('Los pagos en línea quedaron apagados.')).toBeVisible();
  await revisarDiseno(page, 'planes-conectada');
  await tarjeta.getByRole('button', { name: 'Desconectar' }).click();
  const confirmar = page.getByRole('dialog', { name: '¿Desconectar Mercado Pago?' });
  await confirmar.getByRole('button', { name: 'Desconectar' }).click();
  await expect(page.getByText('Desconectamos tu cuenta de Mercado Pago.')).toBeVisible();
  await expect(tarjeta.getByRole('button', { name: 'Conectar con Mercado Pago' })).toBeVisible();

  const admin = await pestanaNueva(browser);
  await entrarASuscripcion(admin);
  await expect(admin.getByText(/^Próximo pago:/)).toBeVisible();
  await expect(botonPagar(admin)).toHaveCount(0);
  await admin.context().close();
});
