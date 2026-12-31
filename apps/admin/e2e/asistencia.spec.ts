import {
  esquemaCodigoSocio,
  esquemaReporteAsistencia,
  MENSAJES_INGRESO,
  type ReporteAsistencia,
} from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { URL_PANEL } from '../playwright.config';
import { fijarBloqueo, socioDelEstado } from './bloqueo';
import { escribirVideo, OPCIONES_CAMARA } from './camara';
import { entrarComoAdmin, irAlMenu, sinDesborde } from './datos';

test.use(OPCIONES_CAMARA);

const captura = async (page: Page, nombre: string) => {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${nombre}.png`, fullPage: true });
};

/** Deja este navegador como tablet de entrada: la sesión del panel se cierra. */
async function activarTablet(page: Page): Promise<void> {
  await irAlMenu(page, 'Asistencia');
  await page.getByRole('link', { name: 'Tablets y códigos' }).click();
  await page.getByRole('button', { name: 'Activar en este equipo' }).click();
  await captura(page, 'a-tablets');
  await page.getByRole('button', { name: 'Activar y cerrar mi sesión' }).click();
  await expect(page).toHaveURL(/\/tablet$/);
}

test('activar la tablet, leer el QR de un socio y verlo en el panel', async ({ page }) => {
  await entrarComoAdmin(page);
  await irAlMenu(page, 'Socios');
  const codigo = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await page.getByRole('link', { name: /Francisca Araya/ }).click();
  const { contenido, nombre, apellido } = esquemaCodigoSocio.parse(await (await codigo).json());
  await expect(page.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  await captura(page, 'a-ficha');
  await page.getByRole('link', { name: 'Imprimir tarjeta' }).click();
  await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  await captura(page, 'a-tarjeta');
  escribirVideo(contenido);

  await activarTablet(page);
  await expect(page.getByRole('status')).toContainText('¡Te damos la bienvenida, Francisca!', {
    timeout: 30_000,
  });
  await expect(page.getByText(apellido)).toHaveCount(0);
  await captura(page, 'a-tablet');

  await entrarComoAdmin(page);
  // Al menos una (la de esta tablet): otros tests del día también marcan asistencia y este puede
  // correr después de ellos, porque Playwright agrupa los tests por las opciones del navegador.
  await expect(page.getByRole('link', { name: /Asistencias de hoy/ })).toContainText(
    /Asistencias de hoy:?\s*[1-9]\d*/,
  );
  await captura(page, 'a-dashboard');
  await irAlMenu(page, 'Asistencia');
  await expect(page.getByRole('link', { name: new RegExp(`${nombre} ${apellido}`) })).toContainText(
    'Tablet',
  );
  await captura(page, 'a-hoy');
  await page
    .getByRole('navigation', { name: 'Vistas de asistencia' })
    .getByRole('link', { name: 'Reportes' })
    .click();
  await expect(page.getByRole('heading', { name: 'Ingresos por día' })).toBeVisible();
  await captura(page, 'a-reportes');
  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  expect((await descarga).suggestedFilename()).toContain('asistencia-');
});

test('con el bloqueo encendido, la tablet rechaza a quien debe sin decir quién es', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const { fila } = await socioDelEstado(page, /Morosos/, 'Moroso');
  const codigo = page.waitForResponse((r) => r.url().endsWith('/codigo'));
  await fila.getByRole('link').first().click();
  const { contenido, nombre, apellido } = esquemaCodigoSocio.parse(await (await codigo).json());
  escribirVideo(contenido);

  await fijarBloqueo(page, true);
  try {
    await activarTablet(page);
    const pantalla = page.getByRole('status');
    await expect(pantalla).toHaveText(MENSAJES_INGRESO.tabletNoHabilitado, { timeout: 30_000 });
    await captura(page, 'a-tablet-rechazo');
    await expect(page.getByText(nombre)).toHaveCount(0);
    await expect(page.getByText(apellido)).toHaveCount(0);
  } finally {
    // La tablet cerró la sesión: hay que volver a entrar para apagar el bloqueo.
    await entrarComoAdmin(page);
    await fijarBloqueo(page, false);
  }
});

/** Nombres de 40 caracteres, el peor caso para el ancho del celular. */
const PLAN_LIBRE = 'Plan Libre Musculación y Clases'.padEnd(40, 'X');
const PLAN_TARDE = 'PlanTarde'.padEnd(40, 'X');

const fila = (
  plan: string,
  ingresos: number,
  personas: number,
  visitasPorPersona: number,
  noVinieron: number | null,
): ReporteAsistencia['porPlan'][number] => ({
  planId: noVinieron === null ? null : plan,
  plan,
  ingresos,
  personas,
  visitasPorPersona,
  noVinieron,
});

const CON_INGRESOS = [
  fila(PLAN_LIBRE, 1147, 300, 3.8, 2),
  fila(PLAN_TARDE, 40, 16, 2.5, 0),
  fila('Pase diario', 0, 0, 0, 5),
  fila('Sin plan', 3, 2, 1.5, null),
];
const SIN_INGRESOS = [fila('Pase diario', 0, 0, 0, 5), fila(PLAN_LIBRE, 0, 0, 0, 302)];

/**
 * Responde el reporte sin llegar a la API, para no depender del día ni de lo que otras pruebas
 * registraron. Las fechas de 2019 son el rango sin ingresos.
 */
async function simularReporte(page: Page): Promise<void> {
  await page.route('**/v1/asistencia/reportes?*', (ruta) => {
    if (ruta.request().method() === 'OPTIONS') return ruta.fallback();
    const consulta = new URL(ruta.request().url()).searchParams;
    const desde = consulta.get('desde') ?? '';
    return ruta.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: esquemaReporteAsistencia.parse({
        desde,
        hasta: consulta.get('hasta'),
        porDia: [],
        porHora: [],
        frecuencia: { promedio: 0, socios: [] },
        sinVenir: [],
        conAlerta: [],
        porPlan: desde.startsWith('2019') ? SIN_INGRESOS : CON_INGRESOS,
      }),
    });
  });
}

async function abrirReporteSimulado(page: Page): Promise<void> {
  await entrarComoAdmin(page);
  await simularReporte(page);
  await irAlMenu(page, 'Asistencia');
  await page
    .getByRole('navigation', { name: 'Vistas de asistencia' })
    .getByRole('link', { name: 'Reportes' })
    .click();
}

const panelPorPlan = (page: Page) =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Asistencia por plan' }) });

const NOTA_NO_VINIERON =
  '"No vinieron" son los socios activos que hoy tienen ese plan y no entraron en estas fechas.';

test('la asistencia por plan se ve en una tabla, también en un rango sin ingresos', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await abrirReporteSimulado(page);
  const tabla = page.getByRole('table', { name: 'Asistencia por plan' });
  await expect(tabla.getByRole('columnheader')).toHaveText([
    'Plan',
    'Ingresos',
    'Personas',
    'Visitas por persona',
    'No vinieron',
  ]);
  const celdas = (n: number) => tabla.getByRole('row').nth(n).locator('th, td');
  await expect(tabla.getByRole('row')).toHaveCount(5);
  await expect(celdas(1)).toHaveText([PLAN_LIBRE, '1.147', '300', '3,8', '2']);
  await expect(celdas(2)).toHaveText([PLAN_TARDE, '40', '16', '2,5', '0']);
  await expect(celdas(3)).toHaveText(['Pase diario', '0', '0', '0', '5']);
  await expect(celdas(4)).toHaveText(['Sin plan', '3', '2', '1,5', '–No aplica']);
  await expect(panelPorPlan(page).getByText(NOTA_NO_VINIERON)).toBeVisible();
  await expect(panelPorPlan(page).getByText('Sin ingresos en estas fechas.')).toHaveCount(0);
  // En el computador no se ven además las tarjetas del celular.
  await expect(page.getByRole('list', { name: 'Asistencia por plan' })).toHaveCount(0);
  await sinDesborde(page);
  await captura(page, 'a-por-plan-1280');

  await page.getByLabel('Desde').fill('2019-01-01');
  await page.getByLabel('Hasta').fill('2019-01-31');
  await expect(panelPorPlan(page).getByText('Sin ingresos en estas fechas.')).toBeVisible();
  await expect(tabla.getByRole('row')).toHaveCount(3);
  await expect(celdas(1)).toHaveText(['Pase diario', '0', '0', '0', '5']);
  await expect(celdas(2)).toHaveText([PLAN_LIBRE, '0', '0', '0', '302']);
});

test('la asistencia por plan en el celular es una tarjeta por plan, sin desborde', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await abrirReporteSimulado(page);
  const tarjetas = page.getByRole('list', { name: 'Asistencia por plan' }).getByRole('listitem');
  await expect(tarjetas).toHaveCount(4);
  await expect(page.getByRole('table', { name: 'Asistencia por plan' })).toHaveCount(0);
  await expect(tarjetas.nth(0).getByRole('heading')).toHaveText(PLAN_LIBRE);
  await expect(tarjetas.nth(0).locator('dt')).toHaveText([
    'Ingresos',
    'Personas',
    'Visitas por persona',
    'No vinieron',
  ]);
  await expect(tarjetas.nth(0).locator('dd')).toHaveText(['1.147', '300', '3,8', '2']);
  await expect(tarjetas.nth(3).getByRole('heading')).toHaveText('Sin plan');
  await expect(tarjetas.nth(3).locator('dd')).toHaveText(['3', '2', '1,5', '–No aplica']);
  await expect(panelPorPlan(page).getByText(NOTA_NO_VINIERON)).toBeVisible();
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await sinDesborde(page);
    await captura(page, `a-por-plan-${String(width)}`);
  }
});
