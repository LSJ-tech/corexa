import {
  diaDe,
  diferenciaEnDias,
  formatearFecha,
  formatearRut,
  hoyEnChile,
  sumarDias,
  sumarMesesConDia,
  type FechaISO,
} from '@corexa/shared';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { atrasarMembresia } from './atrasar-membresia';
import {
  abrirCobro,
  capturaEnDosAnchos,
  entrarComoAdmin,
  irAlMenu,
  rutUnico,
  telefonoUnico,
} from './datos';
import { entrenadorConSesion, usuarioConSesion } from './entrenador';

/**
 * Congelar a quien debe y cambiar el vencimiento desde la ficha (diseño 2026-12-30). Cada prueba
 * crea su plan y su socia, con fechas contadas desde hoy.
 */

const NO_COBRAR = 'Ya volvió, o vuelve pronto: no cobrar meses que no vino';
const DEJAR_CONGELADA = 'Todavía no vuelve: dejarla congelada desde';
const AVISO_PEDIDO = 'Pedimos la aprobación al administrador.';
const OTRA_FECHA =
  'El vencimiento cambió mientras mirabas esta página. Recárgala y revisa antes de guardar.';

const corta = (f: FechaISO) => formatearFecha(f).slice(0, 5);
const unMesDespues = (f: FechaISO, meses = 1) => sumarMesesConDia(f, meses, diaDe(f));

/** El valor que la ficha muestra bajo una etiqueta. */
const dato = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');

/** El encabezado de la ficha, donde va el estado de cobranza. */
const encabezado = (page: Page) =>
  page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) });

const cambios = (page: Page) =>
  page.getByRole('list', { name: 'Cambios de vencimiento' }).getByRole('listitem');

interface Socia {
  apellido: string;
  nombreCompleto: string;
  rut: string;
  url: string;
}

async function crearPlan(page: Page, nombre: string, dias?: number): Promise<void> {
  await irAlMenu(page, 'Planes');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Nombre').fill(nombre);
  await dialogo.getByLabel('Precio').fill('30000');
  if (dias !== undefined) {
    await dialogo.getByLabel('Se mide en').selectOption('dias');
    await dialogo.getByLabel('Duración (días)').fill(String(dias));
  }
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: nombre })).toBeVisible();
}

/** Una socia con su propio plan de $30.000, sin pagos; deja la página en su ficha. */
async function crearSocia(page: Page, dias?: number): Promise<Socia> {
  const sufijo = String(Date.now()).slice(-7);
  const plan = `Plan Vencimientos ${sufijo}`;
  const apellido = `Prueba${sufijo}`;
  const rut = rutUnico();
  await crearPlan(page, plan, dias);
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: 'Nuevo socio' }).click();
  await page.getByRole('textbox', { name: 'RUT' }).fill(rut);
  await page.getByLabel('Teléfono').fill(telefonoUnico());
  await page.getByLabel('Nombre', { exact: true }).fill('Diciembre');
  await page.getByLabel('Apellido').fill(apellido);
  const duracion = dias === undefined ? '1 mes' : `${String(dias)} días`;
  await page
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $30.000 · ${duracion}` });
  await page.getByLabel('El socio paga ahora').uncheck();
  await page.getByRole('button', { name: 'Registrar socio' }).click();
  const nombreCompleto = `Diciembre ${apellido}`;
  await expect(page.getByRole('heading', { name: nombreCompleto })).toBeVisible();
  return { apellido, nombreCompleto, rut: formatearRut(rut), url: page.url() };
}

/** Deja el vencimiento a `dias` de hoy (negativo: ya venció) y recarga la ficha. */
async function moverVencimiento(page: Page, socia: Socia, dias: number): Promise<FechaISO> {
  const vencimiento = sumarDias(hoyEnChile(), dias);
  await atrasarMembresia(socia.rut, vencimiento);
  await page.reload();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(vencimiento));
  return vencimiento;
}

async function abrirCongelar(page: Page, socia: Socia, boton: string): Promise<Locator> {
  await page.getByRole('button', { name: boton, exact: true }).click();
  return page.getByRole('dialog', {
    name: `Congelar la membresía de ${socia.nombreCompleto}`,
  });
}

/** El staff, en su propia sesión y ya en la ficha de la socia. */
async function staffEnLaFicha(admin: Page, browser: Browser, socia: Socia): Promise<Page> {
  const staff = await usuarioConSesion(admin, browser, 'staff', 'Recepción de Prueba');
  await staff.goto(socia.url);
  await expect(staff.getByRole('heading', { name: socia.nombreCompleto })).toBeVisible();
  return staff;
}

test('la socia de diciembre: el staff pide, el administrador aprueba y sale de Morosos', async ({
  page,
  browser,
}) => {
  const motivo = `Avisó que en diciembre no vendría ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  // Con un pago anotado, para comprobar que el staff no tiene que pedir su anulación.
  const { cobro, enVentana } = await abrirCobro(page);
  await cobro.getByRole('button', { name: 'Confirmar pago' }).click();
  if (enVentana) await expect(cobro).toBeHidden();
  await expect(page.getByRole('button', { name: /^Anular el pago del/ })).toHaveCount(1);
  const vencimiento = await moverVencimiento(page, socia, -20);
  const hasta = unMesDespues(vencimiento);

  const staff = await staffEnLaFicha(page, browser, socia);
  await expect(encabezado(staff)).toContainText('Moroso');
  await expect(staff.getByRole('button', { name: 'Pedir cambiar vencimiento' })).toBeVisible();
  await expect(staff.getByRole('button', { name: /^Anular el pago del/ })).toHaveCount(1);
  await expect(staff.getByRole('button', { name: /^Pedir la anulación/ })).toHaveCount(0);
  const ventana = await abrirCongelar(staff, socia, 'Pedir congelar');
  await expect(ventana).toContainText(
    `Venció el ${formatearFecha(vencimiento)} · debe 1 mes: $30.000`,
  );
  await expect(ventana.getByRole('radio', { name: NO_COBRAR })).toBeChecked();
  await expect(
    ventana.getByRole('checkbox', { name: `${corta(vencimiento)} al ${corta(hasta)}` }),
  ).toBeChecked();
  await ventana.getByLabel('Motivo').fill(motivo);
  await expect(ventana).toContainText(
    new RegExp(
      `Quedará: vence el ${formatearFecha(hasta)} · (al día|por vencer) · no debe meses atrasados`,
    ),
  );
  await capturaEnDosAnchos(staff, 'ventana-congelar-con-deuda');
  await ventana.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(ventana).toBeHidden();
  await expect(staff.getByText(AVISO_PEDIDO)).toBeVisible();
  const pendiente = `Esperando aprobación: no cobrar del ${corta(vencimiento)} al ${corta(hasta)}`;
  await expect(staff.getByText(pendiente)).toBeVisible();
  await expect(encabezado(staff)).toContainText('Moroso');

  // El staff la ve en la bandeja, sin botones para resolverla.
  await irAlMenu(staff, 'Solicitudes');
  const suya = staff.getByRole('listitem').filter({ hasText: motivo });
  await expect(suya).toContainText('La resuelve un administrador.');
  await expect(suya.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  await page.goto('/solicitudes');
  const porAprobar = page.getByRole('listitem').filter({ hasText: motivo });
  await expect(porAprobar).toContainText(
    `No cobrar a ${socia.nombreCompleto} del ${formatearFecha(vencimiento)} al ${formatearFecha(hasta)}`,
  );
  await expect(porAprobar).toContainText(
    `Vence el ${formatearFecha(vencimiento)}; quedará el ${formatearFecha(hasta)} (${String(diferenciaEnDias(hasta, vencimiento))} días más).`,
  );
  await expect(porAprobar).toContainText('De lo que debe hoy, dejaría de cobrar $30.000.');
  await porAprobar.getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByText('Solicitud aprobada.')).toBeVisible();

  await page.goto(socia.url);
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(hasta));
  await expect(encabezado(page)).not.toContainText('Moroso');
  await expect(page.getByText(pendiente)).toHaveCount(0);
  await expect(cambios(page)).toHaveCount(1);
  await expect(cambios(page)).toContainText(
    `No se cobró del ${corta(vencimiento)} al ${corta(hasta)} · ${motivo} · lo pidió Recepción de Prueba, lo aprobó `,
  );
  await capturaEnDosAnchos(page, 'ficha-con-cambio');
  await page.goto(`/socios?estado=moroso&q=${socia.apellido}`);
  await expect(page.getByText('No encontramos socios con esos filtros')).toBeVisible();

  await staff.context().close();
});

test('el administrador no cobra el mes directo, con el aviso de ingresos en esas fechas', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  const vencimiento = await moverVencimiento(page, socia, -20);
  const hasta = unMesDespues(vencimiento);
  await page.getByRole('button', { name: 'Registrar ingreso' }).click();
  await expect(page.getByText('Ingreso registrado.')).toBeVisible();

  const ventana = await abrirCongelar(page, socia, 'Congelar membresía');
  await expect(ventana).toContainText(
    `Registra 1 ingreso entre el ${corta(vencimiento)} y el ${corta(hasta)}.`,
  );
  await ventana.getByLabel('Motivo').fill('Vino solo a avisar');
  await ventana.getByRole('button', { name: 'Congelar', exact: true }).click();
  await expect(ventana).toBeHidden();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(hasta));
  await expect(cambios(page)).toContainText(
    `No se cobró del ${corta(vencimiento)} al ${corta(hasta)} · Vino solo a avisar · lo hizo `,
  );
});

test('dejarla congelada desde una fecha pasada y reactivarla', async ({ page }) => {
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  const vencimiento = await moverVencimiento(page, socia, -20);
  const hoy = hoyEnChile();

  const ventana = await abrirCongelar(page, socia, 'Congelar membresía');
  await ventana.getByRole('radio', { name: DEJAR_CONGELADA }).check();
  await expect(ventana.getByLabel('Congelada desde', { exact: true })).toHaveValue(vencimiento);
  await expect(ventana).toContainText(
    `Quedará: congelada desde el ${formatearFecha(vencimiento)} · no debe meses atrasados`,
  );
  await ventana.getByLabel('Motivo').fill('Sigue de viaje');
  await ventana.getByRole('button', { name: 'Congelar', exact: true }).click();
  await expect(ventana).toBeHidden();
  await expect(page.getByText(`Congelada desde el ${formatearFecha(vencimiento)}`)).toBeVisible();
  await expect(encabezado(page)).not.toContainText('Moroso');
  await expect(page.getByRole('button', { name: 'Cambiar vencimiento' })).toHaveCount(0);

  // Al reactivar, los 20 días congelados corren el vencimiento hasta hoy.
  await page.getByRole('button', { name: 'Reactivar membresía' }).click();
  await page.getByRole('button', { name: 'Sí, reactivar' }).click();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(hoy));
  await expect(cambios(page)).toContainText(
    `No se cobró del ${corta(vencimiento)} al ${corta(hoy)} · Sigue de viaje · lo hizo `,
  );
});

test('cambiar el vencimiento hacia adelante, hacia atrás y con otra pantalla abierta', async ({
  page,
}) => {
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  const vencimiento = await moverVencimiento(page, socia, 10);
  const hoy = hoyEnChile();
  const adelante = sumarDias(vencimiento, 46);
  const atras = sumarDias(hoy, -5);
  const abrir = page.getByRole('button', { name: 'Cambiar vencimiento', exact: true });
  const ventana = page.getByRole('dialog', { name: 'Cambiar vencimiento' });
  const guardar = ventana.getByRole('button', { name: 'Cambiar', exact: true });

  await abrir.click();
  await expect(ventana).toContainText(`Hoy vence el ${formatearFecha(vencimiento)}`);
  await ventana.getByLabel('Nuevo vencimiento').fill(adelante);
  await expect(ventana).toContainText(
    `Quedará al día hasta el ${formatearFecha(adelante)}. Se dejan de cobrar 46 días.`,
  );
  await ventana.getByLabel('Motivo').fill('Se le compensó el cierre');
  await capturaEnDosAnchos(page, 'ventana-cambiar-vencimiento');
  await guardar.click();
  await expect(ventana).toBeHidden();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(adelante));

  await abrir.click();
  await ventana.getByLabel('Nuevo vencimiento').fill(atras);
  await expect(ventana).toContainText(
    `Quedará: vence el ${formatearFecha(atras)} · debe 1 mes: $30.000.`,
  );
  await ventana.getByLabel('Motivo').fill('Fecha mal corregida');
  await guardar.click();
  await expect(ventana).toBeHidden();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(atras));
  await expect(cambios(page)).toHaveCount(2);
  await expect(cambios(page).first()).toContainText(
    `Vencimiento cambiado del ${formatearFecha(adelante)} al ${formatearFecha(atras)}`,
  );

  // La fecha cambia por fuera mientras la ventana está abierta: no guarda y no se cierra.
  await abrir.click();
  await ventana.getByLabel('Nuevo vencimiento').fill(adelante);
  await ventana.getByLabel('Motivo').fill('Desde una pantalla atrasada');
  await atrasarMembresia(socia.rut, sumarDias(hoy, -3));
  await guardar.click();
  await expect(ventana.getByRole('alert')).toHaveText(OTRA_FECHA);
  await expect(ventana).toBeVisible();
});

test('debe tres meses y no se le cobran dos', async ({ page }) => {
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  const vencimiento = await moverVencimiento(page, socia, -75);
  const cortes = [vencimiento, ...[1, 2, 3].map((n) => unMesDespues(vencimiento, n))] as const;

  const ventana = await abrirCongelar(page, socia, 'Congelar membresía');
  await expect(ventana).toContainText('debe 3 meses: $90.000');
  const mes = (i: number) =>
    ventana.getByRole('checkbox', {
      name: `${corta(cortes[i] ?? vencimiento)} al ${corta(cortes[i + 1] ?? vencimiento)}`,
    });
  await expect(mes(0)).toBeChecked();
  await expect(mes(1)).not.toBeChecked();
  // Marcar uno marca los anteriores; desmarcarlo desmarca los siguientes.
  await mes(2).check();
  await expect(mes(1)).toBeChecked();
  await mes(1).uncheck();
  await expect(mes(0)).toBeChecked();
  await expect(mes(2)).not.toBeChecked();
  await mes(1).check();

  const hasta = unMesDespues(vencimiento, 2);
  await expect(ventana).toContainText(
    `Quedará: vence el ${formatearFecha(hasta)} · debe 1 mes: $30.000`,
  );
  await ventana.getByLabel('Motivo').fill('No vino dos meses');
  await ventana.getByRole('button', { name: 'Congelar', exact: true }).click();
  await expect(ventana).toBeHidden();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(hasta));
});

test('en un plan por días se indica desde y hasta', async ({ page }) => {
  await entrarComoAdmin(page);
  const socia = await crearSocia(page, 30);
  const vencimiento = await moverVencimiento(page, socia, -20);
  const hoy = hoyEnChile();

  const ventana = await abrirCongelar(page, socia, 'Congelar membresía');
  await expect(ventana.getByRole('checkbox')).toHaveCount(0);
  await expect(ventana.getByLabel('Desde', { exact: true })).toHaveValue(vencimiento);
  await ventana.getByLabel('Hasta', { exact: true }).fill(hoy);
  await expect(ventana).toContainText(
    `Quedará: vence el ${formatearFecha(hoy)} · por vencer · no debe meses atrasados`,
  );
  await ventana.getByLabel('Motivo').fill('Estuvo enferma');
  await ventana.getByRole('button', { name: 'Congelar', exact: true }).click();
  await expect(ventana).toBeHidden();
  await expect(dato(page, 'Vencimiento')).toHaveText(formatearFecha(hoy));
});

test('el entrenador pide no cobrar el mes y nada cambia hasta que se apruebe', async ({
  page,
  browser,
}) => {
  const motivo = `Dice que no vino ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const socia = await crearSocia(page);
  const vencimiento = await moverVencimiento(page, socia, -20);
  const hasta = unMesDespues(vencimiento);
  const entrenador = await entrenadorConSesion(page, browser);
  await entrenador.goto(socia.url);

  const ventana = await abrirCongelar(entrenador, socia, 'Pedir congelar');
  // Sin ver la configuración no se dice si queda al día o por vencer.
  await expect(ventana).toContainText(
    `Quedará: vence el ${formatearFecha(hasta)} · no debe meses atrasados`,
  );
  await ventana.getByLabel('Motivo').fill(motivo);
  await ventana.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(entrenador.getByText(AVISO_PEDIDO)).toBeVisible();
  await expect(
    entrenador.getByText(
      `Esperando aprobación: no cobrar del ${corta(vencimiento)} al ${corta(hasta)}`,
    ),
  ).toBeVisible();
  await expect(dato(entrenador, 'Vencimiento')).toHaveText(formatearFecha(vencimiento));

  // Se rechaza para no dejarla esperando en la bandeja de las demás pruebas.
  await page.goto('/solicitudes');
  await page
    .getByRole('listitem')
    .filter({ hasText: motivo })
    .getByRole('button', { name: 'Rechazar', exact: true })
    .click();
  const rechazo = page.getByRole('dialog', { name: '¿Rechazar esta solicitud?' });
  await rechazo.getByLabel('Motivo del rechazo').fill('Primero hay que confirmarlo');
  await rechazo.getByRole('button', { name: 'Rechazar solicitud' }).click();
  await expect(page.getByText('Solicitud rechazada.')).toBeVisible();

  await entrenador.context().close();
});
