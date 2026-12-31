import {
  diaDe,
  formatearFecha,
  hoyEnChile,
  periodosAdeudados,
  sumarDias,
  sumarMesesConDia,
} from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { atrasarMembresia } from './atrasar-membresia';
import { abrirCobro, entrarComoAdmin, irAlMenu, rutUnico, telefonoUnico } from './datos';

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

test('un moroso con varios meses atrasados los paga en orden desde la ficha', async ({ page }) => {
  const sufijo = String(Date.now()).slice(-6);
  const nombre = `Mensual Atrasado ${sufijo}`;
  const rut = rutUnico();

  await entrarComoAdmin(page);
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill('25000');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nombre })).toBeVisible();

  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rut);
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Julia');
  await page.getByLabel('Apellido').fill(`Atrasada${sufijo}`);
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${nombre} · $25.000 · 1 mes` });
  // Estos flujos parten con el periodo ya pagado y sin pagos registrados.
  await page.getByLabel('El socio paga ahora').uncheck();
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(page.getByRole('heading', { name: `Julia Atrasada${sufijo}` })).toBeVisible();

  // Venció hace 100 días: debe 4 meses con el día de pago de ese vencimiento.
  const hoy = hoyEnChile();
  const vencimiento = sumarDias(hoy, -100);
  const diaPago = diaDe(vencimiento);
  const plan = { duracionDias: 30, duracionMeses: 1 };
  const meses = periodosAdeudados({ vencimiento, hoy, plan, diaPago });
  expect(meses).toBeGreaterThanOrEqual(3);
  await atrasarMembresia(rut, vencimiento);
  await page.reload();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vencimiento));

  const { cobro } = await abrirCobro(page);
  await expect(
    page.getByText(`Debe ${meses} meses: $${(meses * 25_000).toLocaleString('es-CL')}`),
  ).toBeVisible();
  await expect(cobro.getByLabel('Meses que paga')).toHaveValue(String(meses));
  await expect(cobro.getByLabel('Monto')).toHaveValue(
    `$${(meses * 25_000).toLocaleString('es-CL')}`,
  );

  // Paga solo un mes: queda atrasado por el resto, contando desde su vencimiento.
  const unMes = sumarMesesConDia(vencimiento, 1, diaPago);
  await cobro.getByLabel('Meses que paga').selectOption('1');
  await expect(cobro.getByLabel('Monto')).toHaveValue('$25.000');
  await expect(cobro.getByText(`Nuevo vencimiento: ${formatearFecha(unMes)}`)).toBeVisible();
  await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
  await expect(page.getByText(/^Pago registrado\./)).toBeVisible();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(unMes));
  const quedan = periodosAdeudados({ vencimiento: unMes, hoy, plan, diaPago });
  expect(quedan).toBe(meses - 1);

  // Paga todo lo que queda: queda al día, no solo con un mes más.
  const { cobro: segundo } = await abrirCobro(page);
  await expect(page.getByText(`Debe ${quedan} meses`)).toBeVisible();
  await expect(segundo.getByLabel('Meses que paga')).toHaveValue(String(quedan));
  const alDia = sumarMesesConDia(unMes, quedan, diaPago);
  await expect(segundo.getByText(`Nuevo vencimiento: ${formatearFecha(alDia)}`)).toBeVisible();
  // Es el segundo pago del día: el panel pide confirmarlo.
  await segundo.getByRole('button', { name: 'Confirmar pago' }).click();
  await segundo.getByRole('button', { name: 'Registrar de todos modos' }).click();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(alDia));
});
