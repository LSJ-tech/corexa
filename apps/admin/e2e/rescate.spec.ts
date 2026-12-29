import { formatearFecha, hoyEnChile, sumarDias } from '@corexa/shared';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { entrar, sinDesborde } from './datos';
import { entrenadorConSesion } from './entrenador';
import { sembrarRescate, sinIngresosRecientes } from './sembrar-rescate';

const CLAVE_ADMIN = 'una-clave-del-gimnasio-rescate-123';
const AYUDA_INTERRUPTOR = 'Enciéndela solo con la revisión legal del aviso de privacidad.';
const AYUDA_WHATSAPP = 'Se abrirá WhatsApp con el mensaje listo; revísalo y envíalo tú.';
const AYUDA_PERMISO =
  'Si dice "Falta el permiso nuevo", el socio aceptó WhatsApp antes de que el permiso incluyera avisarle si deja de venir. Se renueva cuando completa "Actualiza tus datos".';

const dia = (dias: number) => formatearFecha(sumarDias(hoyEnChile(), -dias));

interface Gimnasio {
  nombre: string;
  correo: string;
  superadmin: Page;
  admin: Page;
}

/** El superadmin crea un gimnasio propio de la prueba y su administrador entra. */
async function gimnasioPropio(superadmin: Page, browser: Browser): Promise<Gimnasio> {
  const marca = `${String(Date.now())}-${test.info().project.name}`;
  const nombre = `Gimnasio rescate ${marca}`;
  const correo = `admin.rescate.${marca}@example.com`;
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
  await sembrarRescate(correo);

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

/** Desde la página del gimnasio, en "Editar datos". */
async function encender({ superadmin, nombre }: Gimnasio): Promise<void> {
  await superadmin.getByRole('link', { name: `Abrir ${nombre}` }).click();
  await superadmin.getByRole('button', { name: 'Editar datos' }).click();
  const formulario = superadmin.getByRole('dialog', { name: 'Editar gimnasio' });
  const casilla = formulario.getByRole('checkbox', { name: /Lista de rescate/ });
  // Otros interruptores repiten la ayuda: se mira la de esta casilla.
  await expect(casilla).toHaveAccessibleName(`Lista de rescate ${AYUDA_INTERRUPTOR}`);
  await expect(casilla).not.toBeChecked();
  await casilla.check();
  await formulario.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(superadmin.getByText(`${nombre} se actualizó.`)).toBeVisible();
}

const captura = async (page: Page, nombre: string) => {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
};

const pestanas = (page: Page) => page.getByRole('navigation', { name: 'Vistas de asistencia' });
const fila = (page: Page, nombre: string) => page.getByRole('listitem').filter({ hasText: nombre });
const contactar = (page: Page, nombre: string) =>
  page.getByRole('button', { name: `Ya lo contacté a ${nombre}` });

test('el superadmin enciende la lista y se contacta a quienes dejaron de venir', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  const { admin } = gimnasio;

  // Apagada: no hay pestaña, su dirección muestra "Hoy" y el reporte sigue como estaba.
  await admin.goto('/asistencia?vista=rescate');
  await expect(pestanas(admin).getByRole('link', { name: 'Hoy' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(pestanas(admin).getByRole('link', { name: 'Rescate' })).toHaveCount(0);
  await pestanas(admin).getByRole('link', { name: 'Reportes' }).click();
  await expect(
    admin.getByRole('heading', { name: /Dejaron de venir \(15 días o más\)/ }),
  ).toBeVisible();

  await encender(gimnasio);
  await admin.reload();

  // Encendida: el reporte se reemplaza por el enlace a Rescate.
  await expect(admin.getByRole('heading', { name: /Dejaron de venir/ })).toBeVisible();
  await expect(admin.getByRole('heading', { name: /15 días o más/ })).toHaveCount(0);
  await admin.getByRole('link', { name: 'Ir a Rescate' }).click();
  await expect(admin).toHaveURL(/vista=rescate/);

  await expect(admin.getByRole('heading', { name: '4 por contactar' })).toBeVisible();
  await expect(admin.getByRole('heading', { level: 3 })).toHaveText([
    '7 a 14 días (1)',
    '15 a 29 días (1)',
    '30 días o más (2)',
  ]);
  await expect(fila(admin, 'Ana Ejemplo')).toContainText('hace 9 días · Mensual');
  await expect(admin.getByRole('link', { name: 'Ana Ejemplo', exact: true })).toHaveAttribute(
    'href',
    /\/socios\//,
  );
  await expect(fila(admin, 'Luis Muestra')).toContainText('Sin permiso de WhatsApp');
  await expect(fila(admin, 'Luis Muestra').getByRole('link', { name: /WhatsApp/ })).toHaveCount(0);
  await expect(admin.getByText('1 socio con plan nunca ha marcado su ingreso.')).toBeVisible();
  await expect(admin.getByText(AYUDA_WHATSAPP)).toHaveCount(1);
  await expect(fila(admin, 'Rosa Antigua')).toContainText('Falta el permiso nuevo');
  await expect(fila(admin, 'Rosa Antigua').getByRole('link', { name: /WhatsApp/ })).toHaveCount(0);
  await expect(contactar(admin, 'Rosa Antigua')).toBeVisible();
  await expect(admin.getByText(AYUDA_PERMISO)).toHaveCount(1);
  await expect(fila(admin, 'Eva Prueba')).toContainText(`Contacto de Ana Admin el ${dia(3)}`);
  await expect(fila(admin, 'Eva Prueba')).toContainText(`Volvió el ${dia(2)}`);
  await expect(fila(admin, 'Eva Prueba').getByRole('button')).toHaveCount(0);

  const whatsapp = admin.getByRole('link', { name: /WhatsApp a Ana Ejemplo/ });
  const texto = `Hola Ana, te echamos de menos en ${gimnasio.nombre}. ¿Todo bien? Si necesitas ayuda para retomar, cuéntanos. ¡Te esperamos!`;
  await expect(whatsapp).toHaveAttribute(
    'href',
    `https://wa.me/56911112222?text=${encodeURIComponent(texto)}`,
  );
  await expect(whatsapp).toHaveAttribute('target', '_blank');
  await expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer');
  await sinDesborde(admin);
  await captura(admin, 'rescate');

  await contactar(admin, 'Ana Ejemplo').click();
  await expect(admin.getByRole('heading', { name: '3 por contactar' })).toBeVisible();
  await expect(admin.getByRole('heading', { name: /7 a 14 días/ })).toHaveCount(0);
  await expect(fila(admin, 'Ana Ejemplo')).toContainText(`Contacto de Ana Admin el ${dia(0)}`);
  await captura(admin, 'rescate-contactado');

  await admin.getByRole('button', { name: 'Deshacer el contacto de Ana Ejemplo' }).click();
  await expect(admin.getByRole('heading', { name: '4 por contactar' })).toBeVisible();
  await admin.reload();
  await expect(admin.getByRole('heading', { name: '4 por contactar' })).toBeVisible();

  await admin.setViewportSize({ width: 375, height: 800 });
  await expect(contactar(admin, 'Ana Ejemplo')).toBeVisible();
  await sinDesborde(admin);
  await captura(admin, 'rescate-375');
  await pestanas(admin).getByRole('link', { name: 'Reportes' }).click();
  await expect(admin.getByRole('link', { name: 'Ir a Rescate' })).toBeVisible();
  await sinDesborde(admin);
  await captura(admin, 'reportes-375');
});

test('el entrenador usa Rescate, sin Reportes, y avisa si otra persona ya lo contactó', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const gimnasio = await gimnasioPropio(page, browser);
  await encender(gimnasio);
  await gimnasio.admin.reload();

  const entrenadora = await entrenadorConSesion(gimnasio.admin, browser);
  await entrenadora.goto('/asistencia');
  await expect(pestanas(entrenadora).getByRole('link', { name: 'Reportes' })).toHaveCount(0);
  await pestanas(entrenadora).getByRole('link', { name: 'Rescate' }).click();
  await expect(entrenadora.getByRole('heading', { name: '4 por contactar' })).toBeVisible();

  // El administrador tiene la lista abierta desde antes de que la entrenadora marque.
  await gimnasio.admin.goto('/asistencia?vista=rescate');
  await expect(contactar(gimnasio.admin, 'Marta Ficticia')).toBeVisible();
  await contactar(entrenadora, 'Marta Ficticia').click();
  await expect(entrenadora.getByRole('heading', { name: '3 por contactar' })).toBeVisible();

  await contactar(gimnasio.admin, 'Marta Ficticia').click();
  await expect(
    gimnasio.admin.getByText(`Ya lo había contactado Entrenadora de Prueba el ${dia(0)}.`),
  ).toBeVisible();
  await expect(gimnasio.admin.getByRole('heading', { name: '3 por contactar' })).toBeVisible();

  // Con todos contactados no se dice que nadie falta: solo que no queda a quién escribirle.
  await contactar(gimnasio.admin, 'Ana Ejemplo').click();
  await expect(gimnasio.admin.getByRole('heading', { name: '2 por contactar' })).toBeVisible();
  await contactar(gimnasio.admin, 'Luis Muestra').click();
  await expect(gimnasio.admin.getByRole('heading', { name: '1 por contactar' })).toBeVisible();
  await contactar(gimnasio.admin, 'Rosa Antigua').click();
  await expect(gimnasio.admin.getByText('No queda nadie por contactar.')).toBeVisible();
  await expect(gimnasio.admin.getByText('Nadie lleva 7 días sin venir.')).toHaveCount(0);

  // Sin ingresos recientes no se lista a nadie, pero los contactos se siguen viendo.
  await sinIngresosRecientes(gimnasio.correo);
  await entrenadora.reload();
  await expect(
    entrenadora.getByText(
      'Hace 7 días o más que no se registran ingresos, así que esta lista no sería confiable.',
    ),
  ).toBeVisible();
  await expect(entrenadora.getByRole('heading', { level: 3 })).toHaveCount(0);
  await expect(entrenadora.getByText('Nadie lleva 7 días sin venir.')).toHaveCount(0);
  await expect(
    entrenadora.getByRole('heading', { name: 'Contactados en los últimos 30 días' }),
  ).toBeVisible();
  await captura(entrenadora, 'rescate-no-confiable');
});
