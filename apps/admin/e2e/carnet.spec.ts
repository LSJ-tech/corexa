import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  calcularDigitoVerificador,
  diaDe,
  formatearFecha,
  hoyEnChile,
  sumarDias,
  textoWhatsappCarnet,
  type FechaISO,
} from '@corexa/shared';
import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { URL_API, URL_PANEL } from '../playwright.config';
import { ADMIN_COSMOS, entrar, entrarComoAdmin, irAlMenu, sinDesborde } from './datos';
import { usuarioConSesion } from './entrenador';
import { pngDePrueba } from './imagen';
import {
  abrirConfiguracion,
  elegirArchivo,
  guardar as guardarLogo,
  medirVisible,
  mirarImagen,
  quitar as quitarLogo,
} from './logo-panel';
import { comoMigrador } from './sembrar-rescate';

/**
 * Mi carnet: la página que el socio abre en su celular. Usa un plan comercial y un gimnasio
 * propios en cada ejecución (con cobro en línea simulado, para el botón de pagar). Los socios se
 * escriben directo en la base de tests: todo es ficticio.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-del-gimnasio-carnet-123';
const NO_DISPONIBLE = 'Este carnet no está disponible. Pide uno nuevo en recepción.';
const RECEPCION = 'Pasa por recepción';
const EN_LA_ENTRADA = 'Muéstralo en la entrada';
const AGREGAR = 'Agregar a tu pantalla de inicio';
const PASOS_IPHONE =
  'Toca Compartir y luego "Agregar a inicio". Si no aparece, abre esta página en Safari.';
const AGENTE_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const TELEFONO = { width: 360, height: 740 } as const;
const AZUL: [number, number, number] = [20, 90, 200];
const BLANCO: [number, number, number] = [255, 255, 255];
const COPIADO = 'Enlace copiado.';
const NO_COPIADO = 'No pudimos copiar el enlace. Selecciónalo y cópialo a mano.';
const AVISO_CAMBIO =
  'El QR de ahora, la tarjeta impresa y las fotos dejarán de servir de inmediato.';
const CUANDO_SOLO_QR =
  'Si perdió la tarjeta o anda circulando una foto de su QR. Su enlace y su ícono siguen sirviendo: mostrarán el QR nuevo la próxima vez que los abra.';
const CUANDO_QR_Y_ENLACE =
  'Si el enlace le llegó a otra persona o perdió el celular. Necesitará el enlace nuevo y agregar el ícono otra vez.';
const AVISO_CAMBIO_SIN_CARNET =
  'El código y la tarjeta anteriores dejarán de servir de inmediato. Hazlo si el socio los perdió o los prestó.';

// Se copia a un buffer propio: el que entrega Node puede venir compartido con otros datos.
const wasm = readFileSync(
  createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'),
);
prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });

interface Socio {
  id: string;
  nombre: string;
  codigoCarnet: string;
  codigoAcceso: string;
  vencimiento: FechaISO;
}

let gimnasio = '';
let correoAdmin = '';
const socios = new Map<string, Socio>();

const socio = (nombre: string): Socio => {
  const encontrado = socios.get(nombre);
  if (encontrado === undefined) throw new Error(`Falta sembrar a ${nombre}.`);
  return encontrado;
};
const rutaDe = (nombre: string) => `/carnet/${socio(nombre).codigoCarnet}`;

async function leerQr(png: Buffer): Promise<string[]> {
  const leidos = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'] });
  return leidos.map((leido) => leido.text);
}

const qr = (page: Page) => page.getByRole('img', { name: 'Código QR de acceso' });
const guardar = (page: Page) => page.getByRole('button', { name: 'Guardar imagen' });
const agregar = (page: Page) => page.getByRole('button', { name: AGREGAR });

async function captura(page: Page, nombre: string): Promise<void> {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const archivo = `${nombre}-${test.info().project.name}.png`;
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${archivo}`, fullPage: true });
}

/** Nada del carnet queda guardado en el celular. */
async function nadaGuardado(page: Page): Promise<void> {
  const guardado = await page.evaluate(async () =>
    JSON.stringify([
      Object.entries(localStorage),
      Object.entries(sessionStorage),
      await caches.keys(),
    ]),
  );
  expect(guardado).toBe('[[],[],[]]');
}

/** El carnet en el celular del socio, sin sesión. `preparar` corre antes de cargar la página. */
async function celular(
  browser: Browser,
  nombre: string,
  opciones: BrowserContextOptions = {},
  preparar?: () => void,
): Promise<Page> {
  const contexto = await browser.newContext({
    baseURL: URL_PANEL,
    viewport: TELEFONO,
    ...opciones,
  });
  const page = await contexto.newPage();
  if (preparar !== undefined) await page.addInitScript(preparar);
  await page.goto(rutaDe(nombre));
  return page;
}

const volverALaPagina = (page: Page) =>
  page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

/** Simula el aviso con que Chrome ofrece instalar. */
const ofrecerInstalacion = (page: Page) =>
  page.evaluate(() => {
    const evento = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(evento, {
      prompt: () => {
        document.body.dataset.instalacionPedida = 'si';
        return Promise.resolve();
      },
    });
    window.dispatchEvent(evento);
  });

/**
 * Socios con plan: al día, moroso, inactivo y dos a quienes se les cambia el código. Ana María y
 * Diego aceptaron WhatsApp; Berta tiene celular pero no lo aceptó; Pedro lo aceptó, pero está
 * inactivo.
 */
async function sembrarSocios(): Promise<void> {
  const hoy = hoyEnChile();
  const alDia = sumarDias(hoy, 40);
  const lista = [
    {
      nombre: 'Ana María',
      apellido: 'Ejemplo',
      vencimiento: alDia,
      activo: true,
      telefono: '+56911111111',
      whatsapp: true,
    },
    {
      nombre: 'Berta',
      apellido: 'Muestra',
      vencimiento: sumarDias(hoy, -45),
      activo: true,
      telefono: '+56922222222',
      whatsapp: false,
    },
    {
      nombre: 'Pedro',
      apellido: 'Inactivo',
      vencimiento: alDia,
      activo: false,
      telefono: '+56933333333',
      whatsapp: true,
    },
    {
      nombre: 'Camila',
      apellido: 'Ficticia',
      vencimiento: alDia,
      activo: true,
      telefono: null,
      whatsapp: false,
    },
    {
      nombre: 'Diego',
      apellido: 'Prueba',
      vencimiento: alDia,
      activo: true,
      telefono: '+56944444444',
      whatsapp: true,
    },
  ];
  await comoMigrador(async (cliente) => {
    for (const [indice, s] of lista.entries()) {
      const cuerpo = String(43_000_001 + indice);
      const { rows } = await cliente.query(
        `INSERT INTO socios (gimnasio_id, rut, nombre, apellido, activo, telefono,
                             acepta_whatsapp, acepta_whatsapp_en)
         VALUES ((SELECT gimnasio_id FROM usuarios WHERE email = $1), $2, $3, $4, $5, $6, $7,
                 CASE WHEN $7 THEN now() END)
         RETURNING id, codigo_carnet AS "codigoCarnet", codigo_acceso AS "codigoAcceso"`,
        [
          correoAdmin,
          `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`,
          s.nombre,
          s.apellido,
          s.activo,
          s.telefono,
          s.whatsapp,
        ],
      );
      const fila = rows[0] as unknown as Socio;
      await cliente.query(
        `INSERT INTO membresias
           (gimnasio_id, socio_id, plan_id, inicio, vencimiento, dia_pago, creado_por)
         SELECT u.gimnasio_id, $2, p.id, $3::date - 30, $3::date, $4, u.id
           FROM usuarios u JOIN planes p ON p.gimnasio_id = u.gimnasio_id
          WHERE u.email = $1`,
        [correoAdmin, fila.id, s.vencimiento, diaDe(s.vencimiento)],
      );
      socios.set(s.nombre, { ...fila, nombre: s.nombre, vencimiento: s.vencimiento });
    }
  });
}

test('el superadmin enciende Mi carnet en un gimnasio con cobro en línea', async ({
  browser,
  page,
}) => {
  test.setTimeout(240_000);
  const marca = `${String(Date.now())}-${test.info().project.name}`;
  gimnasio = `Gimnasio Carnet ${marca}`;
  correoAdmin = `admin.carnet.${marca}@example.com`;
  const planComercial = `Plan Carnet ${marca}`;

  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(planComercial);
  await nuevoPlan.getByLabel('Precio mensual').fill('49990');
  await nuevoPlan.getByLabel('Cobro en línea (plan Pro)').check();
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planComercial} se creó.`)).toBeVisible();

  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(correoAdmin);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  const respaldo = page.getByRole('dialog', { name: 'Contraseña temporal' });
  const temporal = (await respaldo.locator('p.select-all').innerText()).trim();
  await respaldo.getByRole('button', { name: 'Listo' }).click();

  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${planComercial} · $49.990 al mes` });
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();

  await page.getByRole('button', { name: 'Editar datos' }).click();
  const formulario = page.getByRole('dialog', { name: 'Editar gimnasio' });
  await formulario.getByRole('checkbox', { name: /Mi carnet/ }).check();
  await formulario.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText(`${gimnasio} se actualizó.`)).toBeVisible();

  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  const admin = await contexto.newPage();
  await entrar(admin, correoAdmin, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();

  await irAlMenu(admin, 'Planes');
  await admin.getByRole('button', { name: 'Nuevo plan' }).click();
  const planDeSocios = admin.getByRole('dialog');
  await planDeSocios.getByLabel('Nombre').fill('Mensual');
  await planDeSocios.getByLabel('Precio').fill('25000');
  await planDeSocios.getByRole('button', { name: 'Guardar' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: 'Mensual' })).toBeVisible();

  // Conecta su cuenta: la página de autorización de Mercado Pago es de mentira.
  await admin.route('https://pago.simulado/autorizar**', (ruta) => {
    const pedida = new URL(ruta.request().url());
    const vuelta = new URL(pedida.searchParams.get('redirect_uri') ?? '');
    vuelta.searchParams.set('code', 'codigo-simulado');
    vuelta.searchParams.set('state', pedida.searchParams.get('state') ?? '');
    return ruta.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<a href="${vuelta.href.replaceAll('&', '&amp;')}">Autorizar a Corexa</a>`,
    });
  });
  await irAlMenu(admin, 'Configuración');
  await admin.getByRole('button', { name: 'Conectar con Mercado Pago' }).click();
  await admin.getByRole('link', { name: 'Autorizar a Corexa' }).click();
  await expect(admin.getByText('Conectamos tu cuenta de Mercado Pago.')).toBeVisible();
  await admin.getByRole('switch', { name: /Cobro en línea/ }).click();
  await expect(admin.getByText('El cobro en línea quedó encendido.')).toBeVisible();
  await contexto.close();

  await sembrarSocios();
});

test('muestra el nombre de pila, el QR del socio y hasta cuándo vale su plan', async ({
  browser,
}) => {
  const page = await celular(browser, 'Ana María');
  const { codigoAcceso, vencimiento } = socio('Ana María');
  await expect(page.getByRole('heading', { level: 1, name: gimnasio })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByText('Hola, Ana', { exact: true })).toBeVisible();
  await expect(page.getByText('Ejemplo')).toHaveCount(0);
  await expect(page.getByText(EN_LA_ENTRADA)).toBeVisible();
  await expect(page.getByText(`Tu plan vence el ${formatearFecha(vencimiento)}`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pagar' })).toHaveCount(0);
  await expect(page).toHaveTitle('Mi carnet');

  await expect(qr(page)).toBeVisible();
  expect(await leerQr(await qr(page).screenshot())).toEqual([`CXA1:${codigoAcceso}`]);
  expect((await qr(page).boundingBox())?.width).toBeGreaterThanOrEqual(240);
  await sinDesborde(page);
  await captura(page, 'carnet-al-dia');
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesborde(page);
  await captura(page, 'carnet-al-dia-390');
  await page.setViewportSize({ width: 1280, height: 800 });
  await captura(page, 'carnet-al-dia-ancho');

  await nadaGuardado(page);
  await page.context().close();
});

test('el ícono abre el carnet y no el panel', async ({ page }) => {
  const ruta = rutaDe('Ana María');
  const respuesta = await page.request.get(ruta);
  expect(respuesta.headers()['referrer-policy']).toBe('no-referrer');
  expect(respuesta.headers()['x-robots-tag']).toContain('noindex');
  expect(respuesta.headers()['cache-control']).toMatch(/no-store|no-cache/);
  const html = await respuesta.text();
  expect(html.match(/rel="manifest"/g)).toHaveLength(1);
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Mi carnet"');

  await page.goto(ruta);
  await expect(qr(page)).toBeVisible();
  const enlace = page.locator('link[rel="manifest"]');
  await expect(enlace).toHaveCount(1);
  await expect(enlace).toHaveAttribute('href', `${ruta}/manifest.webmanifest`);

  const manifest = await page.request.get(`${ruta}/manifest.webmanifest`);
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()['content-type']).toContain('application/manifest+json');
  expect(manifest.headers()['cache-control']).toBe('no-store');
  expect(manifest.headers()['x-robots-tag']).toContain('noindex');
  expect(await manifest.json()).toMatchObject({
    name: 'Mi carnet',
    short_name: 'Mi carnet',
    id: ruta,
    start_url: ruta,
    scope: ruta,
    display: 'standalone',
  });
  // Los íconos se piden a la API por el código del carnet. Solo el de 512 es adaptable.
  const { icons } = (await (await page.request.get(`${ruta}/manifest.webmanifest`)).json()) as {
    icons: unknown;
  };
  expect(icons).toEqual([
    { src: iconoDe('Ana María', 192), sizes: '192x192', type: 'image/png' },
    { src: iconoDe('Ana María', 512), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  expect((await page.request.get('/carnet/corto/manifest.webmanifest')).status()).toBe(404);

  // El resto del panel sigue con el suyo.
  await page.goto('/login');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  expect(await (await page.request.get('/manifest.webmanifest')).json()).toMatchObject({
    name: 'Corexa Gym',
    start_url: '/',
  });
});

const iconoDe = (nombre: string, lado: number) =>
  `${URL_API}/v1/carnet/${socio(nombre).codigoCarnet}/icono/${String(lado)}`;

/** El logo que se ve arriba del carnet. */
const logo = (page: Page) => page.locator('main img[src*="/icono/"]');
const titulo = (page: Page) => page.getByRole('heading', { level: 1 });

/** Las direcciones de los íconos que declara la página abierta. */
const enlacesDe = (page: Page, rel: 'icon' | 'apple-touch-icon') =>
  page
    .locator(`link[rel="${rel}"]`)
    .evaluateAll((enlaces) => enlaces.map((enlace) => enlace.getAttribute('href') ?? ''));

const bytesDe = async (page: Page, url: string) => {
  const respuesta = await page.request.get(url);
  expect(respuesta.status()).toBe(200);
  return respuesta.body();
};

/** Lo que entregan los dos íconos del manifiesto y el de iPhone de un carnet abierto. */
async function iconosEntregados(page: Page, nombre: string): Promise<Buffer[]> {
  const manifest = await page.request.get(`${rutaDe(nombre)}/manifest.webmanifest`);
  const { icons } = (await manifest.json()) as { icons: { src: string }[] };
  expect(await enlacesDe(page, 'apple-touch-icon')).toEqual([iconoDe(nombre, 192)]);
  const iconos = await enlacesDe(page, 'icon');
  expect(iconos).toHaveLength(1);
  expect(iconos[0]).toMatch(/^\/icon\.svg/);
  const urls = [...icons.map((icono) => icono.src), ...(await enlacesDe(page, 'apple-touch-icon'))];
  return Promise.all(urls.map((url) => bytesDe(page, url)));
}

/** El ancho del QR y la altura a la que parte el nombre del gimnasio. */
async function medidas(page: Page): Promise<{ qr: number; titulo: number }> {
  await expect(qr(page)).toBeVisible();
  return {
    qr: (await qr(page).boundingBox())?.width ?? 0,
    titulo: (await titulo(page).boundingBox())?.y ?? 0,
  };
}

/** El administrador del gimnasio sube (o reemplaza) el logo desde Configuración. */
async function subirLogo(browser: Browser, color: [number, number, number]): Promise<void> {
  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  const page = await contexto.newPage();
  await abrirConfiguracion(page, correoAdmin, CLAVE_ADMIN);
  await elegirArchivo(page, 'logo.png', pngDePrueba(300, color));
  await guardarLogo(page).click();
  await expect(page.getByText('Logo guardado.')).toBeVisible();
  await contexto.close();
}

let sinLogo = { qr: 0, titulo: 0 };

test('sin logo el carnet se ve como siempre y los íconos son los de COREXA', async ({
  browser,
}) => {
  const page = await celular(browser, 'Ana María');
  sinLogo = await medidas(page);
  await expect(logo(page)).toHaveCount(0);
  const [de192, de512, deIphone] = await iconosEntregados(page, 'Ana María');
  const delPanel = await bytesDe(page, '/brand/icono-192.png');
  expect([de192, deIphone]).toEqual([delPanel, delPanel]);

  // El de 512 es el mismo ícono sobre blanco, dentro del círculo que muestra Android.
  const adaptable = `data:image/png;base64,${de512?.toString('base64') ?? ''}`;
  const esquinas = await Promise.all(
    [0, 1].flatMap((x) => [0, 1].map((y) => mirarImagen(page, adaptable, x, y))),
  );
  expect(esquinas).toEqual(Array(4).fill({ color: [...BLANCO, 255], lado: 512 }));
  const { radio } = await medirVisible(page, adaptable, BLANCO);
  expect(radio).toBeLessThanOrEqual(0.31);
  await sinDesborde(page);
  await captura(page, 'carnet-sin-logo');

  // El panel sigue con los suyos.
  await page.goto('/login');
  const [icono] = await enlacesDe(page, 'icon');
  const [apple] = await enlacesDe(page, 'apple-touch-icon');
  expect(icono).toMatch(/^\/icon\.svg/);
  expect(apple).toMatch(/^\/apple-icon\.png/);
  await page.context().close();
});

test('con logo, el carnet lo muestra y los íconos lo entregan', async ({ browser }) => {
  await subirLogo(browser, AZUL);
  const contexto = await browser.newContext({ baseURL: URL_PANEL, viewport: TELEFONO });
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on('pageerror', (error) => errores.push(error.message));
  page.on('console', (mensaje) => {
    if (mensaje.type() === 'error') errores.push(`${mensaje.text()} ${mensaje.location().url}`);
  });
  await page.goto(rutaDe('Ana María'));

  // La imagen viene de la API, que está en otro origen: tiene que cargar de verdad.
  await expect(logo(page)).toHaveAttribute('src', iconoDe('Ana María', 192));
  await expect(logo(page)).toHaveAttribute('alt', '');
  await expect(logo(page)).toHaveJSProperty('naturalWidth', 192);
  const foto = `data:image/png;base64,${(await logo(page).screenshot()).toString('base64')}`;
  expect((await mirarImagen(page, foto, 0.5, 0.5)).color).toEqual([...AZUL, 255]);
  const caja = await logo(page).boundingBox();
  expect(caja).toMatchObject({ width: 72, height: 72 });
  const conLogo = await medidas(page);
  expect((caja?.y ?? 0) + 72).toBeLessThanOrEqual(conLogo.titulo);
  expect(conLogo.qr).toBe(sinLogo.qr);
  await sinDesborde(page);
  await captura(page, 'carnet-con-logo');

  let guardados: Buffer[] = [];
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT icono_192, icono_512 FROM logos_gimnasio
        WHERE gimnasio_id = (SELECT gimnasio_id FROM usuarios WHERE email = $1)`,
      [correoAdmin],
    );
    const fila = rows[0] as unknown as { icono_192: Buffer; icono_512: Buffer };
    guardados = [fila.icono_192, fila.icono_512, fila.icono_192];
  });
  expect(await iconosEntregados(page, 'Ana María')).toEqual(guardados);
  await nadaGuardado(page);
  // El 401 de siempre: sin sesión, el panel intenta recuperarla en todas sus páginas.
  expect(errores.filter((texto) => !texto.endsWith('/v1/auth/refresh'))).toEqual([]);
  await contexto.close();
});

test('un socio inactivo también ve el logo', async ({ browser }) => {
  const page = await celular(browser, 'Pedro');
  await expect(page.getByText(RECEPCION)).toBeVisible();
  await expect(logo(page)).toHaveJSProperty('naturalWidth', 192);
  await page.context().close();
});

test('si la imagen del logo falla, el carnet se ve completo y sin hueco', async ({ browser }) => {
  const contexto = await browser.newContext({ baseURL: URL_PANEL, viewport: TELEFONO });
  const page = await contexto.newPage();
  await page.route(`${URL_API}/v1/carnet/*/icono/*`, (ruta) => ruta.abort());
  const fallo = page.waitForEvent('requestfailed', (pedido) => pedido.url().includes('/icono/'));
  await page.goto(rutaDe('Ana María'));
  await fallo;
  await expect(logo(page)).toHaveCount(0);
  expect(await medidas(page)).toEqual(sinLogo);
  await expect(guardar(page)).toBeVisible();
  await contexto.close();
});

test('un logo de fondo blanco se distingue, y al quitarlo sale del carnet', async ({ browser }) => {
  await subirLogo(browser, BLANCO);
  const page = await celular(browser, 'Ana María');
  await expect(logo(page)).toHaveJSProperty('naturalWidth', 192);
  // Sobre la tarjeta blanca, solo el borde lo delimita.
  await expect(logo(page)).not.toHaveCSS('box-shadow', 'none');
  await captura(page, 'carnet-logo-blanco');

  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  const admin = await contexto.newPage();
  await abrirConfiguracion(admin, correoAdmin, CLAVE_ADMIN);
  await quitarLogo(admin).click();
  await admin.getByRole('button', { name: 'Sí, quitar' }).click();
  await expect(admin.getByText('Logo quitado.')).toBeVisible();
  await contexto.close();

  // Con la página abierta: al volver a ella se entera.
  await volverALaPagina(page);
  await expect(logo(page)).toHaveCount(0);
  await expect(qr(page)).toBeVisible();
  await page.context().close();
});

test('guardar la imagen descarga un PNG con el QR', async ({ browser }) => {
  const page = await celular(browser, 'Ana María');
  const descarga = page.waitForEvent('download');
  await guardar(page).click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toBe('mi-carnet.png');
  const png = readFileSync(await archivo.path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  // El ancho del PNG (bytes 16 a 19): nítido aunque se agrande.
  expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(800);
  expect(await leerQr(png)).toEqual([`CXA1:${socio('Ana María').codigoAcceso}`]);
  await page.context().close();
});

test('en iPhone guarda con la hoja de compartir y cancelarla no muestra un error', async ({
  browser,
}) => {
  const page = await celular(browser, 'Ana María', { userAgent: AGENTE_IPHONE }, () => {
    Object.assign(navigator, {
      canShare: () => true,
      share: (datos: { files: File[] }) => {
        document.body.dataset.compartido = datos.files.map((f) => `${f.name} ${f.type}`).join();
        return Promise.reject(new DOMException('cancelado', 'AbortError'));
      },
    });
  });
  let descargas = 0;
  const errores: string[] = [];
  page.on('download', () => (descargas += 1));
  page.on('pageerror', (error) => errores.push(error.message));
  await guardar(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-compartido', 'mi-carnet.png image/png');
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0);
  await expect(qr(page)).toBeVisible();
  expect(descargas).toBe(0);
  expect(errores).toEqual([]);
  await page.context().close();
});

test('a quien debe le dice cuándo venció y Pagar lleva a su enlace de pago', async ({
  browser,
}) => {
  const page = await celular(browser, 'Berta');
  const { vencimiento } = socio('Berta');
  await expect(page.getByText(`Tu plan venció el ${formatearFecha(vencimiento)}`)).toBeVisible();
  await expect(qr(page)).toBeVisible();
  const pagar = page.getByRole('link', { name: 'Pagar' });
  await expect(pagar).toHaveAttribute('href', new RegExp(`^${URL_PANEL}/pagar/[\\w-]{22}$`));
  await expect(pagar).not.toHaveAttribute('target', /./);
  await sinDesborde(page);
  await captura(page, 'carnet-vencido');
  await pagar.click();
  await expect(page).toHaveURL(/\/pagar\//);
  await expect(page.getByText('Hola, Berta.')).toBeVisible();
  await page.context().close();
});

test('un socio inactivo pasa por recepción, sin QR', async ({ browser }) => {
  const page = await celular(browser, 'Pedro');
  await expect(page.getByText('Hola, Pedro', { exact: true })).toBeVisible();
  await expect(page.getByText(RECEPCION)).toBeVisible();
  await expect(qr(page)).toHaveCount(0);
  await expect(guardar(page)).toHaveCount(0);
  await captura(page, 'carnet-inactivo');
  await page.context().close();
});

test('sin conexión ofrece reintentar, y al volver no borra el QR que ya se veía', async ({
  browser,
}) => {
  const contexto = await browser.newContext({ baseURL: URL_PANEL, viewport: TELEFONO });
  const page = await contexto.newPage();
  const api = `${URL_API}/v1/carnet/*`;
  await page.route(api, (ruta) => ruta.abort());
  await page.goto(rutaDe('Ana María'));
  await expect(page.getByRole('alert').filter({ hasText: 'No pudimos conectar' })).toBeVisible();
  await captura(page, 'carnet-sin-conexion');
  await page.unroute(api);
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(qr(page)).toBeVisible();

  await page.route(api, (ruta) => ruta.abort());
  const fallo = page.waitForEvent('requestfailed');
  await volverALaPagina(page);
  await fallo;
  await expect(qr(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
  await contexto.close();
});

test('al cambiar el código, el enlace anterior deja de mostrar el QR', async ({ browser }) => {
  const page = await celular(browser, 'Camila');
  await expect(qr(page)).toBeVisible();
  await comoMigrador(async (cliente) => {
    await cliente.query(
      'UPDATE socios SET codigo_carnet = generar_codigo_acceso() WHERE codigo_carnet = $1',
      [socio('Camila').codigoCarnet],
    );
  });
  // Con la página abierta: al volver a ella se entera.
  await volverALaPagina(page);
  await expect(page.getByText(NO_DISPONIBLE)).toBeVisible();
  await expect(qr(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(NO_DISPONIBLE)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Mi carnet' })).toBeVisible();
  await captura(page, 'carnet-no-disponible');
  await page.context().close();
});

test('en Android ofrece agregarlo solo si el navegador lo permite', async ({ browser }) => {
  const page = await celular(browser, 'Ana María');
  // El "Ahora no" del panel no le importa al carnet.
  await page.evaluate(() => {
    localStorage.setItem('corexa-instalar-descartado', new Date().toDateString());
  });
  await page.reload();
  await expect(qr(page)).toBeVisible();
  await expect(agregar(page)).toHaveCount(0);
  await ofrecerInstalacion(page);
  await captura(page, 'carnet-instalar-android');
  await agregar(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-instalacion-pedida', 'si');
  await expect(agregar(page)).toHaveCount(0);
  await page.context().close();
});

test('en iPhone muestra los pasos para agregarlo', async ({ browser }) => {
  const page = await celular(browser, 'Ana María', { userAgent: AGENTE_IPHONE });
  await expect(page.getByText(PASOS_IPHONE)).toBeVisible();
  await expect(page.getByText(AGREGAR)).toBeVisible();
  await expect(agregar(page)).toHaveCount(0);
  await sinDesborde(page);
  await captura(page, 'carnet-iphone');
  await page.context().close();
});

test('ya instalado no ofrece instalar', async ({ browser }) => {
  const page = await celular(browser, 'Ana María', { userAgent: AGENTE_IPHONE }, () => {
    Object.defineProperty(navigator, 'standalone', { get: () => true });
  });
  await expect(qr(page)).toBeVisible();
  await ofrecerInstalacion(page);
  await expect(page.getByText(AGREGAR)).toHaveCount(0);
  await expect(page.getByText(PASOS_IPHONE)).toHaveCount(0);
  await page.context().close();
});

/** La tarjeta del código en la ficha, según su título. */
const tarjetaDe = (page: Page, titulo: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: titulo, exact: true }) });

const copiarEnlace = (tarjeta: Locator) => tarjeta.getByRole('button', { name: 'Copiar enlace' });
const porWhatsapp = (tarjeta: Locator) =>
  tarjeta.getByRole('link', { name: /Enviar por WhatsApp/ });
const enlaceDe = (nombre: string) => `${URL_PANEL}${rutaDe(nombre)}`;

async function abrirFicha(page: Page, nombre: string): Promise<Locator> {
  await page.goto(`/socios/${socio(nombre).id}`);
  const tarjeta = tarjetaDe(page, 'Mi carnet');
  await expect(tarjeta.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  return tarjeta;
}

/** Copia con el botón y entrega lo que quedó en el portapapeles. */
async function copiado(page: Page, tarjeta: Locator): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // El aviso de una copia anterior dura unos segundos: hay que esperar a que se vaya.
  await expect(page.getByText(COPIADO)).toHaveCount(0);
  await copiarEnlace(tarjeta).click();
  await expect(page.getByText(COPIADO)).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

const mensajeDe = (nombre: string, url: string) => textoWhatsappCarnet({ nombre, gimnasio, url });

async function esperarWhatsapp(tarjeta: Locator, telefono: string, texto: string): Promise<void> {
  const enlace = porWhatsapp(tarjeta);
  await expect(enlace).toHaveAttribute(
    'href',
    `https://wa.me/${telefono}?text=${encodeURIComponent(texto)}`,
  );
  await expect(enlace).toHaveAttribute('target', '_blank');
  await expect(enlace).toHaveAttribute('rel', 'noopener noreferrer');
}

async function abreElCarnet(browser: Browser, url: string, saludo: string): Promise<void> {
  const contexto = await browser.newContext({ viewport: TELEFONO });
  const page = await contexto.newPage();
  await page.goto(url);
  await expect(page.getByText(saludo, { exact: true })).toBeVisible();
  await expect(qr(page)).toBeVisible();
  await contexto.close();
}

test('desde la ficha se copia el enlace y abre el carnet del socio', async ({ browser, page }) => {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const tarjeta = await abrirFicha(page, 'Ana María');
  await expect(page.getByRole('heading', { name: 'Código de acceso' })).toHaveCount(0);
  // A la vista y seleccionable, para copiarlo a mano.
  await expect(tarjeta.getByText(enlaceDe('Ana María'), { exact: true })).toBeVisible();
  const url = await copiado(page, tarjeta);
  expect(url).toBe(enlaceDe('Ana María'));
  await abreElCarnet(browser, url, 'Hola, Ana');

  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('sin permiso'));
  });
  await copiarEnlace(tarjeta).click();
  await expect(page.getByText(NO_COPIADO)).toBeVisible();

  await sinDesborde(page);
  await captura(page, 'ficha-mi-carnet');
  await page.setViewportSize(TELEFONO);
  await sinDesborde(page);
  await captura(page, 'ficha-mi-carnet-360');
});

test('WhatsApp lleva el mensaje listo, solo a quien lo aceptó y está activo', async ({ page }) => {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const tarjeta = await abrirFicha(page, 'Ana María');
  await esperarWhatsapp(tarjeta, '56911111111', mensajeDe('Ana María', enlaceDe('Ana María')));

  for (const nombre of ['Berta', 'Pedro', 'Camila']) {
    const otra = await abrirFicha(page, nombre);
    await expect(copiarEnlace(otra)).toBeVisible();
    await expect(porWhatsapp(otra)).toHaveCount(0);
  }
});

test('un entrenador cambia el código: el enlace nuevo reemplaza al anterior', async ({
  browser,
  page,
}) => {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const entrenador = await usuarioConSesion(page, browser, 'entrenador', 'Entrenadora de Prueba');
  const tarjeta = await abrirFicha(entrenador, 'Diego');
  const anterior = await copiado(entrenador, tarjeta);
  expect(anterior).toBe(enlaceDe('Diego'));

  await tarjeta.getByRole('button', { name: 'Cambiar código' }).click();
  const dialogo = entrenador.getByRole('dialog', { name: '¿Cambiar el código?' });
  await expect(dialogo.getByText(AVISO_CAMBIO, { exact: true })).toBeVisible();
  const soloQr = dialogo.getByRole('button', { name: 'Cambiar solo el QR' });
  const losDos = dialogo.getByRole('button', { name: 'Cambiar QR y enlace' });
  await expect(soloQr).toHaveAccessibleDescription(CUANDO_SOLO_QR);
  await expect(losDos).toHaveAccessibleDescription(CUANDO_QR_Y_ENLACE);
  // Ninguna viene elegida: un Enter por descuido cancela.
  await expect(dialogo.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await sinDesborde(entrenador);
  await captura(entrenador, 'ventana-cambiar-codigo');
  const pantalla = entrenador.viewportSize();
  await entrenador.setViewportSize({ width: 390, height: 844 });
  await sinDesborde(entrenador);
  await captura(entrenador, 'ventana-cambiar-codigo-390');
  if (pantalla !== null) await entrenador.setViewportSize(pantalla);
  await losDos.click();
  await expect(
    entrenador.getByText('QR y enlace cambiados. Los anteriores ya no sirven.'),
  ).toBeVisible();
  await expect(tarjeta.getByText(anterior, { exact: true })).toHaveCount(0);

  const nuevo = await copiado(entrenador, tarjeta);
  expect(nuevo).not.toBe(anterior);
  expect(nuevo).toMatch(new RegExp(`^${URL_PANEL}/carnet/`));
  await expect(tarjeta.getByText(nuevo, { exact: true })).toBeVisible();
  await esperarWhatsapp(tarjeta, '56944444444', mensajeDe('Diego', nuevo));
  await abreElCarnet(browser, nuevo, 'Hola, Diego');

  const viejo = await browser.newPage();
  await viejo.goto(anterior);
  await expect(viejo.getByText(NO_DISPONIBLE)).toBeVisible();
  await viejo.context().close();
  await entrenador.context().close();
});

test('al cambiar solo el QR, el enlace sigue y el carnet abierto muestra el nuevo', async ({
  browser,
  page,
}) => {
  const carnet = await celular(browser, 'Ana María');
  await expect(qr(carnet)).toBeVisible();
  const qrAnterior = await leerQr(await qr(carnet).screenshot());
  expect(qrAnterior).toEqual([`CXA1:${socio('Ana María').codigoAcceso}`]);

  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const tarjeta = await abrirFicha(page, 'Ana María');
  const anterior = await copiado(page, tarjeta);

  await tarjeta.getByRole('button', { name: 'Cambiar código' }).click();
  await page.getByRole('button', { name: 'Cambiar solo el QR' }).click();
  await expect(
    page.getByText('QR cambiado. Su enlace y su ícono muestran el nuevo.'),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await copiado(page, tarjeta)).toBe(anterior);

  await volverALaPagina(carnet);
  let guardado = '';
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query('SELECT codigo_acceso FROM socios WHERE id = $1', [
      socio('Ana María').id,
    ]);
    guardado = `CXA1:${(rows[0] as unknown as { codigo_acceso: string }).codigo_acceso}`;
  });
  expect([guardado]).not.toEqual(qrAnterior);
  // El QR se vuelve a dibujar en la página: la foto se reintenta hasta que sea el nuevo.
  await expect(async () => {
    expect(await leerQr(await qr(carnet).screenshot())).toEqual([guardado]);
  }).toPass({ timeout: 15_000 });
  await carnet.context().close();
});

test('con Mi carnet apagado la ficha queda como antes', async ({ page }) => {
  // Un socio del seed que podría recibir WhatsApp: la ausencia del botón es por la función.
  let id = '';
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      `SELECT s.id FROM socios s
        WHERE s.gimnasio_id = (SELECT gimnasio_id FROM usuarios WHERE email = $1)
          AND s.activo AND s.eliminado_en IS NULL AND s.acepta_whatsapp
          AND s.telefono LIKE '+569%'
        ORDER BY s.id LIMIT 1`,
      [ADMIN_COSMOS],
    );
    id = (rows[0] as unknown as { id: string }).id;
  });
  await entrarComoAdmin(page);
  await page.goto(`/socios/${id}`);
  const tarjeta = tarjetaDe(page, 'Código de acceso');
  await expect(tarjeta.getByRole('img', { name: 'Código QR de acceso' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mi carnet' })).toHaveCount(0);
  await expect(tarjeta.getByRole('link', { name: 'Imprimir tarjeta' })).toBeVisible();
  await expect(tarjeta.getByRole('button')).toHaveText(['Enviar por correo', 'Cambiar código']);
  await expect(porWhatsapp(tarjeta)).toHaveCount(0);
  await expect(tarjeta.getByText('/carnet/')).toHaveCount(0);
  await tarjeta.getByRole('button', { name: 'Cambiar código' }).click();
  await expect(page.getByText(AVISO_CAMBIO_SIN_CARNET, { exact: true })).toBeVisible();
});
