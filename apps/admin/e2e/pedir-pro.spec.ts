import { hoyEnChile, sumarDias } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { URL_PANEL } from '../playwright.config';
import { dejarSoloEsteProActivo, fijarVigencia } from './ajustar-suscripcion';
import { entrar, irAlMenu } from './datos';

/**
 * Pedir el plan Pro de punta a punta: el administrador de un gimnasio en Básico (con 15 días
 * pagados) compara los planes y lo pide pagando solo la diferencia, y el superadmin lo confirma
 * o lo rechaza. Cada prueba crea sus planes y su gimnasio: no depende de lo que dejaron las
 * demás ni cambia lo que ven. La diferencia no depende del día en que corre: 15 días de $20.000
 * al mes son $10.000.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-nueva-y-larga-para-e2e';
const PRECIO_BASICO = '39990';
const PRECIO_PRO = '59990';
const DIFERENCIA = '$10.000';
// Texto de una celda de la tabla de planes: la marca visible y lo que se lee.
const INCLUIDO = '✓Incluido';
const NO_INCLUIDO = '–No incluido';

interface Escenario {
  superadmin: Page;
  admin: Page;
  gimnasio: string;
  basico: string;
  pro: string;
}

let contador = 0;

async function pestanaNueva(browser: Browser): Promise<Page> {
  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  return contexto.newPage();
}

async function crearPlan(page: Page, nombre: string, precio: string, conCobro: boolean) {
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevo = page.getByRole('dialog');
  await nuevo.getByLabel('Nombre del plan').fill(nombre);
  await nuevo.getByLabel('Precio mensual').fill(precio);
  if (conCobro) await nuevo.getByLabel('Cobro en línea (plan Pro)').check();
  await nuevo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${nombre} se creó.`)).toBeVisible();
}

/** Que la página no se ensanche más que la pantalla (en celular se ve como botones fuera de vista). */
async function sinDesborde(page: Page): Promise<void> {
  const ancho = await page.evaluate(() => ({
    contenido: document.documentElement.scrollWidth,
    pantalla: document.documentElement.clientWidth,
  }));
  expect(ancho.contenido).toBeLessThanOrEqual(ancho.pantalla);
}

/** Las celdas (Básico y Pro, en ese orden) de una fila de la tabla de planes. */
function celdasDe(page: Page, fila: string) {
  return page.getByRole('row', { name: fila }).getByRole('cell');
}

/** La tabla compara los dos planes y marca cuál es el del gimnasio. */
async function verTablaDePlanes(page: Page, basico: string, pro: string, tuPlan: string) {
  await expect(page.getByRole('columnheader', { name: basico })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: pro })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: tuPlan })).toContainText('Tu plan');
  await expect(page.getByRole('table').getByText('Tu plan', { exact: true })).toHaveCount(1);
  await expect(celdasDe(page, 'Socios, planes y pagos')).toHaveText([INCLUIDO, INCLUIDO]);
  await expect(celdasDe(page, 'Mi carnet')).toHaveText([INCLUIDO, INCLUIDO]);
  await expect(celdasDe(page, 'Tus socios pagan en línea con Mercado Pago')).toHaveText([
    NO_INCLUIDO,
    INCLUIDO,
  ]);
  await expect(celdasDe(page, 'Cobro automático cada mes')).toHaveText([NO_INCLUIDO, INCLUIDO]);
  await expect(page.getByText('* La activamos en tu gimnasio cuando la pidas.')).toBeVisible();
  await expect(page.getByText('La comisión de Mercado Pago va aparte.')).toBeVisible();
  await sinDesborde(page);
}

/**
 * Los dos planes comerciales, un gimnasio en Básico con 15 días pagados y su administrador
 * adentro de "Mi suscripción". Devuelve las dos sesiones.
 */
async function prepararEscenario(browser: Browser, page: Page): Promise<Escenario> {
  contador += 1;
  const sufijo = `${String(Date.now()).slice(-8)}${String(contador)}`;
  const gimnasio = `Gimnasio Pro ${sufijo}`;
  const correo = `admin.pro.${sufijo}@example.com`;
  const basico = `Basico E2E ${sufijo}`;
  const pro = `Pro E2E ${sufijo}`;

  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  await crearPlan(page, basico, PRECIO_BASICO, false);
  await crearPlan(page, pro, PRECIO_PRO, true);
  await dejarSoloEsteProActivo(pro);

  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correo);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const respaldo = page.getByRole('dialog', { name: 'Contraseña temporal' });
  const temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();

  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${basico} · $39.990 al mes` });
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();
  // Está al día y le quedan 15 días pagados.
  await fijarVigencia(gimnasio, sumarDias(hoyEnChile(), 15));
  await page.reload();
  await expect(page.getByRole('heading', { name: gimnasio })).toBeVisible();

  const admin = await pestanaNueva(browser);
  await entrar(admin, correo, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(admin, 'Mi suscripción');
  await expect(admin.getByRole('heading', { name: 'Mi suscripción' })).toBeVisible();
  return { superadmin: page, admin, gimnasio, basico, pro };
}

/** El administrador compara y pide el Pro con la fecha de hoy. */
async function pedirElPro(admin: Page, escenario: Escenario, operacion: string): Promise<void> {
  await expect(admin.getByRole('heading', { name: 'Planes' })).toBeVisible();
  // En Básico no ve la tarjeta de lo que incluye el Pro.
  await expect(admin.getByRole('heading', { name: /Lo que incluye tu plan/ })).toHaveCount(0);
  await verTablaDePlanes(admin, escenario.basico, escenario.pro, escenario.basico);
  await expect(admin.getByRole('columnheader', { name: escenario.basico })).toContainText(
    '$39.990 al mes',
  );
  await expect(admin.getByRole('columnheader', { name: escenario.pro })).toContainText(
    '$59.990 al mes',
  );
  await admin.getByRole('button', { name: 'Pedir Pro' }).click();
  const pedido = admin.getByRole('dialog', { name: 'Pedir el plan Pro' });
  await expect(pedido.getByText(`transfiere ${DIFERENCIA}`)).toBeVisible();
  await expect(pedido.getByLabel('Fecha de la transferencia')).toHaveValue(hoyEnChile());
  await pedido.getByLabel('Número de operación (opcional)').fill(operacion);
  await pedido.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(
    admin.getByText(`Recibimos tu solicitud por ${DIFERENCIA}. Confirmaremos tu pago.`),
  ).toBeVisible();
  await expect(admin.getByText('Pediste el plan Pro. Estamos confirmando tu pago.')).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Pedir Pro' })).toHaveCount(0);
}

/** El superadmin abre la ficha del gimnasio y ve el pedido en su tarjeta. */
async function abrirElPedido(superadmin: Page, escenario: Escenario, operacion: string) {
  await irAlMenu(superadmin, 'Gimnasios');
  // La lista y el total avisan del pedido.
  await expect(superadmin.getByText('Pidieron Pro')).toBeVisible();
  const fila = superadmin.getByRole('listitem').filter({ hasText: escenario.gimnasio });
  await expect(fila.getByText('Pidió Pro')).toBeVisible();
  await fila.getByRole('link', { name: `Abrir ${escenario.gimnasio}` }).click();
  await expect(superadmin.getByRole('heading', { name: 'Pidió el plan Pro' })).toBeVisible();
  await expect(
    superadmin.getByText(`${DIFERENCIA} · Diferencia por lo que le queda pagado`),
  ).toBeVisible();
  await expect(superadmin.getByText(`operación ${operacion}`)).toBeVisible();
  await sinDesborde(superadmin);
}

test('el administrador compara, pide el Pro con la diferencia y el superadmin lo confirma', async ({
  browser,
  page,
}) => {
  const escenario = await prepararEscenario(browser, page);
  const { admin, superadmin } = escenario;
  await pedirElPro(admin, escenario, 'OP-PRO-1');

  await abrirElPedido(superadmin, escenario, 'OP-PRO-1');
  await superadmin.getByRole('button', { name: 'Confirmar', exact: true }).click();
  const confirmar = superadmin.getByRole('dialog', { name: /Confirmar el plan Pro/ });
  // Parte con lo que pidió y con el precio del plan.
  await expect(confirmar.getByLabel('Monto recibido')).toHaveValue('10000');
  await expect(confirmar.getByLabel('Precio mensual del gimnasio')).toHaveValue(PRECIO_PRO);
  await expect(confirmar.getByLabel('Motivo del precio')).toHaveCount(0);
  // Con otro precio hay que decir por qué.
  await confirmar.getByLabel('Precio mensual del gimnasio').fill('54990');
  await confirmar.getByRole('button', { name: 'Confirmar el plan Pro' }).click();
  await expect(
    confirmar.getByText('Indica por qué este gimnasio paga un precio distinto'),
  ).toBeVisible();
  await confirmar.getByLabel('Motivo del precio').fill('Gimnasio fundador');
  await confirmar.getByRole('button', { name: 'Confirmar el plan Pro' }).click();
  await expect(
    superadmin.getByText(`${escenario.gimnasio} pasó al plan ${escenario.pro}.`),
  ).toBeVisible();
  await expect(superadmin.getByRole('heading', { name: 'Pidió el plan Pro' })).toHaveCount(0);
  await expect(superadmin.getByText(`${DIFERENCIA} · Cambio a plan Pro`)).toBeVisible();
  await expect(superadmin.getByText('Gimnasio fundador')).toBeVisible();

  // El administrador ya está en Pro y ve el pago en su historial.
  await admin.reload();
  await expect(
    admin.getByText(`Ya estás en el plan ${escenario.pro}. Confirmamos tu pedido.`),
  ).toBeVisible();
  await expect(admin.getByText(`${DIFERENCIA} · Cambio a plan Pro`)).toBeVisible();
  await expect(admin.getByText('$54.990 al mes')).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Planes' })).toHaveCount(0);
  await expect(admin.getByText(/Estamos confirmando tu pago/)).toHaveCount(0);
  // Ya en Pro, ve lo que incluye su plan (sin botón).
  await expect(
    admin.getByRole('heading', { name: `Lo que incluye tu plan ${escenario.pro}` }),
  ).toBeVisible();
  await verTablaDePlanes(admin, 'Básico', escenario.pro, escenario.pro);
  await expect(admin.getByRole('button', { name: 'Pedir Pro' })).toHaveCount(0);
  await expect(admin.getByText('$39.990 al mes')).toHaveCount(0);

  // Ya no queda nada por confirmar en la lista.
  await irAlMenu(superadmin, 'Gimnasios');
  await expect(
    superadmin.getByRole('listitem').filter({ hasText: escenario.gimnasio }),
  ).toBeVisible();
  await expect(
    superadmin.getByRole('listitem').filter({ hasText: escenario.gimnasio }).getByText('Pidió Pro'),
  ).toHaveCount(0);
  await admin.context().close();
});

test('si el superadmin rechaza, el gimnasio ve el motivo y puede volver a pedir', async ({
  browser,
  page,
}) => {
  const escenario = await prepararEscenario(browser, page);
  const { admin, superadmin } = escenario;
  await pedirElPro(admin, escenario, 'OP-PRO-2');

  await abrirElPedido(superadmin, escenario, 'OP-PRO-2');
  await superadmin.getByRole('button', { name: 'Rechazar', exact: true }).click();
  const rechazo = superadmin.getByRole('dialog', { name: '¿Rechazar este pedido?' });
  await rechazo.getByLabel('Motivo').fill('No veo esa transferencia en mi banco');
  await rechazo.getByRole('button', { name: 'Rechazar', exact: true }).click();
  await expect(superadmin.getByText('El pedido quedó rechazado.')).toBeVisible();
  await expect(superadmin.getByRole('heading', { name: 'Pidió el plan Pro' })).toHaveCount(0);

  // Sigue en Básico, sin pagos, y puede pedir de nuevo.
  await admin.reload();
  await expect(
    admin.getByText(
      /No pudimos confirmar tu pedido del plan Pro: No veo esa transferencia en mi banco\./,
    ),
  ).toBeVisible();
  await expect(admin.getByText('Todavía no hay pagos registrados.')).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Pedir Pro' })).toBeVisible();
  await admin.getByRole('button', { name: 'Pedir Pro' }).click();
  await admin
    .getByRole('dialog', { name: 'Pedir el plan Pro' })
    .getByRole('button', { name: 'Enviar solicitud' })
    .click();
  await expect(admin.getByText('Pediste el plan Pro. Estamos confirmando tu pago.')).toBeVisible();
  await expect(admin.getByText(/No pudimos confirmar tu pedido/)).toHaveCount(0);
  await admin.context().close();
});
