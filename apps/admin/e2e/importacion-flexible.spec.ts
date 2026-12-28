import { randomInt } from 'node:crypto';
import { formatearFecha, hoyEnChile, sumarDias, vencimientoInicial } from '@corexa/shared';
import { expect, test } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { entrarComoAdmin, irAlMenu } from './datos';

/**
 * Importar socios con solo el nombre y darles un plan después (diseño 2026-12-06). Corre en
 * escritorio y en celular contra la misma base: los datos cambian cada vez.
 */

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ENCABEZADOS = [
  'RUT',
  'Nombre',
  'Apellido',
  'Teléfono',
  'Correo',
  'Plan',
  'Fecha de vencimiento',
  'Acepta WhatsApp',
  'Acepta correo',
];

test('el admin importa socios con solo el nombre y luego les da un plan', async ({ page }) => {
  const sufijo = String(randomInt(100_000, 1_000_000));
  const nombres = [`Solo${sufijo}`, `Nombre${sufijo}`];
  const [primero = ''] = nombres;
  const archivo = await writeXlsxFile(
    [ENCABEZADOS, ...nombres.map((nombre) => ['', nombre, '', '', '', '', '', '', ''])].map(
      (celdas) => celdas.map((value) => ({ value })),
    ),
  ).toBuffer();
  const hoy = hoyEnChile();

  await entrarComoAdmin(page);

  await test.step('la vista previa dice qué quedará pendiente', async () => {
    await irAlMenu(page, 'Importar socios');
    await expect(page.getByText(/Solo el nombre es obligatorio/)).toBeVisible();
    await page
      .getByLabel('Archivo Excel')
      .setInputFiles({ name: `socios-${sufijo}.xlsx`, mimeType: TIPO_XLSX, buffer: archivo });
    await page.getByRole('button', { name: 'Revisar archivo' }).click();

    await expect(page.getByRole('heading', { name: 'Se importarán (2)' })).toBeVisible();
    for (const nota of ['sin plan', 'sin teléfono', 'sin apellido']) {
      await expect(page.getByText(`2 quedarán ${nota}.`)).toBeVisible();
    }
    await page.getByRole('button', { name: 'Importar 2 socios' }).click();
    await expect(page.getByRole('heading', { name: 'Se importaron 2 socios' })).toBeVisible();
  });

  await test.step('la ficha dice que no tiene teléfono', async () => {
    await page.getByRole('main').getByRole('link', { name: 'Ver socios' }).click();
    await page.getByLabel('Buscar').fill(primero);
    await expect(page.getByText('1 socio', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: primero }).click();
    await expect(page.getByRole('heading', { level: 1, name: primero })).toBeVisible();
    await expect(page.getByText('Sin teléfono')).toBeVisible();
  });

  await test.step('al asignar un plan se ve el vencimiento y la deuda antes de guardar', async () => {
    await page.getByRole('button', { name: 'Asignar plan' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Asignar plan' });
    const mensual = dialogo.getByLabel('Plan', { exact: true });
    const opcion = await mensual.locator('option', { hasText: 'Mensual' }).first().textContent();
    await mensual.selectOption({ label: opcion?.trim() ?? '' });
    const inicio = dialogo.getByLabel('Inicio del periodo pagado');

    await inicio.fill(sumarDias(hoy, -100));
    await expect(dialogo.getByText(/Quedará vencido y deberá \$/)).toBeVisible();

    await inicio.fill(hoy);
    // El seed trae "Mensual" por días, pero otra prueba puede haberlo pasado a meses.
    const porMeses = opcion?.includes('1 mes') === true;
    const vence = vencimientoInicial(hoy, { duracionDias: 30, duracionMeses: porMeses ? 1 : null });
    await expect(dialogo.getByText(`Vence el ${formatearFecha(vence)}.`)).toBeVisible();
    await expect(dialogo.getByText(/Quedará vencido/)).toHaveCount(0);

    await dialogo.getByRole('button', { name: 'Guardar plan' }).click();
    await expect(dialogo).toBeHidden();
    await expect(page.getByText('Este socio no tiene una membresía vigente.')).toHaveCount(0);
  });
});
