import { formatearRut, hoyEnChile, sumarDias } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { captura, capturaEnDosAnchos, entrar, rutUnico, sinDesborde, telefonoUnico } from './datos';
import { entrenadorConSesion, usuarioConSesion } from './entrenador';
import {
  darBajaCorreoTrasEnviar,
  darBajaWhatsapp,
  darPlan,
  enviarDatos,
  fichaGuardada,
  permisoAntiguo,
  ponerTelefono,
  reenviar,
  RUT,
  sembrarDatos,
  yaRevisado,
} from './sembrar-datos';

const CLAVE_ADMIN = 'una-clave-del-gimnasio-datos-123';
const AYUDA_INTERRUPTOR = 'El socio completa sus datos con un QR y recepción los aprueba.';
const INACTIVO = 'Este código ya no está activo. Acércate a recepción.';
const EDAD = 'Es menor de 18 años: soy su mamá, papá o tutor y autorizo el envío de estos datos';
const MENOR = 'Si tienes menos de 18 años, pide a tu mamá, papá o tutor que envíe tus datos.';
const PERMISO_CORREO = 'Acepto recibir por correo los avisos de mi plan y mis pagos';
const SIN_PERMISO_CORREO =
  'Marca esta casilla para enviar tus datos. Si no quieres recibir correos, actualízalos en recepción.';
const LISTO = 'Listo. El gimnasio revisará tus datos.';
const NUEVE_CIFRAS = 'Tiene 9 cifras: revisa que esté bien escrito.';
const SIN_RUT = 'No hay ningún socio con ese RUT.';
const CON_PARECIDOS = `${SIN_RUT} ¿Es alguna de estas personas?`;
const REVISADO = 'Este envío ya fue revisado.';
const SIN_CONEXION = 'No pudimos conectar con el servidor. Revisa tu conexión.';
/** Quien nació el 1 de enero de hace 15 años tiene 15 todo el año: no caduca. */
const ANIO_DE_15 = Number(hoyEnChile().slice(0, 4)) - 15;
const NACIMIENTO = `${String(ANIO_DE_15)}-01-01`;
const NACIMIENTO_ESCRITO = `01-01-${String(ANIO_DE_15)}`;
const NACIMIENTO_ADULTO = '1987-03-21';
const SIN_NACIMIENTO = 'Ingresa tu fecha de nacimiento.';

interface Gimnasio {
  nombre: string;
  correo: string;
  superadmin: Page;
  admin: Page;
}

/** El superadmin crea un gimnasio propio de la prueba y su administrador entra. */
async function gimnasioPropio(superadmin: Page, browser: Browser): Promise<Gimnasio> {
  const marca = `${String(Date.now())}-${test.info().project.name}`;
  const nombre = `Gimnasio datos ${marca}`;
  const correo = `admin.datos.${marca}@example.com`;
  await entrar(superadmin, 'superadmin@example.com');
  await superadmin.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = superadmin.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(nombre);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correo);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const temporal = (await superadmin.locator('p.select-all').innerText()).trim();
  await superadmin.getByRole('button', { name: 'Listo' }).click();

  const contexto = await browser.newContext();
  const admin = await contexto.newPage();
  await entrar(admin, correo, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin).not.toHaveURL(/cambiar-password/);
  return { nombre, correo, superadmin, admin };
}

/** Desde la página del gimnasio, en "Editar datos". El administrador recarga su sesión. */
async function encender({ superadmin, admin, nombre }: Gimnasio): Promise<void> {
  await superadmin.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await superadmin.getByRole('button', { name: 'Editar datos' }).click();
  const formulario = superadmin.getByRole('dialog', { name: 'Editar gimnasio' });
  const casilla = formulario.getByRole('checkbox', { name: /Actualiza tus datos/ });
  await expect(casilla).toHaveAccessibleName(`Actualiza tus datos ${AYUDA_INTERRUPTOR}`);
  await expect(casilla).not.toBeChecked();
  await casilla.check();
  await formulario.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(superadmin.getByText(`${nombre} se actualizó.`)).toBeVisible();
  await admin.reload();
}

const tituloQr = (page: Page) => page.getByRole('heading', { name: 'QR para actualizar datos' });

async function abrirDatos(page: Page): Promise<void> {
  await page.goto('/socios/datos');
  await expect(page.getByRole('heading', { name: 'Datos por aprobar', level: 1 })).toBeVisible();
}

async function copiarEnlace(page: Page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(page.getByText('Enlace copiado.').last()).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

async function crearQr(page: Page): Promise<string> {
  await abrirDatos(page);
  await page.getByRole('button', { name: 'Crear QR' }).click();
  await expect(page.getByRole('button', { name: 'Cambiar QR' })).toBeVisible();
  return copiarEnlace(page);
}

/** El celular de un socio: sin la sesión del panel. */
async function celularDelSocio(browser: Browser, enlace: string): Promise<Page> {
  const contexto = await browser.newContext({ viewport: { width: 375, height: 740 } });
  const celular = await contexto.newPage();
  await celular.goto(enlace);
  return celular;
}

const campos = (page: Page) => ({
  nombre: page.getByLabel('Nombre', { exact: true }),
  apellido: page.getByLabel('Apellido', { exact: true }),
  rut: page.getByLabel('RUT', { exact: true }),
  nacimiento: page.getByLabel('Fecha de nacimiento', { exact: true }),
  celular: page.getByLabel('Celular', { exact: true }),
  correo: page.getByLabel('Correo', { exact: true }),
  porCorreo: page.getByRole('checkbox', { name: PERMISO_CORREO, exact: true }),
  edad: page.getByRole('checkbox', { name: EDAD, exact: true }),
});

async function escribir(page: Page, rut: string, nacimiento = NACIMIENTO) {
  const c = campos(page);
  await c.nombre.fill('Ana');
  await c.apellido.fill('Ejemplo');
  await c.rut.fill(rut);
  await c.nacimiento.fill(nacimiento);
  await c.celular.fill('9 1111 2222');
}

const enviar = (page: Page) => page.getByRole('button', { name: 'Enviar' });

test('el superadmin la enciende, el staff crea el QR e imprime el cartel y el entrenador no lo ve', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  const { admin } = gimnasio;

  // Apagada: la dirección muestra Socios, como la pestaña Rescate muestra "Hoy".
  await admin.goto('/socios/datos');
  await expect(admin).toHaveURL(/\/socios$/);

  await encender(gimnasio);

  const staff = await usuarioConSesion(admin, browser, 'staff', 'Recepción de Prueba');
  const enlace = await crearQr(staff);
  expect(enlace).toMatch(/^http:\/\/localhost:3100\/mis-datos\/[\w-]{22}$/);
  await sinDesborde(staff);
  await captura(staff, 'panel-qr');

  await staff.getByRole('link', { name: 'Imprimir cartel' }).click();
  await expect(staff.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  const hoja = staff.getByRole('main');
  await expect(hoja.getByText(gimnasio.nombre, { exact: true })).toBeVisible();
  await expect(hoja.getByText('Actualiza tus datos', { exact: true })).toBeVisible();
  await expect(staff.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  await sinDesborde(staff);
  await captura(staff, 'cartel');

  const entrenadora = await entrenadorConSesion(admin, browser);
  await abrirDatos(entrenadora);
  await expect(tituloQr(entrenadora)).toHaveCount(0);
  await expect(entrenadora.getByRole('button', { name: 'Crear QR' })).toHaveCount(0);
});

test('un socio envía sus datos desde su celular, sin perder lo escrito si algo falla', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  await encender(gimnasio);
  const celular = await celularDelSocio(browser, await crearQr(gimnasio.admin));
  let envios = 0;
  celular.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().includes('/v1/mis-datos/')) envios += 1;
  });

  await expect(celular.getByText(gimnasio.nombre, { exact: true })).toBeVisible();
  await expect(
    celular.getByRole('heading', { name: 'Actualiza tus datos', level: 1 }),
  ).toBeVisible();
  const c = campos(celular);
  await expect(c.nombre).toHaveAttribute('autocomplete', 'given-name');
  await expect(c.apellido).toHaveAttribute('autocomplete', 'family-name');
  await expect(c.rut).toHaveAttribute('autocomplete', 'off');
  await expect(c.nacimiento).toHaveAttribute('autocomplete', 'bday');
  await expect(c.nacimiento).toHaveAttribute('type', 'date');
  await expect(c.nacimiento).toHaveAttribute('max', hoyEnChile());
  await expect(c.celular).toHaveAttribute('autocomplete', 'tel');
  await expect(c.celular).toHaveAttribute('inputmode', 'tel');
  await expect(c.correo).toHaveAttribute('autocomplete', 'email');
  await expect(c.correo).toHaveAttribute('inputmode', 'email');
  const whatsapp = celular.getByRole('checkbox', {
    name: `Acepto que ${gimnasio.nombre} me escriba por WhatsApp sobre mi plan y mis pagos, y si dejo de venir (opcional)`,
    exact: true,
  });
  await expect(whatsapp).not.toBeChecked();
  await expect(c.porCorreo).not.toBeChecked();
  // Primero el permiso de correo, que es obligatorio; después el de WhatsApp.
  const casillas = celular.getByRole('checkbox');
  await expect(casillas.nth(0)).toHaveAccessibleName(PERMISO_CORREO);
  await expect(casillas.nth(1)).toHaveAccessibleName(/WhatsApp/);
  // La de la edad la ve solo un menor: aparece y desaparece con la fecha.
  await expect(casillas).toHaveCount(2);
  await c.nacimiento.fill(NACIMIENTO);
  await expect(casillas.nth(2)).toHaveAccessibleName(EDAD);
  await expect(c.edad).not.toBeChecked();
  await c.nacimiento.fill(NACIMIENTO_ADULTO);
  await expect(casillas).toHaveCount(2);
  await c.nacimiento.fill('');
  await expect(
    celular.getByText('Si ya aceptaste avisos, llegarán a este número y correo.'),
  ).toBeVisible();
  await expect(
    celular.getByText('¿Todavía no eres socio? Llénalo igual: recepción terminará tu inscripción.'),
  ).toBeVisible();
  await expect(c.rut).toHaveAccessibleDescription('Si tienes un RUT provisorio, escríbelo aquí.');
  await c.rut.fill(RUT.largo);
  await expect(c.rut).toHaveAccessibleDescription(NUEVE_CIFRAS);
  await capturaEnDosAnchos(celular, 'socio-rut-largo');
  await c.rut.fill('');
  await sinDesborde(celular);
  await captura(celular, 'socio');

  // Errores por campo antes de enviar, con foco en el primero.
  await enviar(celular).click();
  await expect(c.nombre).toBeFocused();
  for (const campo of [
    c.nombre,
    c.apellido,
    c.rut,
    c.nacimiento,
    c.celular,
    c.correo,
    c.porCorreo,
  ]) {
    await expect(campo).toHaveAttribute('aria-invalid', 'true');
  }
  await expect(c.nacimiento).toHaveAccessibleDescription(SIN_NACIMIENTO);
  await expect(c.rut).toHaveAccessibleDescription(
    'Ingresa un RUT válido, por ejemplo 12.345.678-5.',
  );
  await expect(c.correo).toHaveAccessibleDescription('Ingresa tu correo.');
  await expect(c.porCorreo).toHaveAccessibleDescription(SIN_PERMISO_CORREO);
  await sinDesborde(celular);
  await captura(celular, 'socio-errores');

  const rut = rutUnico();
  await escribir(celular, rut);
  // Con todo lo demás bien, sin correo no se envía.
  await c.porCorreo.check();
  await c.edad.check();
  await enviar(celular).click();
  await expect(c.correo).toBeFocused();
  await expect(c.correo).toHaveAccessibleDescription('Ingresa tu correo.');
  await c.correo.fill('ana@ejemplo.cl');
  // Sin aceptar los avisos por correo tampoco.
  await c.porCorreo.uncheck();
  await enviar(celular).click();
  await expect(c.porCorreo).toBeFocused();
  await expect(c.porCorreo).toHaveAccessibleDescription(SIN_PERMISO_CORREO);
  await sinDesborde(celular);
  await captura(celular, 'socio-permiso-correo');
  await c.porCorreo.check();
  // Ni, siendo menor, sin declarar la edad.
  await c.edad.uncheck();
  await enviar(celular).click();
  await expect(c.edad).toBeFocused();
  await expect(c.edad).toHaveAccessibleDescription(MENOR);
  await sinDesborde(celular);
  await captura(celular, 'socio-edad');
  await c.edad.check();
  await c.celular.fill('2 2345 6789');
  await enviar(celular).click();
  await expect(c.celular).toBeFocused();
  await expect(c.celular).toHaveAccessibleDescription(
    'Ingresa un celular, por ejemplo +56 9 1234 5678.',
  );
  await c.celular.fill('9 1111 2222');
  // Sin la fecha de nacimiento no se envía, ni con una futura.
  await c.nacimiento.fill('');
  await enviar(celular).click();
  await expect(c.nacimiento).toBeFocused();
  await expect(c.nacimiento).toHaveAccessibleDescription(SIN_NACIMIENTO);
  await c.nacimiento.fill(sumarDias(hoyEnChile(), 1));
  await enviar(celular).click();
  await expect(c.nacimiento).toHaveAccessibleDescription(
    'La fecha de nacimiento no puede ser futura.',
  );
  await c.nacimiento.fill(NACIMIENTO);
  expect(envios).toBe(0);

  // El aviso de privacidad se abre aparte: lo escrito sigue ahí.
  const aparte = celular.waitForEvent('popup');
  await celular.getByRole('link', { name: /Cómo usamos tus datos/ }).click();
  const aviso = await aparte;
  await expect(
    aviso.getByRole('heading', { name: `Aviso de privacidad de ${gimnasio.nombre}` }),
  ).toBeVisible();
  await sinDesborde(aviso);
  await aviso.close();
  await expect(c.rut).toHaveValue(rut);

  await celular.context().setOffline(true);
  await enviar(celular).click();
  await expect(celular.getByRole('alert').filter({ hasText: SIN_CONEXION })).toBeVisible();
  await expect(c.nombre).toHaveValue('Ana');
  await expect(c.rut).toHaveValue(rut);
  await expect(c.porCorreo).toBeChecked();
  await expect(c.edad).toBeChecked();
  await celular.context().setOffline(false);

  // Lo que la API rechace se marca en su campo.
  await celular.route('**/v1/mis-datos/**', (ruta) =>
    ruta.fulfill({
      status: 400,
      headers: {
        'access-control-allow-origin': 'http://localhost:3100',
        'access-control-allow-credentials': 'true',
      },
      json: {
        error: {
          codigo: 'DATOS_INVALIDOS',
          mensaje: 'Datos inválidos.',
          detalles: [{ campo: 'apellido', mensaje: 'Revisa tu apellido.' }],
        },
      },
    }),
  );
  await enviar(celular).click();
  await expect(c.apellido).toBeFocused();
  await expect(c.apellido).toHaveAccessibleDescription('Revisa tu apellido.');
  await celular.unroute('**/v1/mis-datos/**');

  // El permiso de WhatsApp es opcional: se envía sin marcarlo.
  await expect(whatsapp).not.toBeChecked();
  envios = 0;
  await enviar(celular).dblclick();
  await expect(celular.getByRole('status')).toHaveText(LISTO);
  await expect(enviar(celular)).toHaveCount(0);
  await expect(c.rut).toHaveCount(0);
  expect(envios).toBe(1);
  // El RUT no queda guardado en el celular.
  const guardado = await celular.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]),
  );
  expect(guardado).not.toContain(rut);
  expect(guardado).not.toContain(rut.replaceAll('.', ''));
  await captura(celular, 'socio-listo');
});

test('al cambiar o desactivar el QR, el enlace anterior deja de servir', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  await encender(gimnasio);
  const { admin } = gimnasio;
  const antiguo = await crearQr(admin);
  const abierto = await celularDelSocio(browser, antiguo);
  const rut = rutUnico();
  // Un mayor de edad: envía sin declarar nada sobre su edad.
  await escribir(abierto, rut, NACIMIENTO_ADULTO);
  await expect(campos(abierto).edad).toHaveCount(0);
  await campos(abierto).correo.fill('ana@ejemplo.cl');
  await campos(abierto).porCorreo.check();

  await admin.getByRole('button', { name: 'Cambiar QR' }).click();
  const cambio = admin.getByRole('dialog', { name: '¿Cambiar el QR?' });
  await expect(cambio).toContainText('El QR impreso dejará de servir.');
  await cambio.getByRole('button', { name: 'Cambiar QR' }).click();
  await expect(cambio).toHaveCount(0);
  const nuevo = await copiarEnlace(admin);
  expect(nuevo).not.toBe(antiguo);

  // Con el formulario ya abierto: se dice por qué, y no se pierde lo escrito.
  await enviar(abierto).click();
  await expect(abierto.getByRole('alert').filter({ hasText: INACTIVO })).toBeVisible();
  await expect(campos(abierto).rut).toHaveValue(rut);
  await abierto.reload();
  await expect(abierto.getByText(INACTIVO)).toBeVisible();
  await expect(enviar(abierto)).toHaveCount(0);
  await expect(campos(abierto).rut).toHaveCount(0);
  await captura(abierto, 'socio-inactivo');

  await admin.getByRole('button', { name: 'Desactivar QR' }).click();
  const apagado = admin.getByRole('dialog', { name: '¿Desactivar el QR?' });
  await expect(apagado).toContainText('El QR impreso dejará de servir.');
  await apagado.getByRole('button', { name: 'Desactivar QR' }).click();
  await expect(admin.getByRole('button', { name: 'Crear QR' })).toBeVisible();
  await abierto.goto(nuevo);
  await expect(abierto.getByText(INACTIVO)).toBeVisible();
  await expect(enviar(abierto)).toHaveCount(0);
});

// --- Datos por aprobar ------------------------------------------------------

const enlaceSocios = (page: Page) => page.getByRole('link', { name: /^Datos por aprobar/ });
const cabecera = (page: Page, nombre: string) =>
  page.getByRole('button', { name: new RegExp(`^${nombre}.*enviado`) });
const tarjeta = (page: Page, nombre: string) =>
  page.getByRole('listitem').filter({ has: cabecera(page, nombre) });
const dato = (page: Page, etiqueta: string) =>
  page.getByRole('listitem').filter({ hasText: new RegExp(`^${etiqueta}`) });
const aprobar = (page: Page) => page.getByRole('button', { name: 'Aprobar', exact: true });
const alerta = (page: Page, texto: string) => page.getByRole('alert').filter({ hasText: texto });
const vence = (page: Page) => page.getByLabel('Vence el');
const elegirPlan = (page: Page) => page.getByLabel('Plan', { exact: true });
const resultado = (page: Page, nombre: string) =>
  page.getByRole('button', { name: new RegExp(`^${nombre}`) }).filter({ hasNotText: 'enviado' });

/** Un gimnasio con fichas incompletas, tres envíos y la función encendida. */
async function gimnasioConEnvios(superadmin: Page, browser: Browser): Promise<Gimnasio> {
  const gimnasio = await gimnasioPropio(superadmin, browser);
  await sembrarDatos(gimnasio.correo);
  await encender(gimnasio);
  return gimnasio;
}

async function buscar(page: Page, texto: string): Promise<void> {
  await page.getByLabel('Busca al socio').fill(texto);
  await page.getByLabel('Busca al socio').press('Enter');
}

async function descartar(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  const dialogo = page.getByRole('dialog', { name: '¿Descartar estos datos?' });
  await expect(dialogo).toContainText('la ficha no cambia');
  await dialogo.getByRole('button', { name: 'Descartar', exact: true }).click();
}

test('recepción completa fichas, ve la deuda antes de guardar y descarta lo que no es de nadie', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);

  await admin.goto('/socios');
  await expect(enlaceSocios(admin)).toHaveAccessibleName('Datos por aprobar 3');
  await sinDesborde(admin);
  await captura(admin, 'socios-enlace');
  await enlaceSocios(admin).click();

  await expect(admin.getByText('Faltan 2 de 3 fichas por completar')).toBeVisible();
  await expect(admin.getByText('3 por aprobar')).toBeVisible();

  // El primero abierto; los demás cerrados.
  await expect(cabecera(admin, 'Ana Ejemplo')).toHaveAttribute('aria-expanded', 'true');
  await expect(cabecera(admin, 'Ana Ejemplo')).not.toBeFocused();
  await expect(cabecera(admin, 'Ana Ejemplo')).toContainText('Enviado 2 veces');
  await expect(cabecera(admin, 'Luis Muestra')).toHaveAttribute('aria-expanded', 'false');
  await expect(cabecera(admin, 'Luis Muestra')).not.toContainText('veces');
  await expect(cabecera(admin, 'Luis Muestra')).toContainText(
    /enviado (hoy|el \d{2}-\d{2}-\d{4}) \d{2}:\d{2}/,
  );

  const ana = tarjeta(admin, 'Ana Ejemplo');
  await expect(ana.getByText('Parece ser: Ana Ejemplo (coincide el nombre)')).toBeVisible();
  const ficha = ana.getByRole('link', { name: /Ver ficha/ });
  await expect(ficha).toHaveAttribute('href', /\/socios\/[\w-]+$/);
  await expect(ficha).toHaveAttribute('target', '_blank');
  await expect(dato(admin, 'RUT')).toContainText(`pendiente → ${formatearRut(RUT.ana)}`);
  await expect(dato(admin, 'Teléfono')).toContainText('pendiente → +56 9 1111 2222');
  await expect(dato(admin, 'Correo')).toContainText('pendiente → ana@ejemplo.cl');
  await expect(dato(admin, 'WhatsApp')).toContainText('no → sí');
  await expect(dato(admin, 'Nombre')).toHaveCount(0);

  // Se puede elegir otra ficha y volver a la propuesta.
  await ana.getByRole('button', { name: 'Es otra persona' }).click();
  await expect(admin.getByLabel('Busca al socio')).toBeFocused();
  await expect(aprobar(admin)).toBeDisabled();
  await buscar(admin, 'Pedro');
  await expect(resultado(admin, 'Pedro Inactivo')).toContainText('RUT pendiente');
  await expect(resultado(admin, 'Pedro Inactivo')).toContainText('Sin teléfono');
  await expect(resultado(admin, 'Pedro Inactivo')).toContainText('· Inactivo');
  await buscar(admin, 'Marta');
  await expect(resultado(admin, 'Marta Ficticia')).toContainText(formatearRut(RUT.marta));
  await expect(resultado(admin, 'Marta Ficticia')).toContainText('+56 9 5555 6666');
  await sinDesborde(admin);
  await captura(admin, 'buscar-otra');
  await resultado(admin, 'Marta Ficticia').click();
  await expect(ana.getByText('Ficha elegida: Marta Ficticia')).toBeVisible();
  await expect(dato(admin, 'RUT').getByRole('radio', { name: 'Dejar' })).toBeChecked();
  await expect(dato(admin, 'Nombre')).toContainText('Marta → Ana');
  await ana.getByRole('button', { name: 'Volver a la propuesta' }).click();
  await expect(ana.getByText('Parece ser: Ana Ejemplo (coincide el nombre)')).toBeVisible();

  // Plan y vencimiento van juntos.
  await elegirPlan(admin).selectOption({ label: 'Mensual · $25.000 · 1 mes' });
  await aprobar(admin).click();
  await expect(vence(admin)).toHaveAttribute('aria-invalid', 'true');
  await expect(vence(admin)).toHaveAccessibleDescription('Indica cuándo vence.');
  await elegirPlan(admin).selectOption('');
  await vence(admin).fill(sumarDias(hoyEnChile(), 10));
  await aprobar(admin).click();
  await expect(elegirPlan(admin)).toHaveAccessibleDescription('Elige un plan.');
  await elegirPlan(admin).selectOption({ label: 'Mensual · $25.000 · 1 mes' });
  // Al corregirlo, el error no se queda a la vista.
  await expect(elegirPlan(admin)).toHaveAttribute('aria-invalid', 'false');
  await expect(admin.getByText('Queda al día')).toBeVisible();
  await vence(admin).fill(sumarDias(hoyEnChile(), -40));
  await expect(admin.getByText('Queda debiendo 2 meses: $50.000')).toBeVisible();
  await expect(admin.getByText('No se registra ningún pago.')).toBeVisible();
  await sinDesborde(admin);
  await captura(admin, 'diferencias-con-deuda');

  let aprobaciones = 0;
  admin.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.url().endsWith('/aprobar')) aprobaciones += 1;
  });
  await aprobar(admin).dblclick();
  await expect(admin.getByText('Se actualizó la ficha de Ana Ejemplo.')).toBeVisible();
  await expect(admin.getByText('2 por aprobar')).toBeVisible();
  await expect(admin.getByText('Falta 1 de 3 fichas por completar')).toBeVisible();
  await expect(cabecera(admin, 'Ana Ejemplo')).toHaveCount(0);
  await expect(cabecera(admin, 'Luis Muestra')).toHaveAttribute('aria-expanded', 'true');
  await expect(cabecera(admin, 'Luis Muestra')).toBeFocused();
  expect(aprobaciones).toBe(1);

  // Lo distinto parte en "Dejar", y el permiso sigue a lo elegido.
  const luis = tarjeta(admin, 'Luis Muestra');
  await expect(luis.getByText('Parece ser: Luis Muestra (coincide el RUT)')).toBeVisible();
  const telefono = dato(admin, 'Teléfono');
  await expect(telefono).toContainText('+56 9 3333 4444 → +56 9 9999 8888');
  await expect(telefono.getByRole('radio', { name: 'Dejar' })).toBeChecked();
  const sinPermiso = 'El permiso de WhatsApp no se anotará, porque la ficha conserva otro número.';
  await expect(luis.getByText(sinPermiso)).toBeVisible();
  await expect(dato(admin, 'WhatsApp')).toHaveCount(0);
  await expect(elegirPlan(admin)).toHaveCount(0);
  await telefono.getByRole('radio', { name: 'Cambiar' }).check();
  await expect(dato(admin, 'WhatsApp')).toContainText('no → sí');
  await expect(luis.getByText(sinPermiso)).toHaveCount(0);
  await telefono.getByRole('radio', { name: 'Dejar' }).check();
  await expect(luis.getByText(sinPermiso)).toBeVisible();
  await sinDesborde(admin);
  await captura(admin, 'dato-distinto');
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Luis Muestra.')).toBeVisible();
  expect(await fichaGuardada(correo, 'Luis')).toEqual({
    telefono: '+56933334444',
    whatsapp: false,
  });

  // Sin propuesta: directo a buscar. Descartar pide confirmación.
  const marcela = tarjeta(admin, 'Marcela Desconocida');
  await expect(cabecera(admin, 'Marcela Desconocida')).toBeFocused();
  await expect(marcela.getByLabel('Busca al socio')).toBeVisible();
  await expect(marcela.getByText(SIN_RUT, { exact: true })).toBeVisible();
  await expect(crearComoNuevo(admin)).toBeVisible();
  await expect(aprobar(admin)).toBeDisabled();
  await buscar(admin, 'Nadie');
  await expect(marcela.getByText('No encontramos socios con esa búsqueda.')).toBeVisible();
  await marcela.getByRole('button', { name: 'Descartar', exact: true }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await expect(cabecera(admin, 'Marcela Desconocida')).toBeVisible();
  const borrado = admin.waitForRequest((pedido) => pedido.method() === 'DELETE');
  await descartar(admin);
  expect((await borrado).url()).toMatch(/\?veces=1$/);
  await expect(admin.getByText('No hay datos por aprobar.')).toBeVisible();
  await expect(admin.getByText('Falta 1 de 3 fichas por completar')).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'QR para actualizar datos' })).toBeVisible();
  await sinDesborde(admin);
  await captura(admin, 'vacio');
});

test('lo que cambió o no se puede aprobar queda a la vista, sin perder lo elegido', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  await yaRevisado(correo, RUT.marcela);
  // Con el RUT de Marta a nombre de otra persona: no se puede pasar a la ficha de Ana.
  await yaRevisado(correo, RUT.ana);
  await enviarDatos(correo, {
    rut: RUT.marta,
    nombre: 'Ana',
    apellido: 'Ejemplo',
    telefono: '+56911112222',
    haceHoras: 3,
  });

  await abrirDatos(admin);
  const ana = tarjeta(admin, 'Ana Ejemplo');
  await expect(ana.getByText('Parece ser: Marta Ficticia (coincide el RUT)')).toBeVisible();
  await ana.getByRole('button', { name: 'Es otra persona' }).click();
  await buscar(admin, 'Ana Ejemplo');
  await resultado(admin, 'Ana Ejemplo').click();
  await aprobar(admin).click();
  await expect(alerta(admin, 'Ese RUT ya es de Marta Ficticia. Revisa esa ficha.')).toBeVisible();
  await expect(ana.getByText('Ficha elegida: Ana Ejemplo')).toBeVisible();

  // El socio reenvía mientras se revisa: al descartar se avisa y hay que mirarlo de nuevo.
  await reenviar(correo, RUT.marta);
  await descartar(admin);
  await expect(alerta(admin, 'Este envío cambió. Revísalo de nuevo.')).toBeVisible();
  await expect(cabecera(admin, 'Ana Ejemplo')).toContainText('Enviado 2 veces');
  await expect(ana.getByText('Parece ser: Marta Ficticia (coincide el RUT)')).toBeVisible();

  // Ya lo revisó otra persona: se avisa arriba y la lista sigue con el siguiente.
  await yaRevisado(correo, RUT.marta);
  await aprobar(admin).click();
  await expect(alerta(admin, 'Este envío ya fue revisado.')).toBeVisible();
  await expect(cabecera(admin, 'Ana Ejemplo')).toHaveCount(0);
  await expect(cabecera(admin, 'Luis Muestra')).toHaveAttribute('aria-expanded', 'true');

  // Sin conexión no se pierde lo elegido.
  const telefono = dato(admin, 'Teléfono');
  await telefono.getByRole('radio', { name: 'Cambiar' }).check();
  await admin.context().setOffline(true);
  await aprobar(admin).click();
  await expect(alerta(admin, SIN_CONEXION)).toBeVisible();
  await expect(telefono.getByRole('radio', { name: 'Cambiar' })).toBeChecked();
  await admin.context().setOffline(false);

  // Se aprueba, pero la lista no vuelve a cargar: el error es de la carga, no de la aprobación.
  await admin.route(/\/v1\/datos-socio\/?$/, (ruta) => ruta.abort());
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Luis Muestra.')).toBeVisible();
  await expect(alerta(admin, SIN_CONEXION)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await admin.unroute(/\/v1\/datos-socio\/?$/);
  await admin.getByRole('button', { name: 'Reintentar' }).click();
  await expect(admin.getByText('No hay datos por aprobar.')).toBeVisible();
  expect(await fichaGuardada(correo, 'Luis')).toEqual({
    telefono: '+56999998888',
    whatsapp: true,
  });
});

test('un permiso de correo anterior a la baja no se anota y se dice por qué', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  await darBajaCorreoTrasEnviar(correo, 'Luis', 'luis@ejemplo.cl');

  await abrirDatos(admin);
  await cabecera(admin, 'Luis Muestra').click();
  const luis = tarjeta(admin, 'Luis Muestra');
  await expect(
    luis.getByText(
      'El permiso de correo no se anotará, porque el socio pidió no recibir correos después de enviar estos datos.',
    ),
  ).toBeVisible();
  await expect(dato(admin, 'Avisos por correo')).toHaveCount(0);
  await sinDesborde(admin);
  await captura(admin, 'correo-tras-baja');
});

test('si al resolver cambia la propuesta del siguiente, no queda elegida la anterior', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  // La ficha de Ana, sin RUT, y un segundo envío igual al primero salvo el RUT.
  await ponerTelefono(correo, 'Ana', '+56911112222');
  await enviarDatos(correo, {
    rut: RUT.otraAna,
    nombre: 'Ana',
    apellido: 'Ejemplo',
    telefono: '+56911112222',
    haceHoras: 3,
  });

  await abrirDatos(admin);
  const propuesta = admin.getByText('Parece ser: Ana Ejemplo (coinciden nombre y teléfono)');
  await expect(propuesta).toBeVisible();
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Ana Ejemplo.')).toBeVisible();
  await expect(admin.getByText('3 por aprobar')).toBeVisible();

  // La ficha ya tiene RUT: el segundo envío queda abierto y sin nadie elegido.
  const segundo = tarjeta(admin, 'Ana Ejemplo');
  await expect(cabecera(admin, 'Ana Ejemplo')).toHaveAttribute('aria-expanded', 'true');
  await expect(cabecera(admin, 'Ana Ejemplo')).toBeFocused();
  await expect(segundo.getByLabel('Busca al socio')).toBeVisible();
  await expect(segundo.getByText(/Ficha elegida|Parece ser/)).toHaveCount(0);
  await expect(aprobar(admin)).toBeDisabled();
  await sinDesborde(admin);
});

test('aceptar de nuevo un permiso antiguo se muestra como cambio y se puede aprobar', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  await permisoAntiguo(correo, 'Luis');
  // Luis envía lo mismo que ya tiene su ficha: lo único nuevo es el permiso. Queda primero.
  await yaRevisado(correo, RUT.luis);
  await enviarDatos(correo, {
    rut: RUT.luis,
    nombre: 'Luis',
    apellido: 'Muestra',
    telefono: '+56933334444',
    haceHoras: 4,
  });

  await abrirDatos(admin);
  const luis = tarjeta(admin, 'Luis Muestra');
  await expect(dato(admin, 'WhatsApp')).toContainText('permiso antiguo → permiso nuevo');
  await expect(luis.getByText('La ficha ya tiene estos datos.')).toHaveCount(0);
  await sinDesborde(admin);
  await captura(admin, 'permiso-renovado');
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Luis Muestra.')).toBeVisible();
});

test('el enlace de Socios sale solo con la función encendida, y el entrenador también aprueba', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const gimnasio = await gimnasioPropio(page, browser);
  const { admin, correo } = gimnasio;
  await sembrarDatos(correo);

  await admin.goto('/socios');
  await expect(admin.getByRole('link', { name: 'Nuevo socio' })).toBeVisible();
  await expect(enlaceSocios(admin)).toHaveCount(0);

  await encender(gimnasio);
  const entrenadora = await entrenadorConSesion(admin, browser);

  // Si el contador no carga, el enlace queda sin número.
  await entrenadora.route(/\/v1\/datos-socio\/cantidad$/, (ruta) => ruta.abort());
  await entrenadora.goto('/socios');
  await expect(enlaceSocios(entrenadora)).toHaveAccessibleName('Datos por aprobar');
  await entrenadora.unroute(/\/v1\/datos-socio\/cantidad$/);
  await enlaceSocios(entrenadora).click();

  // Otra persona le da un plan mientras elige uno: el mensaje queda y ya no se ofrece.
  await elegirPlan(entrenadora).selectOption({ label: 'Mensual · $25.000 · 1 mes' });
  await vence(entrenadora).fill(sumarDias(hoyEnChile(), 20));
  await darPlan(correo, 'Ana');
  await aprobar(entrenadora).click();
  await expect(alerta(entrenadora, 'Este socio ya tiene un plan vigente.')).toBeVisible();
  await expect(elegirPlan(entrenadora)).toHaveCount(0);
  await aprobar(entrenadora).click();
  await expect(entrenadora.getByText('Se actualizó la ficha de Ana Ejemplo.')).toBeVisible();

  // Un envío cerrado se abre con su botón.
  await cabecera(entrenadora, 'Marcela Desconocida').click();
  await expect(cabecera(entrenadora, 'Marcela Desconocida')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(cabecera(entrenadora, 'Luis Muestra')).toHaveAttribute('aria-expanded', 'false');
});

// --- Menores y mayores de edad ----------------------------------------------

test('recepción ve quién es menor de edad, lo aprueba y lo encuentra en Socios', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  // Ana reenvía, ahora con su fecha; Marcela, que no es socia, también. El de Luis es anterior.
  await yaRevisado(correo, RUT.ana);
  await yaRevisado(correo, RUT.marcela);
  await enviarDatos(correo, {
    rut: RUT.ana,
    nombre: 'Ana',
    apellido: 'Ejemplo',
    telefono: '+56911112222',
    fechaNacimiento: NACIMIENTO,
    haceHoras: 4,
  });
  await enviarDatos(correo, {
    rut: RUT.marcela,
    nombre: 'Marcela',
    apellido: 'Desconocida',
    telefono: '+56977778888',
    fechaNacimiento: NACIMIENTO,
  });
  const nacio = `Nació el ${NACIMIENTO_ESCRITO} · 15 años · Menor de edad`;

  await abrirDatos(admin);
  await expect(tarjeta(admin, 'Ana Ejemplo').getByText(nacio)).toBeVisible();
  await expect(dato(admin, 'Nacimiento')).toContainText(`pendiente → ${NACIMIENTO_ESCRITO}`);
  await capturaEnDosAnchos(admin, 'envio-menor');
  await cabecera(admin, 'Luis Muestra').click();
  await expect(
    tarjeta(admin, 'Luis Muestra').getByText('Sin fecha de nacimiento', { exact: true }),
  ).toBeVisible();
  await expect(dato(admin, 'Nacimiento')).toHaveCount(0);

  // Al crear como socio nuevo, la fecha ya viene escrita.
  await cabecera(admin, 'Marcela Desconocida').click();
  await expect(tarjeta(admin, 'Marcela Desconocida').getByText(nacio)).toBeVisible();
  await crearComoNuevo(admin).click();
  await expect(admin.getByLabel('Fecha de nacimiento (opcional)')).toHaveValue(NACIMIENTO);
  await admin.getByRole('button', { name: 'Cancelar' }).click();

  await expect(cabecera(admin, 'Ana Ejemplo')).toHaveAttribute('aria-expanded', 'true');
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Ana Ejemplo.')).toBeVisible();

  const socio = (nombre: string) => admin.getByRole('link', { name: nombre, exact: true });
  const edad = admin.getByLabel('Edad', { exact: true });
  await admin.goto('/socios');
  await expect(socio('Luis Muestra')).toBeVisible();
  await edad.selectOption({ label: 'Menores de edad' });
  await expect(admin).toHaveURL(/edad=menor/);
  await expect(admin.getByText('1 socio', { exact: true })).toBeVisible();
  await expect(socio('Ana Ejemplo')).toBeVisible();
  await expect(socio('Luis Muestra')).toHaveCount(0);
  await capturaEnDosAnchos(admin, 'filtro-menores');
  await edad.selectOption({ label: 'Mayores de edad' });
  await expect(admin.getByText('No encontramos socios con esos filtros')).toBeVisible();
  await expect(socio('Ana Ejemplo')).toHaveCount(0);
  await edad.selectOption({ label: 'Sin fecha de nacimiento' });
  await expect(socio('Luis Muestra')).toBeVisible();
  await expect(socio('Ana Ejemplo')).toHaveCount(0);

  // Un valor desconocido en la dirección se ignora.
  await admin.goto('/socios?edad=adulto');
  await expect(edad).toHaveValue('');
  await expect(socio('Luis Muestra')).toBeVisible();

  await socio('Ana Ejemplo').click();
  await expect(campoFicha(admin, 'Fecha de nacimiento')).toHaveText(
    `${NACIMIENTO_ESCRITO} · 15 años · Menor de edad`,
  );
  await capturaEnDosAnchos(admin, 'ficha-menor');
  await admin.goto('/socios');
  await socio('Luis Muestra').click();
  await expect(campoFicha(admin, 'Fecha de nacimiento')).toHaveText('Sin fecha');
});

// --- Inscribir desde un envío -----------------------------------------------

const crearComoNuevo = (page: Page) =>
  page.getByRole('link', { name: 'Crear como socio nuevo', exact: true });
const crearOtra = (page: Page) =>
  page.getByRole('link', { name: 'Es otra persona: crear como socio nuevo' });
const parecidos = (page: Page) =>
  page.getByRole('list', { name: 'Personas parecidas' }).getByRole('listitem');
const registrar = (page: Page) => page.getByRole('button', { name: 'Registrar socio' });
const titulo = (page: Page, nombre: string) =>
  page.getByRole('heading', { name: nombre, level: 1 });
const otraPersona = (page: Page) => page.getByRole('dialog', { name: '¿Es otra persona?' });
const campoFicha = (page: Page, etiqueta: string) =>
  page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${etiqueta}$`) })
    .locator('xpath=following-sibling::dd');
const historial = (page: Page) => page.locator('section').filter({ hasText: 'Historial de pagos' });
const enE164 = (telefono: string) => `+56${telefono.replaceAll(' ', '')}`;

/** Los datos personales no viajan en la dirección: solo ids. */
function direccionSinDatos(page: Page, otra: boolean) {
  const { pathname, search } = new URL(page.url());
  expect(pathname).toBe('/socios/nuevo');
  expect(search).toMatch(otra ? /^\?envio=[\da-f-]{36}&otra=\d+$/ : /^\?envio=[\da-f-]{36}$/);
}

test('un envío sin ficha se inscribe con su primer pago, y cancelar lo conserva', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  await abrirDatos(admin);
  await cabecera(admin, 'Marcela Desconocida').click();
  await expect(admin.getByText(SIN_RUT, { exact: true })).toBeVisible();
  await expect(crearOtra(admin)).toHaveCount(0);
  await expect(admin.getByLabel('Busca al socio')).toBeVisible();
  await capturaEnDosAnchos(admin, 'sin-ficha');
  await crearComoNuevo(admin).click();

  await expect(
    admin.getByText('Con los datos que envió Marcela Desconocida. Revísalos y elige su plan.'),
  ).toBeVisible();
  direccionSinDatos(admin, false);
  const c = campos(admin);
  await expect(c.rut).toHaveValue(RUT.marcela);
  await expect(c.nombre).toHaveValue('Marcela');
  await expect(c.apellido).toHaveValue('Desconocida');
  await expect(admin.getByLabel('Teléfono')).toHaveValue('+56977778888');
  await expect(admin.getByLabel('Correo (opcional)')).toHaveValue('');
  await expect(admin.getByLabel(/por WhatsApp/)).toBeChecked();
  await expect(admin.getByLabel('Acepta avisos por correo')).not.toBeChecked();
  await capturaEnDosAnchos(admin, 'nuevo-desde-envio');
  const guardado = await admin.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  expect(guardado).not.toContain('Desconocida');

  await admin.getByRole('button', { name: 'Cancelar' }).click();
  await expect(admin).toHaveURL(/\/socios\/datos$/);
  await cabecera(admin, 'Marcela Desconocida').click();
  await crearComoNuevo(admin).click();
  await expect(admin.getByLabel('El socio paga ahora')).toBeChecked();
  await expect(admin.getByLabel('Monto')).toHaveValue('$25.000');
  await registrar(admin).click();

  await expect(titulo(admin, 'Marcela Desconocida')).toBeVisible();
  await expect(campoFicha(admin, 'Vencimiento')).toBeVisible();
  await expect(historial(admin).getByText('$25.000')).toBeVisible();
  expect(await fichaGuardada(correo, 'Marcela')).toEqual({
    telefono: '+56977778888',
    whatsapp: true,
  });
  await abrirDatos(admin);
  await expect(admin.getByText('2 por aprobar')).toBeVisible();
  await expect(cabecera(admin, 'Marcela Desconocida')).toHaveCount(0);
});

test('con un parecido, "Es esta persona" cambia el RUT y la ficha conserva su plan y su pago', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  const telefono = telefonoUnico();
  await admin.goto('/socios/nuevo');
  await campos(admin).rut.fill(rutUnico());
  await campos(admin).nombre.fill('Rosa');
  await campos(admin).apellido.fill('Pagadora');
  await admin.getByLabel('Teléfono').fill(telefono);
  await registrar(admin).click();
  await expect(titulo(admin, 'Rosa Pagadora')).toBeVisible();
  const vencimiento = await campoFicha(admin, 'Vencimiento').innerText();
  const ficha = admin.url();
  await enviarDatos(correo, {
    rut: RUT.otraAna,
    nombre: 'Rosita',
    apellido: 'Pagadora',
    telefono: enE164(telefono),
  });

  await abrirDatos(admin);
  await cabecera(admin, 'Rosita Pagadora').click();
  await expect(admin.getByText(CON_PARECIDOS)).toBeVisible();
  await expect(parecidos(admin)).toHaveCount(1);
  await expect(parecidos(admin)).toContainText('Rosa Pagadora');
  await expect(parecidos(admin)).toContainText('· Mensual');
  await expect(parecidos(admin)).toContainText('Coincide: mismo teléfono');
  await expect(crearOtra(admin)).toBeVisible();
  await capturaEnDosAnchos(admin, 'parecidos');
  await admin.getByRole('button', { name: /^Es esta persona/ }).click();

  await expect(admin.getByText('Ficha elegida: Rosa Pagadora')).toBeFocused();
  await expect(dato(admin, 'RUT').getByRole('radio', { name: 'Cambiar' })).toBeChecked();
  await expect(dato(admin, 'Nombre').getByRole('radio', { name: 'Dejar' })).toBeChecked();
  await aprobar(admin).click();
  await expect(admin.getByText('Se actualizó la ficha de Rosa Pagadora.')).toBeVisible();

  await admin.goto(ficha);
  await expect(admin.getByText(formatearRut(RUT.otraAna))).toBeVisible();
  await expect(campoFicha(admin, 'Vencimiento')).toHaveText(vencimiento);
  await expect(historial(admin).getByText('$25.000')).toBeVisible();
});

test('"Es otra persona" inscribe sin volver a preguntar, salvo que cambie el teléfono por uno repetido', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  // Las dos con el teléfono de Marta y sin otro parecido con ella.
  for (const [rut, nombre] of [
    [RUT.otraAna, 'Elena'],
    [RUT.gemela, 'Elisa'],
  ] as const) {
    await enviarDatos(correo, { rut, nombre, apellido: 'Gemela', telefono: '+56955556666' });
  }
  await abrirDatos(admin);

  // Con el RUT de un socio no se ofrece crear, ni diciendo que es otra persona.
  await cabecera(admin, 'Luis Muestra').click();
  await tarjeta(admin, 'Luis Muestra').getByRole('button', { name: 'Es otra persona' }).click();
  await expect(admin.getByLabel('Busca al socio')).toBeFocused();
  await expect(admin.getByText(SIN_RUT)).toHaveCount(0);
  await expect(crearComoNuevo(admin)).toHaveCount(0);
  await expect(crearOtra(admin)).toHaveCount(0);

  // La ficha descartada ya no se lista, pero la respuesta viaja en la dirección.
  await cabecera(admin, 'Ana Ejemplo').click();
  await tarjeta(admin, 'Ana Ejemplo').getByRole('button', { name: 'Es otra persona' }).click();
  await expect(admin.getByText(SIN_RUT, { exact: true })).toBeVisible();
  await expect(parecidos(admin)).toHaveCount(0);
  await expect(crearComoNuevo(admin)).toHaveAttribute('href', /&otra=2$/);

  await cabecera(admin, 'Elena Gemela').click();
  await crearOtra(admin).click();
  await expect(campos(admin).nombre).toHaveValue('Elena');
  direccionSinDatos(admin, true);
  await registrar(admin).click();
  await expect(titulo(admin, 'Elena Gemela')).toBeVisible();

  // La respuesta vale para la versión del envío que se vio: si lo reenvía, se pregunta de nuevo.
  await abrirDatos(admin);
  await cabecera(admin, 'Elisa Gemela').click();
  const anterior = (await crearOtra(admin).getAttribute('href')) ?? '';
  expect(anterior).toMatch(/&otra=1$/);
  await reenviar(correo, RUT.gemela);
  await admin.goto(anterior);
  await registrar(admin).click();
  await expect(otraPersona(admin)).toBeVisible();
  await otraPersona(admin).getByRole('button', { name: 'Volver' }).click();

  await abrirDatos(admin);
  await cabecera(admin, 'Elisa Gemela').click();
  await crearOtra(admin).click();
  await admin.getByLabel('Teléfono').fill('9 3333 4444');
  await registrar(admin).click();
  const dialogo = otraPersona(admin);
  await expect(dialogo).toContainText(
    'Ya hay un socio parecido: Luis Muestra (mismo teléfono). Si es otra persona, confírmalo.',
  );
  await expect(dialogo.getByRole('button', { name: 'Volver' })).toBeFocused();
  await capturaEnDosAnchos(admin, 'es-otra-persona');
  await admin.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
  await expect(registrar(admin)).toBeFocused();
  await expect(admin.getByLabel('Teléfono')).toHaveValue('9 3333 4444');
  await admin.keyboard.press('Enter');
  await expect(dialogo.getByRole('button', { name: 'Volver' })).toBeFocused();
  await admin.keyboard.press('Tab');
  await expect(dialogo.getByRole('button', { name: 'Es otra persona, crear' })).toBeFocused();
  await admin.keyboard.press('Enter');
  await expect(titulo(admin, 'Elisa Gemela')).toBeVisible();
});

test('un número que respondió BAJA después del envío no se inscribe con WhatsApp', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  // Otra ficha con el celular de Marcela.
  await darBajaWhatsapp(correo, 'Pedro', '+56977778888');
  await abrirDatos(admin);
  await cabecera(admin, 'Marcela Desconocida').click();
  await crearOtra(admin).click();

  const whatsapp = admin.getByRole('checkbox', { name: /por WhatsApp/ });
  const aviso = admin.getByText(
    'Ese número respondió BAJA después de enviar estos datos. Si vuelve a aceptar, actívalo en su ficha.',
  );
  await expect(whatsapp).toBeDisabled();
  await expect(whatsapp).not.toBeChecked();
  await expect(aviso).toBeVisible();
  await capturaEnDosAnchos(admin, 'nuevo-tras-baja');

  // Con otro número la casilla queda disponible y sin marcar.
  await admin.getByLabel('Teléfono').fill('9 1234 0000');
  await expect(whatsapp).toBeEnabled();
  await expect(whatsapp).not.toBeChecked();
  await expect(aviso).toHaveCount(0);
  // El mismo número escrito de otra forma sigue siendo el del envío.
  await admin.getByLabel('Teléfono').fill('9 7777 8888');
  await expect(whatsapp).toBeDisabled();
  await registrar(admin).click();
  await expect(titulo(admin, 'Marcela Desconocida')).toBeVisible();
  expect(await fichaGuardada(correo, 'Marcela')).toEqual({
    telefono: '+56977778888',
    whatsapp: false,
  });
});

test('un envío que ya no está o que cambió se dice, sin perder lo escrito', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { admin, correo } = await gimnasioConEnvios(page, browser);
  await abrirDatos(admin);
  await cabecera(admin, 'Marcela Desconocida').click();
  await crearComoNuevo(admin).click();
  await campos(admin).apellido.fill('Corregida');

  await reenviar(correo, RUT.marcela);
  await registrar(admin).click();
  await expect(alerta(admin, 'Este envío cambió. Revísalo de nuevo.')).toBeVisible();
  await expect(campos(admin).apellido).toHaveValue('Corregida');

  await yaRevisado(correo, RUT.marcela);
  await registrar(admin).click();
  await expect(alerta(admin, REVISADO)).toBeVisible();
  await expect(campos(admin).apellido).toHaveValue('Corregida');

  const volver = admin.getByRole('link', { name: 'Volver a Datos por aprobar' });
  await admin.reload();
  await expect(admin.getByText(REVISADO)).toBeVisible();
  await expect(volver).toBeVisible();
  await expect(registrar(admin)).toHaveCount(0);
  await capturaEnDosAnchos(admin, 'envio-revisado');
  await admin.goto('/socios/nuevo?envio=no-es-un-id');
  await expect(admin.getByText(REVISADO)).toBeVisible();
  await volver.click();
  await expect(admin).toHaveURL(/\/socios\/datos$/);
});
