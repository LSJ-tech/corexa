import { randomInt } from 'node:crypto';
import {
  calcularDigitoVerificador,
  formatearFecha,
  formatearRut,
  hoyEnChile,
  sumarDias,
} from '@corexa/shared';
import { expect, test } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { entrarComoAdmin, irAlMenu } from './datos';

/**
 * Importar socios sin RUT y completarlo desde el panel (diseño 2026-12-06). Corre en escritorio y
 * en celular contra la misma base: los datos cambian cada vez.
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

const rutDe = (cuerpo: number) =>
  formatearRut(`${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`);

test('el admin importa socios sin RUT y los va completando', async ({ page }) => {
  const sufijo = String(randomInt(100_000, 1_000_000));
  const apellido = `Pendiente${sufijo}`;
  const base = randomInt(20_000_000, 29_000_000);
  const rutDeGina = rutDe(base);
  const rutDeEma = rutDe(base + 1);
  const vence = formatearFecha(sumarDias(hoyEnChile(), 20));
  const fila = (rut: string, nombre: string) => [
    rut,
    nombre,
    apellido,
    '9 4321 8765',
    '',
    'Mensual',
    vence,
    '',
    '',
  ];
  const archivo = await writeXlsxFile(
    [ENCABEZADOS, fila('', 'Ema'), fila('', 'Fabio'), fila(rutDeGina, 'Gina')].map((celdas) =>
      celdas.map((value) => ({ value })),
    ),
  ).toBuffer();

  const filaDe = (nombre: string) =>
    page.getByRole('listitem').filter({ hasText: `${nombre} ${apellido}` });
  const dialogo = page.getByRole('dialog', { name: 'Completar RUT' });

  await entrarComoAdmin(page);

  await test.step('la vista previa dice cuántos quedarán sin RUT', async () => {
    await irAlMenu(page, 'Importar socios');
    await expect(page.getByText(/El RUT es opcional/)).toBeVisible();
    await page
      .getByLabel('Archivo Excel')
      .setInputFiles({ name: `socios-${sufijo}.xlsx`, mimeType: TIPO_XLSX, buffer: archivo });
    await page.getByRole('button', { name: 'Revisar archivo' }).click();

    await expect(page.getByRole('heading', { name: 'Se importarán (3)' })).toBeVisible();
    await expect(page.getByText('2 quedarán con RUT pendiente.')).toBeVisible();
    await expect(page.getByText(`Ema ${apellido} · RUT pendiente`)).toBeVisible();
    await page.getByRole('button', { name: 'Importar 3 socios' }).click();
    await expect(page.getByRole('heading', { name: 'Se importaron 3 socios' })).toBeVisible();
  });

  await test.step('el filtro Sin RUT muestra los que faltan', async () => {
    await page.getByRole('main').getByRole('link', { name: 'Ver socios' }).click();
    await page.getByLabel('Buscar').fill(apellido);
    // La búsqueda espera a que se deje de escribir; si llega tarde, recarga la lista y cierra
    // el diálogo que esté abierto.
    await expect(page.getByText('3 socios', { exact: true })).toBeVisible();
    await expect(filaDe('Ema').getByText('RUT pendiente')).toBeVisible();
    await expect(filaDe('Gina').getByText(rutDeGina)).toBeVisible();

    await page.getByLabel('RUT', { exact: true }).selectOption({ label: 'Sin RUT' });
    await expect(page.getByText('2 socios sin RUT')).toBeVisible();
    await expect(filaDe('Gina')).toHaveCount(0);
  });

  await test.step('completar el RUT desde la lista', async () => {
    await filaDe('Ema').getByRole('button', { name: 'Completar RUT' }).click();
    const campo = dialogo.getByLabel('RUT');
    const guardar = dialogo.getByRole('button', { name: 'Guardar RUT' });

    await campo.fill(rutDeGina);
    await guardar.click();
    await expect(dialogo.getByRole('alert')).toContainText(
      'Ya existe un socio con ese RUT en este gimnasio.',
    );

    await campo.fill(rutDeEma);
    await guardar.click();
    await expect(dialogo).toBeHidden();
    await expect(page.getByText('1 socio sin RUT')).toBeVisible();
    await expect(filaDe('Ema')).toHaveCount(0);
  });

  await test.step('la ficha del que sigue pendiente lo avisa y se edita sin RUT', async () => {
    await page.getByRole('link', { name: `Fabio ${apellido}` }).click();
    await expect(page.getByText('Falta el RUT de este socio')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Completar RUT' })).toBeVisible();

    await page.getByRole('button', { name: 'Editar datos' }).click();
    await expect(page.getByLabel('RUT')).toHaveCount(0);
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Cambios guardados.')).toBeVisible();
    await expect(page.getByText('Falta el RUT de este socio')).toBeVisible();
  });

  await test.step('eliminar sus datos escribiendo el nombre', async () => {
    await page.getByRole('button', { name: 'Eliminar datos del socio' }).click();
    const eliminar = page.getByRole('dialog', { name: '¿Eliminar los datos de este socio?' });
    const confirmar = eliminar.getByRole('button', { name: 'Eliminar datos', exact: true });
    const nombre = eliminar.getByLabel('Para confirmar, escribe el nombre y apellido del socio');

    await nombre.fill('Fabio');
    await expect(confirmar).toBeDisabled();
    await nombre.fill(`fabio  ${apellido.toUpperCase()}`);
    await confirmar.click();

    await expect(page).toHaveURL(/\/socios$/);
    await expect(page.getByText('Datos eliminados.')).toBeVisible();
  });
});
