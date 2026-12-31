import { readFile } from 'node:fs/promises';
import {
  esquemaReporteMes,
  formatearPesos,
  hoyEnChile,
  mesesDeInforme,
  type ReporteMes,
} from '@corexa/shared';
import { expect, test, type Page, type Route } from '@playwright/test';
import { URL_API, URL_PANEL } from '../playwright.config';
import { entrarComoAdmin, irAlMenu, sinDesborde } from './datos';
import { entrenadorConSesion, usuarioConSesion } from './entrenador';

const INFORME = `${URL_API}/v1/exportaciones/informe*`;

const boton = (page: Page) => page.getByRole('button', { name: 'Descargar informe' });
const selector = (page: Page) => page.getByLabel('Mes', { exact: true });

/** El mes en curso y el anterior, contados como los cuenta el panel. */
function ultimosMeses(): [actual: string, anterior: string] {
  const [actual, anterior] = mesesDeInforme(hoyEnChile());
  if (actual === undefined || anterior === undefined) throw new Error('Faltan meses.');
  return [actual, anterior];
}

async function descargarInforme(page: Page, mes: string): Promise<void> {
  const descarga = page.waitForEvent('download');
  await boton(page).click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toBe(`informe-${mes}.xlsx`);
  // Un .xlsx es un ZIP: parte con "PK".
  const contenido = await readFile(await archivo.path());
  expect(contenido.subarray(0, 2).toString()).toBe('PK');
}

test('el administrador descarga el informe del mes anterior', async ({ page }) => {
  const [actual, anterior] = ultimosMeses();
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Reportes');
  await expect(page.getByRole('heading', { level: 1, name: 'Reportes' })).toBeVisible();
  await expect(selector(page)).toHaveValue(actual);
  await expect(selector(page).locator('option')).toHaveCount(24);
  await expect(selector(page).locator('option').first()).toHaveText(/ de \d{4} \(en curso\)$/);

  await selector(page).selectOption(anterior);
  await expect(page).toHaveURL(`${URL_PANEL}/reportes?mes=${anterior}`);
  await descargarInforme(page, anterior);
});

test('el staff ve la entrada y descarga el informe', async ({ page, browser }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  const staff = await usuarioConSesion(page, browser, 'staff', 'Recepción de Prueba');

  await irAlMenu(staff, 'Reportes');
  await descargarInforme(staff, actual);
  await staff.context().close();
});

test('el entrenador no ve la entrada ni puede descargar', async ({ page, browser }) => {
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);

  // En celular el menú parte cerrado: sin abrirlo, no encontrar el enlace no probaría nada.
  const mas = entrenador.getByRole('button', { name: 'Más', exact: true });
  if (await mas.isVisible()) await mas.click();
  const menu = entrenador.getByRole('navigation', { name: 'Principal' });
  await expect(menu.getByRole('link', { name: 'Socios', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Reportes', exact: true })).toHaveCount(0);

  await entrenador.goto('/reportes');
  await expect(
    entrenador.getByText('Solo el administrador y el staff pueden ver los reportes.'),
  ).toBeVisible();
  await expect(boton(entrenador)).toHaveCount(0);
  await expect(selector(entrenador)).toHaveCount(0);
  await entrenador.context().close();
});

/** Responde como la API cuando falla, sin llegar a ella. */
const responderError = (ruta: Route): Promise<void> =>
  ruta.fulfill({
    status: 503,
    headers: {
      'access-control-allow-origin': URL_PANEL,
      'access-control-allow-credentials': 'true',
    },
    json: { error: { codigo: 'ERROR', mensaje: 'Mensaje de la API' } },
  });

test('si la API falla se avisa y el botón vuelve a servir', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Reportes');
  await page.route(INFORME, (ruta) =>
    ruta.request().method() === 'OPTIONS' ? ruta.fallback() : responderError(ruta),
  );
  await boton(page).click();
  await expect(page.getByText('Mensaje de la API')).toBeVisible();
  await expect(boton(page)).toBeEnabled();

  await page.unroute(INFORME);
  await descargarInforme(page, actual);
});

const TOTALES = '**/v1/reportes/mes*';

const nombreDe = (mes: string): string =>
  new Date(`${mes}-01T00:00:00Z`).toLocaleDateString('es-CL', { month: 'long', timeZone: 'UTC' });

const titulo = (page: Page, mes: string) =>
  page.getByRole('heading', { name: `Cobrado en ${nombreDe(mes)}`, exact: true });

/** Seis meses que terminan en el elegido. */
function seisMeses(mes: string): string[] {
  const [anio, numero] = mes.split('-').map(Number) as [number, number];
  return Array.from({ length: 6 }, (_, i) =>
    new Date(Date.UTC(anio, numero - 6 + i, 1)).toISOString().slice(0, 10),
  );
}

/** Totales ficticios de un mes: el monto cambia con el mes para distinguirlos. */
function reporteFicticio(mes: string, cambios: Partial<ReporteMes> = {}): ReporteMes {
  const monto = 1_000_000 + Number(mes.slice(5)) * 1000;
  return esquemaReporteMes.parse({
    mes: `${mes}-01`,
    desde: `${mes}-01`,
    hasta: `${mes}-28`,
    hoy: hoyEnChile(),
    enCurso: mes === ultimosMeses()[0],
    cobrado: { monto, pagos: 40, anulados: 2, anterior: 900_000, variacion: 11.3 },
    porMes: seisMeses(mes).map((dia) => ({
      mes: dia,
      monto: 1_000_000 + Number(dia.slice(5, 7)) * 1000,
    })),
    porMedio: [{ medio: 'Transferencia', monto }],
    porPlan: [{ plan: 'Mensual', pagos: 40, monto }],
    socios: { activos: 50, alDia: 40, porVencer: 4, vencidos: 3, morosos: 3, nuevos: 5 },
    porCobrar: { socios: 6, total: 180_000 },
    asistencia: {
      ingresos: 300,
      promedioPorDia: 12,
      porHora: [
        { hora: 18, promedio: 4.5 },
        { hora: 19, promedio: 12.1 },
      ],
      porDiaSemana: [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, promedio: dia === 1 ? 52 : 10 })),
      sinVenir: 7,
      porPlan: [
        { plan: 'Mensual', ingresos: 1147 },
        { plan: 'Trimestral', ingresos: 153 },
      ],
    },
    ...cambios,
  });
}

/** Responde los totales sin llegar a la API, con las cabeceras CORS que ella pondría. */
async function simularTotales(page: Page, cambios: Partial<ReporteMes> = {}): Promise<void> {
  await page.route(TOTALES, (ruta) => {
    if (ruta.request().method() === 'OPTIONS') return ruta.fallback();
    const mes = new URL(ruta.request().url()).searchParams.get('mes') ?? '';
    return ruta.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: reporteFicticio(mes, cambios),
    });
  });
}

test('el tablero muestra los montos que responde la API', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  const respuesta = page.waitForResponse(
    (r) => r.url().includes('/v1/reportes/mes?') && r.request().method() === 'GET',
  );
  await irAlMenu(page, 'Reportes');
  const datos = esquemaReporteMes.parse(await (await respuesta).json());

  await expect(titulo(page, actual)).toBeVisible();
  await expect(
    page.getByText(formatearPesos(datos.cobrado.monto), { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(formatearPesos(datos.porCobrar.total), { exact: true }).first(),
  ).toBeVisible();
});

test('tocar una barra cambia el mes; atrás vuelve y recargar lo conserva', async ({ page }) => {
  const [actual, anterior] = ultimosMeses();
  await entrarComoAdmin(page);
  await simularTotales(page);
  await irAlMenu(page, 'Reportes');
  await expect(titulo(page, actual)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mes siguiente' })).toHaveCount(0);

  const barras = page.getByRole('list', { name: 'Cobrado en los últimos seis meses' });
  const montoAnterior = formatearPesos(reporteFicticio(anterior).cobrado.monto);
  await barras
    .getByRole('link', { name: `${nombreDe(anterior)}: ${montoAnterior}`, exact: true })
    .click();
  await expect(page).toHaveURL(`${URL_PANEL}/reportes?mes=${anterior}`);
  await expect(titulo(page, anterior)).toBeVisible();
  await expect(selector(page)).toHaveValue(anterior);
  await expect(page.getByText(montoAnterior, { exact: true }).first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(`${URL_PANEL}/reportes`);
  await expect(titulo(page, actual)).toBeVisible();

  await page.getByRole('link', { name: 'Mes anterior' }).click();
  await expect(titulo(page, anterior)).toBeVisible();
  await page.reload();
  await expect(titulo(page, anterior)).toBeVisible();
  await expect(selector(page)).toHaveValue(anterior);
});

test('una dirección con un mes que no se ofrece muestra el mes en curso', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  await simularTotales(page);
  for (const mes of ['2019-01', '9999-12', 'hola']) {
    await page.goto(`/reportes?mes=${mes}`);
    await expect(titulo(page, actual)).toBeVisible();
    await expect(selector(page)).toHaveValue(actual);
  }
});

test('en el mes más antiguo, los meses que no se ofrecen no son enlaces', async ({ page }) => {
  const antiguo = mesesDeInforme(hoyEnChile()).at(-1) ?? '';
  await entrarComoAdmin(page);
  await simularTotales(page);
  await page.goto(`/reportes?mes=${antiguo}`);
  await expect(titulo(page, antiguo)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mes anterior' })).toHaveCount(0);
  const barras = page.getByRole('list', { name: 'Cobrado en los últimos seis meses' });
  await expect(barras.getByRole('listitem')).toHaveCount(6);
  await expect(barras.getByRole('link')).toHaveCount(1);
});

test('con muchos planes se muestran 8 y "Ver todos" trae el resto', async ({ page }) => {
  await entrarComoAdmin(page);
  await simularTotales(page, {
    porPlan: Array.from({ length: 12 }, (_, i) => ({
      plan: `Plan de prueba ${i + 1}`,
      pagos: 1,
      monto: 100_000 - i * 1000,
    })),
  });
  await irAlMenu(page, 'Reportes');
  const planes = page.getByRole('list', { name: 'Cobrado por plan' }).getByRole('listitem');
  await expect(planes).toHaveCount(8);
  await page.getByRole('button', { name: 'Ver todos' }).click();
  await expect(planes).toHaveCount(12);
});

const panelPorPlan = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Ingresos por plan' }) });

test('los ingresos por plan se muestran como cantidades, 8 a la vista y el resto con "Ver todos"', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const { asistencia } = reporteFicticio(ultimosMeses()[0]);
  if (asistencia === null) throw new Error('Falta la asistencia ficticia.');
  // Dos planes pueden llamarse igual: deben salir las dos barras.
  const porPlan = [
    { plan: 'Mensual', ingresos: 1147 },
    { plan: 'Mensual', ingresos: 900 },
    ...Array.from({ length: 10 }, (_, i) => ({
      plan: `Plan de prueba ${i + 1}`,
      ingresos: 100 - i,
    })),
  ];
  await simularTotales(page, { asistencia: { ...asistencia, porPlan } });
  await irAlMenu(page, 'Reportes');
  const barras = page.getByRole('list', { name: 'Ingresos por plan' }).getByRole('listitem');
  await expect(barras).toHaveCount(8);
  await expect(barras.nth(0)).toHaveText('Mensual1.147');
  await expect(barras.nth(1)).toHaveText('Mensual900');
  await panelPorPlan(page).getByRole('button', { name: 'Ver todos' }).click();
  await expect(barras).toHaveCount(12);
});

test('un mes sin ingresos lo dice también en los ingresos por plan', async ({ page }) => {
  await entrarComoAdmin(page);
  const { asistencia } = reporteFicticio(ultimosMeses()[0]);
  if (asistencia === null) throw new Error('Falta la asistencia ficticia.');
  await simularTotales(page, {
    asistencia: { ...asistencia, ingresos: 0, promedioPorDia: 0, porPlan: [] },
  });
  await irAlMenu(page, 'Reportes');
  await expect(panelPorPlan(page).getByText('Sin ingresos en el mes')).toBeVisible();
});

test('un mes sin pagos lo dice con texto', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  await simularTotales(page, {
    cobrado: { monto: 0, pagos: 0, anulados: 0, anterior: 0, variacion: null },
    porMes: seisMeses(actual).map((mes) => ({ mes, monto: 0 })),
    porMedio: [],
    porPlan: [],
  });
  await irAlMenu(page, 'Reportes');
  await expect(page.getByText('Sin pagos en el mes')).toHaveCount(2);
  await expect(page.getByText(/^Sin cobros /)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Cobrado en los últimos seis meses' })).toHaveCount(
    0,
  );
});

test('sin registro de asistencia no aparecen sus piezas', async ({ page }) => {
  await entrarComoAdmin(page);
  await simularTotales(page, { asistencia: null });
  await irAlMenu(page, 'Reportes');
  await expect(page.getByRole('heading', { name: 'Cómo está hoy' })).toBeVisible();
  for (const texto of [
    'Ingresos al gimnasio',
    'A qué hora vienen',
    'Qué días vienen',
    'Ingresos por plan',
    'Dejaron de venir',
  ]) {
    await expect(page.getByText(texto, { exact: true })).toHaveCount(0);
  }
});

test('si los totales fallan se puede reintentar', async ({ page }) => {
  const [actual] = ultimosMeses();
  await entrarComoAdmin(page);
  await page.route(TOTALES, (ruta) =>
    ruta.request().method() === 'OPTIONS' ? ruta.fallback() : responderError(ruta),
  );
  await irAlMenu(page, 'Reportes');
  await expect(page.getByText('Mensaje de la API')).toBeVisible();
  await expect(selector(page)).toBeVisible();

  await page.unroute(TOTALES);
  await simularTotales(page);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(titulo(page, actual)).toBeVisible();
});

test('la página no se sale de una pantalla de 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await entrarComoAdmin(page);
  const largo = 'Plan'.repeat(20);
  const { asistencia } = reporteFicticio(ultimosMeses()[0]);
  if (asistencia === null) throw new Error('Falta la asistencia ficticia.');
  const planDeIngresos = 'PlanIngreso'.padEnd(40, 'X');
  await simularTotales(page, {
    asistencia: { ...asistencia, porPlan: [{ plan: planDeIngresos, ingresos: 12_345 }] },
    porPlan: [{ plan: largo, pagos: 1, monto: 12_345_000 }],
    porCobrar: { socios: 120, total: 12_345_000 },
  });
  await irAlMenu(page, 'Reportes');
  await expect(page.getByText(largo)).toBeVisible();
  await expect(page.getByText(planDeIngresos)).toBeVisible();
  await expect(boton(page)).toBeVisible();
  await sinDesborde(page);
});
