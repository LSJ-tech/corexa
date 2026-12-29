import { expect, test, type Page } from '@playwright/test';
import { URL_PANEL } from '../playwright.config';
import { ADMIN_COSMOS, entrar, irAlMenu, sinDesborde } from './datos';
import { usuarioConSesion } from './entrenador';
import { pngDePrueba } from './imagen';
import { comoMigrador } from './sembrar-rescate';

/**
 * "Logo del gimnasio" en Configuración. Usa Cosmos y lo deja sin logo al terminar cada caso: el
 * escritorio y el celular comparten la base. Las imágenes se arman en la prueba.
 */

const API_LOGO = '/v1/configuracion/logo';
const RUTA = `**${API_LOGO}`;
const ICONO_COREXA = '/brand/icono-192.png';
const NO_LEIDA = 'No pudimos leer esa imagen. Usa un PNG o JPG.';
const NO_USABLE = 'No pudimos usar esa imagen. Prueba con otro PNG o JPG.';
const PREGUNTA = 'Mi carnet vuelve al ícono de COREXA.';
const AZUL: [number, number, number] = [20, 90, 200];
const VERDE: [number, number, number] = [10, 130, 60];

async function quitarLogoDeCosmos(): Promise<void> {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      'DELETE FROM logos_gimnasio WHERE gimnasio_id = (SELECT gimnasio_id FROM usuarios WHERE email = $1)',
      [ADMIN_COSMOS],
    );
  });
}

test.beforeEach(quitarLogoDeCosmos);
test.afterEach(quitarLogoDeCosmos);

/** El ancho que declara la cabecera de un PNG en base64. */
const anchoDePng = (base64: string) => Buffer.from(base64, 'base64').readUInt32BE(16);

const tarjeta = (page: Page) =>
  page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Logo del gimnasio' }),
  });
const vista = (page: Page) => page.getByRole('img', { name: 'Vista previa del ícono' });
const elegir = (page: Page) => page.getByRole('button', { name: 'Elegir imagen' });
const guardar = (page: Page) => page.getByRole('button', { name: 'Guardar logo' });
const quitar = (page: Page) => page.getByRole('button', { name: 'Quitar logo' });
const fondo = (page: Page) => page.getByLabel('Color de fondo');
const tamano = (page: Page) => page.getByLabel('Tamaño');
const alerta = (page: Page) => tarjeta(page).getByRole('alert');

async function abrirConfiguracion(page: Page): Promise<void> {
  await entrar(page, ADMIN_COSMOS);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Configuración');
  await expect(vista(page)).toBeVisible();
}

/** Como lo hace una persona: el botón abre el selector de archivos, aquí con el teclado. */
async function elegirArchivo(page: Page, nombre: string, contenido: Buffer): Promise<void> {
  const selector = page.waitForEvent('filechooser');
  await elegir(page).press('Enter');
  await (await selector).setFiles({ name: nombre, mimeType: 'image/png', buffer: contenido });
}

/** El color de un punto de la vista previa (de 0 a 1 de ancho y alto) y el lado real del PNG. */
function mirar(page: Page, x = 0, y = 0): Promise<{ color: number[]; lado: number }> {
  return vista(page).evaluate(
    async (img: HTMLImageElement, punto) => {
      await img.decode();
      const lienzo = document.createElement('canvas');
      lienzo.width = img.naturalWidth;
      lienzo.height = img.naturalHeight;
      const contexto = lienzo.getContext('2d');
      contexto?.drawImage(img, 0, 0);
      const pixel = contexto?.getImageData(
        Math.floor(punto.x * (img.naturalWidth - 1)),
        Math.floor(punto.y * (img.naturalHeight - 1)),
        1,
        1,
      ).data;
      return { color: [...(pixel ?? [])], lado: img.naturalWidth };
    },
    { x, y },
  );
}

const colorEn = async (page: Page, x = 0, y = 0) => (await mirar(page, x, y)).color;
const origen = (page: Page) => vista(page).getAttribute('src');

async function captura(page: Page, nombre: string): Promise<void> {
  await sinDesborde(page);
  if (process.env.DIR_CAPTURAS === undefined) return;
  const antes = page.viewportSize();
  const celular = test.info().project.name === 'celular';
  await page.setViewportSize({ width: celular ? 390 : 1280, height: celular ? 844 : 800 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
  if (antes !== null) await page.setViewportSize(antes);
}

test('elegir, ajustar, guardar, reemplazar y quitar el logo', async ({ page }) => {
  await abrirConfiguracion(page);

  await test.step('sin logo se ve el ícono de COREXA y no hay nada que quitar', async () => {
    await expect(vista(page)).toHaveAttribute('src', ICONO_COREXA);
    await expect(quitar(page)).toHaveCount(0);
    await expect(fondo(page)).toHaveCount(0);
    await expect(tamano(page)).toHaveCount(0);
    await expect(guardar(page)).toBeDisabled();
    await captura(page, 'logo-sin');
  });

  await test.step('al elegir una imagen se ve lo que se va a guardar', async () => {
    await elegirArchivo(page, 'logo.png', pngDePrueba(300, AZUL));
    await expect(vista(page)).toHaveAttribute('src', /^data:image\/png;base64,/);
    await expect(fondo(page)).toHaveValue('#ffffff');
    await expect(tamano(page)).toHaveValue('86');
    expect(await mirar(page)).toEqual({ color: [255, 255, 255, 255], lado: 192 });
    expect(await colorEn(page, 0.5, 0.5)).toEqual([...AZUL, 255]);
  });

  await test.step('el color de fondo y el tamaño cambian la vista previa', async () => {
    await fondo(page).fill('#ff0000');
    await expect.poll(() => colorEn(page)).toEqual([255, 0, 0, 255]);
    await captura(page, 'logo-elegido');
    await tamano(page).fill('140');
    // Sobre 100 la imagen se recorta por los bordes.
    await expect.poll(() => colorEn(page)).toEqual([...AZUL, 255]);
    await tamano(page).fill('60');
    await expect.poll(() => colorEn(page, 0.1, 0.5)).toEqual([255, 0, 0, 255]);
  });

  let guardado: string | null = null;
  await test.step('guardar avisa y al recargar sigue ahí', async () => {
    const enviado = await origen(page);
    const pedido = page.waitForRequest((r) => r.url().endsWith(API_LOGO) && r.method() === 'PUT');
    await guardar(page).click();
    const cuerpo = (await pedido).postDataJSON() as { icono192: string; icono512: string };
    // Lo que se veía es exactamente lo que se envía, y van los dos tamaños.
    expect(`data:image/png;base64,${cuerpo.icono192}`).toBe(enviado);
    expect(anchoDePng(cuerpo.icono512)).toBe(512);
    await expect(page.getByText('Logo guardado.')).toBeVisible();
    await expect(fondo(page)).toHaveCount(0);
    await expect(tamano(page)).toHaveCount(0);
    await page.reload();
    await expect(quitar(page)).toBeVisible();
    guardado = await origen(page);
    // La API puede quitarle partes que no dibujan: se comparan los píxeles.
    expect(await mirar(page)).toEqual({ color: [255, 0, 0, 255], lado: 192 });
    expect(await colorEn(page, 0.5, 0.5)).toEqual([...AZUL, 255]);
    await captura(page, 'logo-guardado');
  });

  await test.step('reemplazar el logo, con una imagen que no es cuadrada', async () => {
    await elegirArchivo(page, 'ancho.png', pngDePrueba(400, VERDE, 100));
    await expect.poll(() => origen(page)).not.toBe(guardado);
    // Entra completa y centrada: verde al medio, fondo arriba y abajo.
    await expect.poll(() => colorEn(page, 0.5, 0.5)).toEqual([...VERDE, 255]);
    expect(await colorEn(page, 0.5, 0.1)).toEqual([255, 255, 255, 255]);
    expect(await colorEn(page, 0.02, 0.5)).toEqual([255, 255, 255, 255]);
    await guardar(page).click();
    await expect(page.getByText('Logo guardado.').last()).toBeVisible();
    await expect(tamano(page)).toHaveCount(0);
    await page.reload();
    await expect.poll(() => colorEn(page, 0.5, 0.5)).toEqual([...VERDE, 255]);
  });

  await test.step('quitar pide confirmar y vuelve al ícono de COREXA', async () => {
    await quitar(page).click();
    const dialogo = page.getByRole('dialog', { name: '¿Quitar el logo?' });
    await expect(dialogo.getByText(PREGUNTA)).toBeVisible();
    await captura(page, 'logo-quitar');
    await dialogo.getByRole('button', { name: 'Cancelar' }).click();
    await expect(quitar(page)).toBeVisible();
    await quitar(page).click();
    await dialogo.getByRole('button', { name: 'Sí, quitar' }).click();
    await expect(page.getByText('Logo quitado.')).toBeVisible();
    await expect(vista(page)).toHaveAttribute('src', ICONO_COREXA);
    await expect(quitar(page)).toHaveCount(0);
  });

  await test.step('el mismo archivo se puede volver a elegir después de quitar', async () => {
    await elegirArchivo(page, 'ancho.png', pngDePrueba(400, VERDE, 100));
    await expect(vista(page)).toHaveAttribute('src', /^data:/);
    await expect(page.locator('input[type="file"]')).toHaveValue('');
  });
});

test('un archivo que no sirve muestra un mensaje y no se envía nada', async ({ page }) => {
  const enviados: string[] = [];
  page.on('request', (pedido) => {
    if (pedido.url().endsWith(API_LOGO) && pedido.method() !== 'GET') {
      enviados.push(pedido.method());
    }
  });
  await abrirConfiguracion(page);

  const casos: [string, Buffer, string][] = [
    ['logo.png', Buffer.from('esto es un texto'), NO_LEIDA],
    ['logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), NO_LEIDA],
    ['foto.heic', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1'), NO_LEIDA],
    ['cortado.png', pngDePrueba(300, AZUL).subarray(0, 40), NO_LEIDA],
    ['enorme.png', pngDePrueba(8000, AZUL), NO_LEIDA],
    ['pesado.png', Buffer.alloc(10 * 1024 * 1024 + 1), 'Esa imagen pesa más de 10 MB.'],
  ];
  await casos.reduce(async (anterior, [nombre, contenido, mensaje]) => {
    await anterior;
    await test.step(nombre, async () => {
      // Una imagen buena en medio: el mensaje anterior desaparece.
      await elegirArchivo(page, 'bueno.png', pngDePrueba(50, AZUL));
      await expect(alerta(page)).toHaveCount(0);
      await elegirArchivo(page, nombre, contenido);
      await expect(alerta(page)).toHaveText(mensaje);
    });
  }, Promise.resolve());

  await captura(page, 'logo-archivo-malo');
  expect(enviados).toEqual([]);
});

test('una foto girada se respeta', async ({ page }) => {
  await abrirConfiguracion(page);
  // Un JPEG acostado (rojo a la izquierda, azul a la derecha) con EXIF que pide girarlo 90°.
  const base64 = await page.evaluate(() => {
    const lienzo = document.createElement('canvas');
    lienzo.width = 200;
    lienzo.height = 100;
    const contexto = lienzo.getContext('2d');
    if (contexto === null) return '';
    contexto.fillStyle = '#ff0000';
    contexto.fillRect(0, 0, 100, 100);
    contexto.fillStyle = '#0000ff';
    contexto.fillRect(100, 0, 100, 100);
    return lienzo.toDataURL('image/jpeg', 1).split(',')[1] ?? '';
  });
  const jpeg = Buffer.from(base64, 'base64');
  // APP1 con una sola entrada: Orientation (0x0112) = 6.
  const exif = Buffer.from(
    'ffe1002245786966000049492a00080000000100120103000100000006000000' + '00000000',
    'hex',
  );
  await elegirArchivo(
    page,
    'foto.jpg',
    Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]),
  );
  await expect(tamano(page)).toBeVisible();
  // Ya derecha: rojo arriba y azul abajo.
  await expect.poll(async () => (await colorEn(page, 0.5, 0.25))[0]).toBeGreaterThan(200);
  expect((await colorEn(page, 0.5, 0.75))[2]).toBeGreaterThan(200);
  expect(await colorEn(page, 0.15, 0.5)).toEqual([255, 255, 255, 255]);
});

test('un rechazo de la API se explica y no se envía dos veces', async ({ page }) => {
  await abrirConfiguracion(page);
  await elegirArchivo(page, 'logo.png', pngDePrueba(300, AZUL));
  await expect(tamano(page)).toBeVisible();

  const cors = {
    'access-control-allow-origin': URL_PANEL,
    'access-control-allow-credentials': 'true',
  };
  let estado = 400;
  let cuerpo: object = {};
  let pedidos = 0;
  let soltar: () => void = () => undefined;
  await page.route(RUTA, async (ruta) => {
    pedidos += 1;
    await new Promise<void>((resolver) => {
      soltar = resolver;
    });
    await ruta.fulfill({ status: estado, headers: cors, json: cuerpo });
  });

  const rechazo = async (codigo: number, error: object, mensaje: string) => {
    estado = codigo;
    cuerpo = { error };
    await guardar(page).click();
    await expect(guardar(page)).toBeDisabled();
    await expect(elegir(page)).toBeDisabled();
    await expect(tamano(page)).toBeDisabled();
    await guardar(page).click({ force: true });
    soltar();
    await expect(alerta(page)).toHaveText(mensaje);
    await expect(guardar(page)).toBeEnabled();
  };

  const general = 'Revisa los datos ingresados.';
  const detalles = [{ campo: 'icono192', mensaje: NO_USABLE }];
  await rechazo(400, { codigo: 'VALIDACION', mensaje: general, detalles }, NO_USABLE);
  await rechazo(400, { codigo: 'VALIDACION', mensaje: NO_USABLE }, NO_USABLE);
  await rechazo(413, { codigo: 'ERROR', mensaje: 'La solicitud es muy grande.' }, NO_USABLE);
  await captura(page, 'logo-rechazo');
  await rechazo(500, { codigo: 'ERROR', mensaje: 'Ocurrió un error.' }, 'Ocurrió un error.');
  expect(pedidos).toBe(4);
  // La imagen sigue elegida para reintentar.
  await expect(tamano(page)).toBeVisible();
});

test('si el logo no carga, el resto de Configuración sigue', async ({ page }) => {
  await page.route(RUTA, (ruta) =>
    ruta.fulfill({
      status: 500,
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: { error: { codigo: 'ERROR', mensaje: 'Ocurrió un error.' } },
    }),
  );
  await entrar(page, ADMIN_COSMOS);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Configuración');
  await expect(tarjeta(page).getByRole('alert')).toContainText('Ocurrió un error.');
  await expect(page.getByLabel('Días de gracia')).toBeVisible();
  await page.unroute(RUTA);
  await tarjeta(page).getByRole('button', { name: 'Reintentar' }).click();
  await expect(vista(page)).toHaveAttribute('src', ICONO_COREXA);
});

test('el staff puede subir y quitar el logo', async ({ page: admin, browser }) => {
  await entrar(admin, ADMIN_COSMOS);
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const page = await usuarioConSesion(admin, browser, 'staff', 'Recepción de Prueba');
  await irAlMenu(page, 'Configuración');
  await elegirArchivo(page, 'logo.png', pngDePrueba(300, VERDE));
  await expect(tamano(page)).toBeVisible();
  await guardar(page).click();
  await expect(page.getByText('Logo guardado.')).toBeVisible();
  await quitar(page).click();
  await page.getByRole('button', { name: 'Sí, quitar' }).click();
  await expect(page.getByText('Logo quitado.')).toBeVisible();
  await page.context().close();
});

test('el entrenador no ve Configuración', async ({ page, browser }) => {
  await entrar(page, ADMIN_COSMOS);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const entrenador = await usuarioConSesion(page, browser, 'entrenador', 'Entrenadora de Prueba');
  // En celular el menú está cerrado.
  const mas = entrenador.getByRole('button', { name: 'Más', exact: true });
  if (await mas.isVisible()) await mas.click();
  await expect(entrenador.getByRole('navigation', { name: 'Principal' })).toBeVisible();
  await expect(entrenador.getByRole('link', { name: 'Configuración' })).toHaveCount(0);
  await entrenador.context().close();
});
