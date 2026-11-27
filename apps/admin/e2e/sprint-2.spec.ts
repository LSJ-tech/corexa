import { randomInt } from 'node:crypto';
import {
  calcularDigitoVerificador,
  formatearFecha,
  formatearRut,
  hoyEnChile,
  sumarDias,
} from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { entrarComoAdmin } from './datos';

/** Corre en escritorio y en celular, contra la misma base: los datos cambian cada vez. */

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** La etiqueta de estado antepone un ícono decorativo al texto. */
const ETIQUETA_VENCIDO = /Vencido$/;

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

/** Tres RUT ficticios válidos y distintos entre sí, al azar en cada ejecución. */
function rutsAlAzar(): [string, string, string] {
  const base = randomInt(30_000_000, 39_000_000);
  const rut = (cuerpo: number) =>
    formatearRut(`${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`);
  return [rut(base), rut(base + 1), rut(base + 2)];
}

function planilla(filas: string[][]): Promise<Buffer> {
  return writeXlsxFile(
    [ENCABEZADOS, ...filas].map((fila) => fila.map((value) => ({ value }))),
  ).toBuffer();
}

/** En celular el menú está cerrado: primero se abre. */
async function irAlMenu(page: Page, enlace: string): Promise<void> {
  const abrir = page.getByRole('button', { name: 'Abrir menú' });
  if (await abrir.isVisible()) await abrir.click();
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: enlace, exact: true })
    .click();
}

/** El valor que la ficha muestra bajo una etiqueta. */
function dato(page: Page, etiqueta: string) {
  return page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');
}

test('el admin importa socios desde Excel, registra un pago y lo anula', async ({ page }) => {
  const hoy = hoyEnChile();
  const vencimientoAnterior = formatearFecha(sumarDias(hoy, -2));
  const vencimientoVigente = formatearFecha(sumarDias(hoy, 20));
  // El plan "Mensual" del seed dura 30 días; estando vencido, cuenta desde hoy.
  const vencimientoNuevo = formatearFecha(sumarDias(hoy, 30));
  const sufijo = String(randomInt(100_000, 1_000_000));
  const [rutVencida, rutVigente, rutConError] = rutsAlAzar();
  const vencida = `Berta Vencida${sufijo}`;
  const vigente = `Carlos Vigente${sufijo}`;

  const fila = (rut: string, nombre: string, plan: string, vence: string, whatsapp: string) => {
    const [pila = '', apellido = ''] = nombre.split(' ');
    return [rut, pila, apellido, '9 4321 8765', '', plan, vence, whatsapp, ''];
  };
  const archivo = await planilla([
    fila(rutVencida, vencida, 'Mensual', vencimientoAnterior, 'Sí'),
    fila(rutVigente, vigente, 'Mensual', vencimientoVigente, 'No'),
    fila(rutConError, `Diana Error${sufijo}`, 'Plan inexistente', vencimientoVigente, 'No'),
  ]);

  await entrarComoAdmin(page);

  await test.step('vista previa', async () => {
    await irAlMenu(page, 'Importar socios');
    await page
      .getByLabel('Archivo Excel')
      .setInputFiles({ name: `socios-${sufijo}.xlsx`, mimeType: TIPO_XLSX, buffer: archivo });
    await page.getByRole('button', { name: 'Revisar archivo' }).click();

    await expect(page.getByRole('heading', { name: 'Se importarán (2)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Con errores (1)' })).toBeVisible();
    await expect(page.getByText('No hay un plan activo con ese nombre.')).toBeVisible();
    await expect(page.getByText(vencida)).toBeVisible();
  });

  await test.step('confirmar y encontrar los socios', async () => {
    // Al confirmar viajan los conteos mostrados, para que la API no guarde otra cosa.
    const confirmacion = page.waitForRequest(
      /\/v1\/importaciones\?validas=2&errores=1&existentes=0$/,
    );
    await page
      .getByRole('button', { name: 'Importar 2 socios (1 fila con error no se importará)' })
      .click();
    await confirmacion;
    await expect(page.getByRole('heading', { name: 'Se importaron 2 socios' })).toBeFocused();

    await page.getByRole('main').getByRole('link', { name: 'Ver socios' }).click();
    await page.getByLabel('Buscar').fill(rutVigente);
    await expect(page.getByRole('link', { name: new RegExp(vigente) })).toBeVisible();
    await page.getByLabel('Buscar').fill(rutConError);
    await expect(page.getByText('No encontramos socios con esos filtros')).toBeVisible();
    await page.getByLabel('Buscar').fill(rutVencida);
    await page.getByRole('link', { name: new RegExp(vencida) }).click();

    await expect(page.getByRole('heading', { name: vencida })).toBeVisible();
    await expect(page.getByText(ETIQUETA_VENCIDO)).toBeVisible();
    await expect(dato(page, 'Vencimiento')).toHaveText(vencimientoAnterior);
    await expect(page.getByRole('link', { name: /Enviar por WhatsApp/ })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/56943218765\?text=/,
    );
  });

  await test.step('registrar el pago, sin que se pueda enviar dos veces', async () => {
    // El registro se retiene para probar el diálogo mientras está en curso.
    const envio = Promise.withResolvers<undefined>();
    let envios = 0;
    await page.route(/\/v1\/socios\/[^/]+\/pagos$/, async (ruta) => {
      if (ruta.request().method() === 'POST') {
        envios += 1;
        await envio.promise;
      }
      await ruta.continue();
    });

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Registrar pago' });
    await expect(dialogo.getByLabel('Monto')).toHaveValue('$25.000');
    await expect(dialogo.getByText(`Nuevo vencimiento: ${vencimientoNuevo}`)).toBeVisible();

    const confirmar = dialogo.getByRole('button', { name: 'Confirmar pago' });
    await confirmar.click();
    await expect(confirmar).toBeDisabled();
    await dialogo.getByLabel('Monto').press('Enter');
    // El navegador puede forzar el cierre con un segundo Escape: el diálogo sigue abierto.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(dialogo).toBeVisible();
    await expect(confirmar).toBeDisabled();

    envio.resolve(undefined);
    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Vencimiento')).toHaveText(vencimientoNuevo);
    await expect(page.getByText(/Al día$/)).toBeVisible();
    await expect(page.getByRole('link', { name: /Enviar por WhatsApp/ })).toBeHidden();
    await expect(
      page.getByText(`Vencimiento: ${vencimientoAnterior} → ${vencimientoNuevo}`),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Anular el pago/ })).toHaveCount(1);
    expect(envios).toBe(1);
  });

  await test.step('avisar si ya hay un pago con la misma fecha', async () => {
    const aviso = `Ya hay un pago de $25.000 con fecha ${formatearFecha(hoy)}.`;
    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Registrar pago' });
    const confirmar = dialogo.getByRole('button', { name: 'Confirmar pago' });
    const deTodosModos = dialogo.getByRole('button', { name: 'Registrar de todos modos' });

    await confirmar.click();
    await expect(dialogo.getByRole('alert')).toContainText(aviso);
    await expect(deTodosModos).toBeVisible();
    await expect(confirmar).toBeDisabled();

    // Cambiar un dato anula la confirmación.
    await dialogo.getByLabel('Referencia (opcional)').fill('Segundo pago');
    await expect(deTodosModos).toBeHidden();
    await expect(dialogo.getByRole('alert')).toBeHidden();

    await confirmar.click();
    await deTodosModos.click();
    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(sumarDias(hoy, 60)));

    // Se anula este segundo pago para seguir con el primero.
    await page.getByRole('button', { name: /^Anular el pago/ }).click();
    const anulacion = page.getByRole('dialog', { name: '¿Anular este pago?' });
    await anulacion.getByLabel('Motivo de la anulación').fill('Era un pago repetido');
    await anulacion.getByRole('button', { name: 'Anular pago' }).click();
    await expect(anulacion).toBeHidden();
    await expect(dato(page, 'Vencimiento')).toHaveText(vencimientoNuevo);
  });

  await test.step('anular el pago y recuperar el vencimiento anterior', async () => {
    await page.getByRole('button', { name: /^Anular el pago/ }).click();
    const dialogo = page.getByRole('dialog', { name: '¿Anular este pago?' });
    await expect(
      dialogo.getByText(`El vencimiento volverá al ${vencimientoAnterior}`),
    ).toBeVisible();
    await dialogo.getByLabel('Motivo de la anulación').fill('Pago registrado por error');
    await dialogo.getByRole('button', { name: 'Anular pago' }).click();

    await expect(dialogo).toBeHidden();
    await expect(dato(page, 'Vencimiento')).toHaveText(vencimientoAnterior);
    await expect(page.getByText(ETIQUETA_VENCIDO)).toBeVisible();
    await expect(page.getByText('Anulado: Pago registrado por error')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Anular el pago/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Historial de pagos' })).toBeFocused();
  });
});
