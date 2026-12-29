import { expect, test, type Page } from '@playwright/test';
import { URL_PANEL } from '../playwright.config';
import { ADMIN_COSMOS, entrar, irAlMenu, sinDesborde } from './datos';
import { usuarioConSesion } from './entrenador';
import { pngDePrueba, pngPintado } from './imagen';
import {
  abrirConfiguracion,
  elegir,
  elegirArchivo,
  guardar,
  medirVisible,
  mirarImagen,
  quitar,
  vista,
  vistaAndroid,
} from './logo-panel';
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
const BLANCO: [number, number, number] = [255, 255, 255];
const NEGRO: [number, number, number] = [0, 0, 0];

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
const fondo = (page: Page) => page.getByLabel('Color de fondo');
const tamano = (page: Page) => page.getByLabel('Tamaño');
const alerta = (page: Page) => tarjeta(page).getByRole('alert');

/** El color de un punto de la vista previa y el lado real del PNG. */
const mirar = async (page: Page, x = 0, y = 0) =>
  mirarImagen(page, (await origen(page)) ?? '', x, y);

const colorEn = async (page: Page, x = 0, y = 0) => (await mirar(page, x, y)).color;
const origen = (page: Page) => vista(page).getAttribute('src');
const origenAndroid = async (page: Page) => (await vistaAndroid(page).getAttribute('src')) ?? '';

/** Lo visible de la imagen de Android, contra el color de su fondo. */
const medirAndroid = async (page: Page, color = BLANCO) =>
  medirVisible(page, await origenAndroid(page), color);

/** Todo dentro del 61 % central, llenándolo y centrado. */
async function llenaElCirculo(page: Page, color = BLANCO): Promise<void> {
  const { radio, centro, lado } = await medirAndroid(page, color);
  expect(lado).toBe(512);
  expect(radio).toBeLessThanOrEqual(0.31);
  expect(radio).toBeGreaterThan(0.29);
  expect(centro[0]).toBeCloseTo(0.5, 1);
  expect(centro[1]).toBeCloseTo(0.5, 1);
}

/** Elige una imagen y espera a que la vista de Android deje de ser la anterior. */
async function elegirYEsperar(page: Page, nombre: string, contenido: Buffer): Promise<void> {
  const hay = (await vistaAndroid(page).count()) > 0;
  const anterior = hay ? await origenAndroid(page) : '';
  await elegirArchivo(page, nombre, contenido);
  await expect(vistaAndroid(page)).toBeVisible();
  await expect.poll(() => origenAndroid(page)).not.toBe(anterior);
}

/** El ancho más chico que se admite, con las dos vistas a la vista. */
async function sinDesbordeA360(page: Page): Promise<void> {
  const antes = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  await sinDesborde(page);
  if (process.env.DIR_CAPTURAS !== undefined) {
    // Desde arriba: con la página corrida, la barra fija taparía las vistas en la foto.
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    const archivo = `logo-360-${test.info().project.name}.png`;
    await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
  }
  if (antes !== null) await page.setViewportSize(antes);
}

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
    await expect(vistaAndroid(page)).toHaveCount(0);
    await expect(tarjeta(page).getByText('Mi carnet', { exact: true })).toBeVisible();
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
    await expect(vistaAndroid(page)).toBeVisible();
    await expect(tarjeta(page).getByText('iPhone', { exact: true })).toBeVisible();
    await expect(tarjeta(page).getByText('Android', { exact: true })).toBeVisible();
    await sinDesbordeA360(page);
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
    const enviadoAndroid = await origenAndroid(page);
    const pedido = page.waitForRequest((r) => r.url().endsWith(API_LOGO) && r.method() === 'PUT');
    await guardar(page).click();
    const cuerpo = (await pedido).postDataJSON() as { icono192: string; icono512: string };
    // Lo que se veía es exactamente lo que se envía, y van los dos tamaños.
    expect(`data:image/png;base64,${cuerpo.icono192}`).toBe(enviado);
    expect(`data:image/png;base64,${cuerpo.icono512}`).toBe(enviadoAndroid);
    expect(anchoDePng(cuerpo.icono512)).toBe(512);
    await expect(page.getByText('Logo guardado.')).toBeVisible();
    await expect(fondo(page)).toHaveCount(0);
    await expect(tamano(page)).toHaveCount(0);
    await expect(vistaAndroid(page)).toHaveCount(0);
    await page.reload();
    await expect(quitar(page)).toBeVisible();
    await expect(vistaAndroid(page)).toHaveCount(0);
    guardado = await origen(page);
    // La API puede quitarle partes que no dibujan: se comparan los píxeles.
    expect(await mirar(page)).toEqual({ color: [255, 0, 0, 255], lado: 192 });
    expect(await colorEn(page, 0.5, 0.5)).toEqual([...AZUL, 255]);
    await captura(page, 'logo-guardado');
  });

  await test.step('reemplazar el logo, con una imagen grande que no es cuadrada', async () => {
    await elegirArchivo(page, 'ancho.png', pngDePrueba(4000, VERDE, 1000));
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
    // Con teclado se sigue desde ahí: el botón que abrió la pregunta ya no está.
    await expect(elegir(page)).toBeFocused();
  });

  await test.step('el mismo archivo se puede volver a elegir después de quitar', async () => {
    await elegirArchivo(page, 'ancho.png', pngDePrueba(400, VERDE, 100));
    await expect(vista(page)).toHaveAttribute('src', /^data:/);
    await expect(page.locator('input[type="file"]')).toHaveValue('');
  });
});

test('en Android el logo llena el círculo y no se corta', async ({ page }) => {
  await abrirConfiguracion(page);
  const circulo = (x: number, y: number) => (Math.hypot(x - 150, y - 150) <= 100 ? AZUL : BLANCO);
  const esquina = (x: number, y: number) => x >= 20 && x < 80 && y >= 20 && y < 80;
  // Suciedad de hasta 12 por canal, como el halo de un JPG.
  const sucio = (x: number, y: number): [number, number, number] => [
    255 - ((x * 7 + y * 13) % 13),
    255 - ((x * 11 + y * 3) % 13),
    255 - ((x * 5 + y * 17) % 13),
  ];
  const casos: [string, Buffer][] = [
    ['circulo.png', pngPintado(300, 300, circulo)],
    // Lo transparente no cuenta, aunque guarde el mismo color debajo.
    [
      'transparente.png',
      pngPintado(300, 300, (x, y) => [...VERDE, circulo(x, y) === AZUL ? 255 : 0]),
    ],
    ['cuadrado.png', pngDePrueba(300, AZUL)],
    ['alargado.png', pngDePrueba(4000, VERDE, 1000)],
    ['esquina.png', pngPintado(400, 400, (x, y) => (esquina(x, y) ? AZUL : BLANCO))],
    ['sucio.png', pngPintado(400, 400, (x, y) => (esquina(x, y) ? AZUL : sucio(x, y)))],
  ];
  await casos.reduce(async (anterior, [nombre, contenido]) => {
    await anterior;
    await test.step(nombre, async () => {
      await elegirYEsperar(page, nombre, contenido);
      await llenaElCirculo(page);
    });
  }, Promise.resolve());
  await captura(page, 'logo-margen-sucio');
});

test('el fondo del mismo color que el margen no cuenta', async ({ page }) => {
  await abrirConfiguracion(page);
  const alMedio = (v: number) => v >= 150 && v < 250;
  await elegirYEsperar(
    page,
    'negro.png',
    pngPintado(400, 400, (x, y) => (alMedio(x) && alMedio(y) ? AZUL : NEGRO)),
  );
  // Sobre blanco, el negro es parte del logo.
  await llenaElCirculo(page);
  const conBlanco = await origenAndroid(page);
  await fondo(page).fill('#000000');
  await expect.poll(() => origenAndroid(page)).not.toBe(conBlanco);
  await llenaElCirculo(page, NEGRO);
  await captura(page, 'logo-fondo-negro');
});

test('el tamaño no saca el logo del círculo', async ({ page }) => {
  await abrirConfiguracion(page);
  await elegirYEsperar(page, 'logo.png', pngDePrueba(300, AZUL));
  const inicial = await origenAndroid(page);
  const delIphone = await origen(page);
  await tamano(page).fill('140');
  // Las dos vistas cambian juntas: cuando la del iPhone es otra, la de Android ya está al día.
  await expect.poll(() => origen(page)).not.toBe(delIphone);
  expect(await origenAndroid(page)).toBe(inicial);
  await tamano(page).fill('60');
  await expect.poll(() => origenAndroid(page)).not.toBe(inicial);
  const { radio } = await medirAndroid(page);
  expect(radio).toBeGreaterThan(0.2);
  expect(radio).toBeLessThan(0.22);
});

test('un logo del color del fondo no rompe nada', async ({ page }) => {
  await abrirConfiguracion(page);
  await elegirArchivo(page, 'blanco.png', pngDePrueba(300, BLANCO));
  await expect(vista(page)).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(vistaAndroid(page)).toHaveAttribute('src', /^data:image\/png;base64,/);
  await guardar(page).click();
  await expect(page.getByText('Logo guardado.')).toBeVisible();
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
