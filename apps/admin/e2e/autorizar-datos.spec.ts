import { formatearRut, hoyEnChile } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { capturaEnDosAnchos, rutUnico, sinDesborde } from './datos';
import {
  abrirDatos,
  cabecera,
  celularDelSocio,
  crearQr,
  descartar,
  encender,
  gimnasioPropio,
  tarjeta,
} from './gimnasio-datos';
import { RUT } from './sembrar-datos';
import { comoMigrador } from './sembrar-rescate';

/** El adulto autoriza los datos de un menor (diseño 2026-12-31). Todo es ficticio. */

/** Quien nació el 1 de enero de hace 15 años tiene 15 todo el año: no caduca. */
const NACIMIENTO = `${String(Number(hoyEnChile().slice(0, 4)) - 15)}-01-01`;
const AVISO = 'Tienes menos de 18 años: un adulto debe autorizar que el gimnasio guarde tus datos.';
const LISTO_MENOR = 'Listo. Le enviaremos un correo a tu mamá, papá o tutor para que autorice.';
const NO_DISPONIBLE = 'Este enlace ya no está disponible. Pide uno nuevo en recepción.';
const RUT_EQUIVOCADO = 'Ese RUT no coincide. Revísalo e intenta de nuevo.';
const FALTA = 'Falta que su mamá, papá o tutor autorice estos datos.';
const CORREO_ADULTO = 'mama.ejemplo@example.com';
const CORREO_MENOR = 'juan.ejemplo@example.com';
const RUT_ADULTO = RUT.marta;

const aprobar = (page: Page) => page.getByRole('button', { name: 'Aprobar', exact: true });
const crearNuevo = (page: Page) => page.getByRole('button', { name: 'Crear como socio nuevo' });

/** El enlace del correo no se puede leer (es simulado): el código sale de la base de tests. */
async function enlaceDeFirma(correoAdmin: string): Promise<string> {
  let codigo = '';
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT a.codigo AS id FROM autorizaciones a
         JOIN usuarios u ON u.gimnasio_id = a.gimnasio_id
        WHERE u.email = $1 ORDER BY a.creado_en DESC LIMIT 1`,
      [correoAdmin],
    );
    codigo = rows[0]?.id ?? '';
  });
  expect(codigo).not.toBe('');
  return `/firmar/${codigo}`;
}

async function preparar(superadmin: Page, browser: Browser) {
  const gimnasio = await gimnasioPropio(superadmin, browser);
  await encender(gimnasio);
  return { ...gimnasio, qr: await crearQr(gimnasio.admin) };
}

/** El menor llena el formulario en su celular. */
async function enviarComoMenor(browser: Browser, qr: string, rut: string): Promise<Page> {
  const celular = await celularDelSocio(browser, qr);
  await celular.getByLabel('Nombre', { exact: true }).fill('Juan');
  await celular.getByLabel('Apellido', { exact: true }).fill('Ejemplo');
  await celular.getByLabel('RUT', { exact: true }).fill(rut);
  await celular.getByLabel('Fecha de nacimiento', { exact: true }).fill(NACIMIENTO);
  await celular.getByLabel('Celular', { exact: true }).fill('9 1111 2222');
  await celular.getByLabel('Tu correo (si tienes)').fill(CORREO_MENOR);
  await celular.getByLabel('Nombre de tu mamá, papá o tutor').fill('Ana Ejemplo');
  await celular.getByLabel('¿Quién es?').selectOption({ label: 'Mamá' });
  await celular.getByLabel('Su correo').fill(CORREO_ADULTO);
  await celular.getByRole('button', { name: 'Enviar' }).click();
  await expect(celular.getByRole('status')).toHaveText(LISTO_MENOR);
  return celular;
}

/** La sesión del adulto: otro celular, sin sesión. */
async function abrirFirma(browser: Browser, enlace: string): Promise<Page> {
  return celularDelSocio(browser, `http://localhost:3100${enlace}`);
}

async function verDatos(page: Page, rut: string): Promise<void> {
  await page.getByLabel('Su RUT').fill(rut);
  await page.getByRole('button', { name: 'Continuar' }).click();
}

/** Con Tab hasta el control y devuelve el control con el foco. */
async function tabularHasta(page: Page, nombre: string | RegExp, rol: 'textbox' | 'checkbox') {
  const control = page.getByRole(rol, { name: nombre });
  await page.keyboard.press('Tab');
  await expect(control).toBeFocused();
  return control;
}

test('el menor envía, el adulto autoriza con el teclado y recepción crea al socio', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const gimnasio = await preparar(page, browser);
  const { admin, correo } = gimnasio;
  const rut = rutUnico();
  // Para inscribir a alguien el gimnasio necesita un plan.
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `INSERT INTO planes (gimnasio_id, nombre, precio, duracion_dias, duracion_meses)
       SELECT gimnasio_id, 'Mensual', 25000, 30, 1 FROM usuarios WHERE email = $1`,
      [correo],
    );
  });

  // Al corregir la fecha a mayor vuelven el correo y las casillas, y nada se pierde.
  const formulario = await celularDelSocio(browser, gimnasio.qr);
  const fecha = formulario.getByLabel('Fecha de nacimiento', { exact: true });
  await formulario.getByLabel('Nombre', { exact: true }).fill('Juan');
  await fecha.fill(NACIMIENTO);
  await expect(formulario.getByText(AVISO)).toBeVisible();
  await expect(formulario.getByLabel('Correo', { exact: true })).toHaveCount(0);
  await expect(formulario.getByLabel('Tu correo (si tienes)')).toBeVisible();
  await expect(formulario.getByRole('checkbox')).toHaveCount(0);
  await formulario.getByRole('button', { name: 'Enviar' }).click();
  await expect(formulario.getByLabel('¿Quién es?')).toHaveAccessibleDescription('Elige quién es.');
  await capturaEnDosAnchos(formulario, 'formulario-menor');
  await formulario.getByLabel('Su correo').fill(CORREO_ADULTO);
  await fecha.fill('1987-03-21');
  await expect(formulario.getByText(AVISO)).toHaveCount(0);
  await expect(formulario.getByRole('checkbox')).toHaveCount(2);
  await fecha.fill(NACIMIENTO);
  await expect(formulario.getByLabel('Su correo')).toHaveValue(CORREO_ADULTO);
  await expect(formulario.getByLabel('Nombre', { exact: true })).toHaveValue('Juan');

  await enviarComoMenor(browser, gimnasio.qr, rut);

  await abrirDatos(admin);
  await expect(cabecera(admin, 'Juan Ejemplo')).toContainText('Esperando a Ana Ejemplo');
  const juan = tarjeta(admin, 'Juan Ejemplo');
  await expect(juan.getByText(/Falta que Ana Ejemplo \(mamá\) autorice\./)).toBeVisible();
  await expect(juan.getByText(`Correo del menor: ${CORREO_MENOR}`)).toBeVisible();
  await expect(juan.getByText(FALTA)).toBeVisible();
  await expect(aprobar(admin)).toBeDisabled();
  await expect(crearNuevo(admin)).toBeDisabled();
  await expect(crearNuevo(admin)).toHaveAccessibleDescription(FALTA);
  await capturaEnDosAnchos(admin, 'envio-pendiente');

  const adulto = await abrirFirma(browser, await enlaceDeFirma(correo));
  await expect(adulto.getByText(`sus datos en ${gimnasio.nombre}`)).toBeVisible();
  await expect(adulto.getByText('Juan', { exact: false })).toHaveCount(0);
  await capturaEnDosAnchos(adulto, 'firmar-rut');
  const privacidad = adulto.waitForEvent('popup');
  await adulto.getByRole('link', { name: /Cómo usamos tus datos/ }).click();
  const aviso = await privacidad;
  await expect(
    aviso.getByRole('heading', { name: `Aviso de privacidad de ${gimnasio.nombre}` }),
  ).toBeVisible();
  await aviso.close();

  // RUT equivocado, y todo lo demás solo con el teclado.
  await adulto.getByLabel('Su RUT').focus();
  await adulto.keyboard.type(RUT.luis);
  await adulto.keyboard.press('Enter');
  await expect(adulto.getByLabel('Su RUT')).toHaveAccessibleDescription(RUT_EQUIVOCADO);
  await adulto.getByLabel('Su RUT').fill(rut);
  await adulto.getByLabel('Su RUT').press('Enter');
  await expect(
    adulto.getByRole('heading', {
      name: `Juan quiere registrar sus datos en ${gimnasio.nombre}`,
    }),
  ).toBeVisible();
  await expect(adulto.getByText(CORREO_MENOR)).toBeVisible();
  await capturaEnDosAnchos(adulto, 'firmar-datos');

  await adulto.getByLabel('Tu nombre completo').focus();
  const suRut = await tabularHasta(adulto, 'Tu RUT', 'textbox');
  await adulto.keyboard.type(RUT_ADULTO);
  await expect(suRut).not.toHaveValue('');
  await adulto.keyboard.press('Tab');
  await expect(adulto.getByLabel('¿Qué eres de Juan?')).toBeFocused();
  await tabularHasta(adulto, /por correo los avisos/, 'checkbox');
  await adulto.keyboard.press('Space');
  await tabularHasta(
    adulto,
    `Acepto que ${gimnasio.nombre} escriba por WhatsApp a su celular sobre su plan y sus pagos, y si deja de venir (opcional)`,
    'checkbox',
  );
  await tabularHasta(adulto, /Tengo 18 años/, 'checkbox');
  await adulto.keyboard.press('Space');
  await adulto.keyboard.press('Tab');
  await expect(adulto.getByRole('button', { name: 'Autorizar', exact: true })).toBeFocused();
  await adulto.keyboard.press('Enter');
  await expect(adulto.getByRole('status')).toHaveText(
    'Listo, autorizaste los datos de Juan. Te enviamos una copia a tu correo.',
  );
  await capturaEnDosAnchos(adulto, 'firmar-listo');
  await adulto.reload();
  await expect(adulto.getByText(NO_DISPONIBLE)).toBeVisible();

  await admin.reload();
  await expect(cabecera(admin, 'Juan Ejemplo')).not.toContainText('Esperando');
  await expect(juan.getByText(/^Autorizado por Ana Ejemplo \(mamá\) el /)).toBeVisible();
  await expect(juan.getByText(FALTA)).toHaveCount(0);
  await capturaEnDosAnchos(admin, 'envio-autorizado');
  await juan.getByRole('link', { name: 'Crear como socio nuevo' }).click();
  await expect(admin.getByLabel('Correo (opcional)')).toHaveValue(CORREO_ADULTO);
  await admin.getByRole('button', { name: 'Registrar socio' }).click();
  await expect(admin.getByText('Juan Ejemplo quedó registrado.')).toBeVisible();
  await expect(
    admin.getByText(/Datos autorizados por Ana Ejemplo \(mamá\) el \d{2}-\d{2}-\d{4}/),
  ).toBeVisible();
  await expect(admin.getByText(`Correo del menor: ${CORREO_MENOR}`)).toBeVisible();
  await capturaEnDosAnchos(admin, 'ficha-autorizada');
});

test('enviar de nuevo anula el enlace anterior y "No autorizo" deja solo descartar', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const gimnasio = await preparar(page, browser);
  const { admin, correo } = gimnasio;
  const rut = rutUnico();
  await enviarComoMenor(browser, gimnasio.qr, rut);
  const anterior = await enlaceDeFirma(correo);

  await abrirDatos(admin);
  const juan = tarjeta(admin, 'Juan Ejemplo');
  await juan.getByRole('button', { name: 'Enviar de nuevo' }).click();
  const dialogo = admin.getByRole('dialog', { name: 'Enviar de nuevo' });
  await expect(dialogo.getByLabel('Su correo')).toHaveValue(CORREO_ADULTO);
  await dialogo.getByLabel('Su correo').fill('otra.mama@example.com');
  await dialogo.getByRole('button', { name: 'Enviar de nuevo' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(juan.getByText(/Le escribimos a otra\.mama@example\.com el /)).toBeVisible();

  const viejo = await abrirFirma(browser, anterior);
  await expect(viejo.getByText(NO_DISPONIBLE)).toBeVisible();
  await capturaEnDosAnchos(viejo, 'firmar-no-disponible');

  const adulto = await abrirFirma(browser, await enlaceDeFirma(correo));
  await verDatos(adulto, rut);
  await adulto.getByRole('button', { name: 'No autorizo' }).click();
  await expect(adulto.getByRole('status')).toHaveText(
    'Listo. Le avisamos al gimnasio que no lo autorizas.',
  );

  await admin.reload();
  await expect(
    juan.getByText(/^Ana Ejemplo no autorizó estos datos el .* Descártalos\.$/),
  ).toBeVisible();
  await expect(juan.getByRole('button', { name: 'Autorizó en recepción' })).toHaveCount(0);
  await expect(aprobar(admin)).toBeDisabled();
  await expect(crearNuevo(admin)).toBeDisabled();
  await capturaEnDosAnchos(admin, 'envio-rechazado');
  await descartar(admin);
  await expect(admin.getByText('No hay datos por aprobar.')).toBeVisible();
});

test('autorizó en recepción y se aprueba sobre su ficha con el correo del adulto', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const gimnasio = await preparar(page, browser);
  const { admin, correo } = gimnasio;
  const rut = rutUnico();
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `INSERT INTO socios (gimnasio_id, rut, nombre, apellido, email)
       SELECT gimnasio_id, $2, 'Juan', 'Ejemplo', 'juan@example.com'
         FROM usuarios WHERE email = $1`,
      [correo, formatearRut(rut).replaceAll('.', '')],
    );
  });
  await enviarComoMenor(browser, gimnasio.qr, rut);

  await abrirDatos(admin);
  const juan = tarjeta(admin, 'Juan Ejemplo');
  await expect(juan.getByText('Parece ser: Juan Ejemplo (coincide el RUT)')).toBeVisible();
  await expect(aprobar(admin)).toBeDisabled();
  await juan.getByRole('button', { name: 'Autorizó en recepción' }).click();
  const dialogo = admin.getByRole('dialog', { name: 'Autorizó en recepción' });
  await expect(dialogo).toContainText(`Autorizo a que ${gimnasio.nombre} guarde y use los datos`);
  await dialogo.getByRole('button', { name: 'Autorizó en recepción' }).click();
  await expect(dialogo.getByLabel('RUT del adulto')).toHaveAttribute('aria-invalid', 'true');
  await dialogo.getByLabel('RUT del adulto').fill(RUT_ADULTO);
  await dialogo.getByRole('checkbox', { name: /por correo los avisos/ }).check();
  await sinDesborde(admin);
  await capturaEnDosAnchos(admin, 'dialogo-presencial');
  await dialogo.getByRole('button', { name: 'Autorizó en recepción' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(juan.getByText(/^Autorizado por Ana Ejemplo \(mamá\) el /)).toBeVisible();

  // El correo del adulto se cambia solo: no hay nada que elegir.
  const fila = juan.getByRole('listitem').filter({ hasText: /^Correo/ });
  await expect(fila).toContainText(`juan@example.com → ${CORREO_ADULTO}`);
  await expect(fila.getByRole('radio')).toHaveCount(0);
  await capturaEnDosAnchos(admin, 'envio-correo-adulto');
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Juan Ejemplo.')).toBeVisible();
});
