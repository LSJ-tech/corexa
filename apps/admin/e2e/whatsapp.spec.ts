import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calcularDigitoVerificador,
  hoyEnChile,
  MENSAJES_WHATSAPP,
  sumarDias,
  TEXTO_PROBLEMA_WHATSAPP,
  TEXTO_PROBLEMA_WHATSAPP_COREXA,
} from '@corexa/shared';
import { expect, test, type Page } from '@playwright/test';
import { SECRETO_META_E2E, URL_API, URL_PANEL } from '../playwright.config';
import { entrar, irAlMenu, sinDesborde } from './datos';
import { usuarioConSesion } from './entrenador';
import { comoMigrador } from './sembrar-rescate';

/**
 * WhatsApp automático de punta a punta con Meta simulado (`WHATSAPP_MODO=fake`). La página
 * `conectar.corexa.cl` es la de verdad (`apps/conectar`, con sus cabeceras), compilada con
 * identificadores ficticios; el programa de Facebook se reemplaza en el navegador y lo que avisa
 * Meta (aprobaciones, entregas y fallas) llega como avisos firmados. Nunca se llama a Facebook.
 */

test.describe.configure({ mode: 'serial' });

const CLAVE_ADMIN = 'una-clave-del-gimnasio-whatsapp-123';
const URL_CONECTAR = 'https://conectar.corexa.cl';
const URL_VUELTA = 'https://app.corexa.cl/configuracion/whatsapp/conectado';
const CELULAR = '9 8765 4321';
const CASILLA_PLAN = 'WhatsApp automático (plan Pro)';
const CARPETA_CONECTAR = fileURLToPath(new URL('../../conectar/', import.meta.url));

let gimnasio = '';
let correoAdmin = '';
let wabaId = '';
let compilado = '';
let planBasico = '';
let planPro = '';

const numeroId = () => `${wabaId}01`;

/** Con DIR_CAPTURAS definida, guarda una captura en escritorio y otra a 360 px. */
async function capturar(page: Page, nombre: string): Promise<void> {
  const original = page.viewportSize() ?? { width: 1280, height: 800 };
  const proyecto = test.info().project.name;
  for (const ancho of [360, original.width]) {
    await page.setViewportSize({ width: ancho, height: original.height });
    await sinDesborde(page);
    if (process.env.DIR_CAPTURAS !== undefined) {
      // Solo en el panel: la página de conexión no admite estilos agregados (su CSP).
      if (page.url().startsWith(URL_PANEL)) {
        await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
      }
      await page.screenshot({
        path: `${process.env.DIR_CAPTURAS}/${nombre}-${proyecto}-${String(ancho)}.png`,
        fullPage: true,
      });
    }
  }
}

/** Las mismas cabeceras de `_headers`: lo que la CSP bloquee en producción falla aquí. */
function cabecerasConectar(): Record<string, string> {
  const lineas = readFileSync(join(CARPETA_CONECTAR, 'publico/_headers'), 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter((linea) => linea.includes(':'));
  return Object.fromEntries(
    lineas.map((linea) => {
      const corte = linea.indexOf(':');
      return [linea.slice(0, corte).trim(), linea.slice(corte + 1).trim()];
    }),
  );
}

const TIPOS: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** El programa de Facebook de mentira: termina como diga `desenlace`. */
function facebookFalso(desenlace: 'termina' | 'cancela'): string {
  const avisar = (datos: object) =>
    `window.dispatchEvent(new MessageEvent('message', {
       origin: 'https://www.facebook.com', data: ${JSON.stringify(JSON.stringify(datos))} }));`;
  const numero = { phone_number_id: numeroId(), waba_id: wabaId };
  const pasos = {
    termina: `${avisar({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: numero })}
      responder({ authResponse: { code: 'codigo-simulado' } });`,
    cancela: `${avisar({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: { current_step: 'PHONE_NUMBER_SETUP' } })}
      responder({ authResponse: null });`,
  };
  return `window.FB = {
    init() {},
    login(responder, opciones) {
      if (opciones.config_id !== '2000000002' || opciones.response_type !== 'code') return;
      ${pasos[desenlace]}
    },
  };
  window.fbAsyncInit();`;
}

/** Sirve la página de conexión, el Facebook de mentira y la vuelta al panel de producción. */
async function simularMeta(page: Page, desenlace: 'termina' | 'cancela'): Promise<string[]> {
  const pedidosAFacebook: string[] = [];
  await page.route(`${URL_CONECTAR}/**`, (ruta) => {
    const camino = new URL(ruta.request().url()).pathname;
    const archivo = camino === '/' ? 'index.html' : camino.slice(1);
    const carpeta = archivo.startsWith('js/') ? compilado : join(CARPETA_CONECTAR, 'publico');
    return ruta.fulfill({
      headers: cabecerasConectar(),
      contentType: TIPOS[extname(archivo)] ?? 'application/octet-stream',
      body: readFileSync(join(carpeta, archivo.replace(/^js\//, ''))),
    });
  });
  await page.route('https://connect.facebook.net/**', (ruta) => {
    pedidosAFacebook.push(ruta.request().url());
    return ruta.fulfill({ contentType: 'text/javascript', body: facebookFalso(desenlace) });
  });
  // La página vuelve siempre a producción: de ahí se pasa al panel de la prueba.
  await page.route(`${URL_VUELTA}**`, (ruta) =>
    ruta.fulfill({
      contentType: 'text/html',
      body: `<script>location.replace('${URL_PANEL}/configuracion/whatsapp/conectado' + location.hash)</script>`,
    }),
  );
  return pedidosAFacebook;
}

/** Un aviso de Meta, firmado como los de verdad. */
async function avisoDeMeta(page: Page, campo: string, valor: object): Promise<void> {
  const cuerpo = Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: wabaId, changes: [{ field: campo, value: valor }] }],
    }),
  );
  const firma = createHmac('sha256', SECRETO_META_E2E).update(cuerpo).digest('hex');
  const respuesta = await page.request.post(`${URL_API}/v1/whatsapp/avisos`, {
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${firma}` },
    data: cuerpo,
  });
  expect(respuesta.status()).toBe(200);
}

async function aprobarMensajes(page: Page): Promise<void> {
  for (const { nombre } of MENSAJES_WHATSAPP) {
    await avisoDeMeta(page, 'message_template_status_update', {
      event: 'APPROVED',
      message_template_name: nombre,
      message_template_language: 'es',
    });
  }
}

/** Meta avisa que la prueba llegó o que no se pudo cobrar. */
async function avisoDePrueba(page: Page, estado: 'delivered' | 'failed'): Promise<void> {
  let cuentaId = '';
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query('SELECT id FROM cuentas_whatsapp WHERE waba_id = $1', [
      wabaId,
    ]);
    cuentaId = rows[0]?.id ?? '';
  });
  await avisoDeMeta(page, 'messages', {
    messaging_product: 'whatsapp',
    metadata: { phone_number_id: numeroId() },
    statuses: [
      {
        id: `wamid.${randomUUID()}`,
        status: estado,
        timestamp: String(Math.floor(Date.now() / 1000)),
        biz_opaque_callback_data: `prueba:${cuentaId}`,
        ...(estado === 'failed' ? { errors: [{ code: 131042 }] } : {}),
      },
    ],
  });
}

const tarjeta = (page: Page) =>
  page.locator('section').filter({
    has: page.getByRole('heading', { name: 'WhatsApp del gimnasio' }),
  });

async function irAConfiguracion(page: Page): Promise<void> {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Configuración');
  await expect(tarjeta(page)).toBeVisible();
}

test.beforeAll(() => {
  wabaId = `7${String(Date.now())}`;
  compilado = mkdtempSync(join(tmpdir(), 'corexa-conectar-'));
  execFileSync(process.execPath, [join(CARPETA_CONECTAR, 'construir.js')], {
    env: {
      ...process.env,
      META_APP_ID: '1000000001',
      META_CONFIG_ID: '2000000002',
      WHATSAPP_API_VERSION: 'v23.0',
      CONECTAR_SALIDA: compilado,
    },
    stdio: 'pipe',
  });
});

test('sin la función en el plan dice que es del plan Pro', async ({ browser, page }) => {
  test.setTimeout(180_000);
  const marca = `${String(Date.now())}-${test.info().project.name}`;
  gimnasio = `Gimnasio WhatsApp ${marca}`;
  correoAdmin = `admin.whatsapp.${marca}@example.com`;
  planBasico = `Plan Basico WA ${marca}`;
  planPro = `Plan Pro WA ${marca}`;

  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await irAlMenu(page, 'Planes comerciales');
  for (const nombre of [planBasico, planPro]) {
    await page.getByRole('button', { name: 'Nuevo plan' }).click();
    const nuevoPlan = page.getByRole('dialog');
    await nuevoPlan.getByLabel('Nombre del plan').fill(nombre);
    await nuevoPlan.getByLabel('Precio mensual').fill('49990');
    // No depende del cobro en línea.
    if (nombre === planPro) await nuevoPlan.getByLabel(CASILLA_PLAN).check();
    await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText(`${nombre} se creó.`)).toBeVisible();
  }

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

  const asignarPlan = async (boton: string, nombre: string) => {
    await page.getByRole('button', { name: boton }).click();
    const asignar = page.getByRole('dialog');
    await asignar
      .getByLabel('Plan', { exact: true })
      .selectOption({ label: `${nombre} · $49.990 al mes` });
    const guardada = page.getByText('La suscripción se guardó.');
    // El aviso del cambio anterior puede seguir en pantalla.
    await expect(guardada).toHaveCount(0);
    await asignar.getByRole('button', { name: 'Guardar' }).click();
    await expect(guardada).toBeVisible();
  };
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await asignarPlan('Asignar plan', planBasico);

  const contexto = await browser.newContext({ baseURL: URL_PANEL });
  const admin = await contexto.newPage();
  await entrar(admin, correoAdmin, temporal);
  await admin.getByLabel('Contraseña temporal').fill(temporal);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill(CLAVE_ADMIN);
  await admin.getByLabel('Repite la contraseña nueva').fill(CLAVE_ADMIN);
  await admin.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(admin.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(admin, 'Configuración');
  await expect(tarjeta(admin).getByText('Disponible en el plan Pro')).toBeVisible();
  await expect(tarjeta(admin).getByRole('button')).toHaveCount(0);
  await capturar(admin, 'whatsapp-sin-plan');
  await contexto.close();

  await asignarPlan('Editar suscripción', planPro);
});

test('explica lo que hay que saber y cancelar en Meta vuelve sin error', async ({ page }) => {
  await irAConfiguracion(page);
  const whatsapp = tarjeta(page);
  await expect(
    whatsapp.getByText('Tus avisos siguen saliendo por correo. WhatsApp los refuerza'),
  ).toBeVisible();
  await expect(whatsapp.getByText(/solo para los avisos/)).toBeVisible();
  await expect(whatsapp.getByText(/Nadie leerá lo que respondan/)).toBeVisible();
  await expect(whatsapp.getByText(/administrador de la cuenta de Facebook/)).toBeVisible();
  await expect(whatsapp.getByRole('link', { name: /precios de Meta/ })).toHaveAttribute(
    'href',
    'https://business.whatsapp.com/products/platform-pricing',
  );
  await capturar(page, 'whatsapp-sin-conectar');

  const pedidosAFacebook = await simularMeta(page, 'cancela');
  await whatsapp.getByRole('button', { name: 'Conectar WhatsApp' }).click();
  const conectar = page.getByRole('button', { name: 'Conectar con Facebook' });
  await expect(conectar).toBeVisible();
  // La dirección ya no lleva el permiso y todavía no se carga nada de Facebook.
  expect(page.url()).toBe(`${URL_CONECTAR}/`);
  expect(pedidosAFacebook).toEqual([]);
  await capturar(page, 'conectar');
  await conectar.click();
  // La primera vez no se sabe si el navegador bloqueó la ventana: si Meta avisa la cancelación,
  // vuelve solo.
  await expect(page).toHaveURL(`${URL_PANEL}/configuracion`);
  await expect(page.getByText('Cancelaste la conexión de WhatsApp.')).toBeVisible();
  await expect(whatsapp.getByRole('alert')).toHaveCount(0);
  await expect(whatsapp.getByRole('button', { name: 'Conectar WhatsApp' })).toBeVisible();
});

test('entrar a conectar sin venir de Configuración no carga Facebook', async ({ page }) => {
  const pedidosAFacebook = await simularMeta(page, 'termina');
  await page.goto(`${URL_CONECTAR}/`);
  await expect(page.getByText(/Entra desde Configuración/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conectar con Facebook' })).toBeHidden();
  expect(pedidosAFacebook).toEqual([]);
  await capturar(page, 'conectar-sin-permiso');
});

test('conecta, aprueba, prueba, enciende, resuelve un problema y desconecta', async ({ page }) => {
  test.setTimeout(180_000);
  await irAConfiguracion(page);
  await simularMeta(page, 'termina');
  const whatsapp = tarjeta(page);

  // La política de la página de conexión no bloquea nada de lo que la página necesita.
  const bloqueos: string[] = [];
  page.on('console', (mensaje) => {
    if (mensaje.text().includes('Content Security Policy')) bloqueos.push(mensaje.text());
  });
  const vueltas: string[] = [];
  await page.route(`${URL_API}/v1/whatsapp/conexion/vuelta`, (ruta) => {
    if (ruta.request().method() === 'POST') vueltas.push(page.url());
    return ruta.continue();
  });
  await whatsapp.getByRole('button', { name: 'Conectar WhatsApp' }).click();
  await page.getByRole('button', { name: 'Conectar con Facebook' }).click();
  await expect(page.getByText('Conectamos tu número de WhatsApp.')).toBeVisible();
  await expect(page).toHaveURL(`${URL_PANEL}/configuracion`);
  // Se pidió una sola vez, con la dirección ya limpia.
  expect(vueltas).toEqual([`${URL_PANEL}/configuracion/whatsapp/conectado`]);
  expect(bloqueos).toEqual([]);

  await expect(whatsapp.getByText('+56 9 0000 0001')).toBeVisible();
  await expect(whatsapp.getByText('Mensajes aprobados por Meta (0 de 2)')).toBeVisible();
  const interruptor = whatsapp.getByRole('switch', { name: /Avisos por WhatsApp/ });
  await expect(interruptor).toBeDisabled();
  await expect(whatsapp.getByRole('button', { name: 'Enviarme una prueba' })).toHaveCount(0);
  await whatsapp.getByRole('button', { name: 'Revisar mensajes' }).click();
  await expect(page.getByText('Revisamos tus mensajes en Meta.')).toBeVisible();
  await capturar(page, 'whatsapp-conectado');

  await aprobarMensajes(page);
  await page.reload();
  await expect(whatsapp.getByText('Mensajes aprobados por Meta (2 de 2)')).toBeVisible();
  await expect(whatsapp.getByRole('button', { name: 'Revisar mensajes' })).toHaveCount(0);

  await whatsapp.getByLabel('Tu celular').fill(CELULAR);
  await whatsapp.getByRole('button', { name: 'Enviarme una prueba' }).click();
  await expect(whatsapp.getByText('Esperando que llegue la prueba…')).toBeVisible();
  await expect(interruptor).toBeDisabled();
  // La tarjeta vuelve a preguntar sola, sin recargar la página.
  await avisoDePrueba(page, 'delivered');
  await expect(whatsapp.getByText('La prueba llegó.')).toBeVisible();

  await expect(interruptor).toHaveAccessibleName(/Apagados: tus avisos salen solo por correo\./);
  await capturar(page, 'whatsapp-apagado');

  await interruptor.click();
  await expect(page.getByText('Los avisos por WhatsApp quedaron encendidos.')).toBeVisible();
  await expect(interruptor).toBeChecked();
  await expect(interruptor).toHaveAccessibleName(
    /Encendidos: tus socios reciben también los recordatorios desde tu número\./,
  );
  await capturar(page, 'whatsapp-encendido');

  // Meta no pudo cobrar: se dice qué hacer y se ofrece otra prueba.
  await avisoDePrueba(page, 'failed');
  await page.reload();
  await expect(whatsapp.getByRole('alert')).toContainText(TEXTO_PROBLEMA_WHATSAPP.pago);
  // La prueba de antes ya no dice nada de la cuenta.
  await expect(whatsapp.getByText('La prueba llegó.')).toHaveCount(0);
  await capturar(page, 'whatsapp-problema');
  await whatsapp.getByLabel('Tu celular').fill(CELULAR);
  await whatsapp.getByRole('button', { name: 'Enviarme una prueba' }).click();
  await expect(whatsapp.getByText('Esperando que llegue la prueba…')).toBeVisible();
  await avisoDePrueba(page, 'delivered');
  await expect(whatsapp.getByText(TEXTO_PROBLEMA_WHATSAPP.pago)).toHaveCount(0);

  await whatsapp.getByRole('button', { name: 'Desconectar' }).click();
  const dialogo = page.getByRole('dialog', { name: '¿Desconectar WhatsApp?' });
  await expect(dialogo).toContainText('Los avisos por correo siguen igual.');
  await dialogo.getByRole('button', { name: 'Desconectar' }).click();
  await expect(page.getByText('Desconectamos tu número de WhatsApp.')).toBeVisible();
  await expect(whatsapp.getByRole('button', { name: 'Conectar WhatsApp' })).toBeVisible();
});

test('un error al volver se muestra tal como llega', async ({ page }) => {
  await irAConfiguracion(page);
  await page.goto(
    '/configuracion/whatsapp/conectado#state=inventado&code=x&wabaId=1&phoneNumberId=2',
  );
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'La conexión de WhatsApp no es válida o ya venció. Vuelve a intentarlo.',
  );
  expect(new URL(page.url()).hash).toBe('');
  await capturar(page, 'whatsapp-error-vuelta');
  await page.getByRole('link', { name: 'Volver a Configuración' }).click();
  await expect(page).toHaveURL(`${URL_PANEL}/configuracion`);
});

/** El gimnasio queda conectado, con problema de pago, y con tres morosos con su último aviso. */
async function sembrarEntregas(): Promise<void> {
  await comoMigrador(async (cliente) => {
    const { rows } = await cliente.query(
      'SELECT id, gimnasio_id AS "gimnasioId" FROM usuarios WHERE email = $1',
      [correoAdmin],
    );
    const admin = rows[0] as unknown as { id: string; gimnasioId: string };
    const insertar = async (sql: string, valores: unknown[]) =>
      (await cliente.query(sql, [admin.gimnasioId, ...valores])).rows[0]?.id ?? '';
    await insertar(
      `UPDATE cuentas_whatsapp
          SET waba_id = $2, phone_number_id = $3, numero_visible = '+56 9 0000 0001',
              token_cifrado = 'clave-ficticia', conectada_en = now(), desconectada_en = NULL,
              prueba_entregada_en = now(), encendida = true, problema = 'pago'
        WHERE gimnasio_id = $1`,
      [wabaId, numeroId()],
    );
    const plan = await insertar(
      `INSERT INTO planes (gimnasio_id, nombre, precio, duracion_dias)
       VALUES ($1, 'Mensual', 25000, 30) RETURNING id`,
      [],
    );
    const vencimiento = sumarDias(hoyEnChile(), -10);
    const casos = [
      { nombre: 'Ana', estado: 'enviado', entregado: true, falla: null },
      { nombre: 'Berta', estado: 'fallido', entregado: false, falla: 'socio' },
      { nombre: 'Carla', estado: 'pendiente', entregado: false, falla: null },
    ];
    for (const [i, caso] of casos.entries()) {
      const cuerpo = String(42_000_000 + i);
      const socio = await insertar(
        `INSERT INTO socios
           (gimnasio_id, rut, nombre, apellido, telefono, acepta_whatsapp, acepta_whatsapp_en)
         VALUES ($1, $2, $3, 'Ejemplo', '+56911112222', true, now()) RETURNING id`,
        [`${cuerpo}-${calcularDigitoVerificador(cuerpo)}`, caso.nombre],
      );
      const membresia = await insertar(
        `INSERT INTO membresias (gimnasio_id, socio_id, plan_id, inicio, vencimiento, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [socio, plan, sumarDias(vencimiento, -30), vencimiento, admin.id],
      );
      await insertar(
        `INSERT INTO recordatorios
           (gimnasio_id, membresia_id, tipo, numero, estado, canal, fecha_objetivo,
            ciclo_vencimiento, clave_idempotencia, enviado_en, entregado_en, fallo_entrega)
         VALUES ($1, $2, 'moroso', 1, $3, 'whatsapp', $4, $4, $5,
                 CASE WHEN $8 THEN now() END,
                 CASE WHEN $6 THEN now() END, $7)`,
        [
          membresia,
          caso.estado,
          vencimiento,
          randomUUID(),
          caso.entregado,
          caso.falla,
          caso.estado !== 'pendiente',
        ],
      );
    }
  });
}

const fila = (page: Page, nombre: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: `${nombre} Ejemplo`, exact: true }) });

test('se ve si llegó en Morosos y en la ficha, y la casilla nombra al gimnasio', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await sembrarEntregas();
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Morosos');
  await expect(fila(page, 'Ana')).toContainText('Morosidad: WhatsApp · entregado');
  await expect(fila(page, 'Berta')).toContainText('Morosidad: WhatsApp · no llegó');
  await expect(fila(page, 'Carla')).toContainText('Morosidad: en espera de WhatsApp');
  await capturar(page, 't7-morosos');

  await page.getByRole('link', { name: 'Berta Ejemplo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Berta Ejemplo', level: 1 })).toBeVisible();
  await expect(page.getByText('Último aviso automático')).toBeVisible();
  await expect(page.getByText('Morosidad: WhatsApp · no llegó')).toBeVisible();
  await capturar(page, 't7-ficha');
  await page.getByRole('button', { name: 'Editar datos' }).click();
  await expect(
    page.getByRole('checkbox', { name: `Acepta que ${gimnasio} le escriba por WhatsApp` }),
  ).toBeChecked();
  await capturar(page, 't7-casilla-ficha');

  // La página pública recibe solo el nombre del gimnasio.
  await page.route(`${URL_API}/v1/mis-datos/codigo-de-prueba`, (ruta) =>
    ruta.fulfill({
      headers: {
        'access-control-allow-origin': URL_PANEL,
        'access-control-allow-credentials': 'true',
      },
      json: { gimnasio },
    }),
  );
  await page.goto('/mis-datos/codigo-de-prueba');
  await expect(
    page.getByRole('checkbox', { name: `Acepto que ${gimnasio} me escriba por WhatsApp` }),
  ).not.toBeChecked();
  await capturar(page, 't7-casilla-socio');
});

test('volver a marcar WhatsApp después de una BAJA se confirma', async ({ page }) => {
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE socios
          SET acepta_whatsapp = false, acepta_whatsapp_en = NULL,
              whatsapp_baja_en = '2026-05-05T15:00:00Z'
        WHERE nombre = 'Berta'
          AND gimnasio_id = (SELECT gimnasio_id FROM usuarios WHERE email = $1)`,
      [correoAdmin],
    );
  });
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  await irAlMenu(page, 'Morosos');
  await page.getByRole('link', { name: 'Berta Ejemplo', exact: true }).click();
  const casilla = page.getByRole('checkbox', { name: /por WhatsApp/ });
  const marcarYGuardar = async () => {
    await page.getByRole('button', { name: 'Editar datos' }).click();
    await casilla.check();
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    const confirmacion = page.getByRole('dialog', { name: 'El socio pidió la baja' });
    await expect(confirmacion).toContainText(
      'El socio respondió BAJA el 05-05-2026. Vuelve a marcar WhatsApp solo si te lo pidió.',
    );
    return confirmacion;
  };

  let confirmacion = await marcarYGuardar();
  await sinDesborde(page);
  await capturar(page, 'whatsapp-pidio-baja');
  await confirmacion.getByRole('button', { name: 'Guardar sin WhatsApp' }).click();
  await expect(page.getByText('Cambios guardados.')).toBeVisible();

  confirmacion = await marcarYGuardar();
  await confirmacion.getByRole('button', { name: 'Sí, me lo pidió' }).click();
  await expect(page.getByRole('button', { name: 'Editar datos' })).toBeVisible();
  await page.getByRole('button', { name: 'Editar datos' }).click();
  await expect(casilla).toBeChecked();
});

test('el superadmin ve el estado sin el número, y los planes conservan la función', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await entrar(page, 'superadmin@example.com');
  await expect(page.getByRole('heading', { name: 'Gimnasios', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  const estado = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'WhatsApp', exact: true }),
  });
  await expect(estado).toContainText('Conectado');
  await expect(estado).toContainText('Encendido');
  await expect(estado).toContainText(TEXTO_PROBLEMA_WHATSAPP_COREXA.pago);
  await expect(page.getByText('0000 0001')).toHaveCount(0);
  await capturar(page, 't7-gimnasio');

  // Bajar a un plan sin la función lo avisa, sin bloquear.
  await page.getByRole('button', { name: 'Editar suscripción' }).click();
  const suscripcion = page.getByRole('dialog');
  const aviso = suscripcion.getByText(/el envío se apaga solo y la conexión no se borra/);
  await expect(suscripcion.getByRole('button', { name: 'Guardar' })).toBeEnabled();
  await expect(aviso).toHaveCount(0);
  await suscripcion
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${planBasico} · $49.990 al mes` });
  await expect(aviso).toBeVisible();
  await capturar(page, 't7-suscripcion-sin-funcion');
  await suscripcion.getByRole('button', { name: 'Cancelar' }).click();

  await irAlMenu(page, 'Planes comerciales');
  const editar = async () => {
    await page.getByRole('button', { name: `Editar ${planPro}` }).click();
    return page.getByRole('dialog', { name: 'Editar plan' });
  };
  let edicion = await editar();
  await expect(edicion.getByLabel(CASILLA_PLAN)).toBeChecked();
  await capturar(page, 't7-planes');
  await edicion.getByLabel('Precio mensual').fill('49990');
  await edicion.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${planPro} se actualizó.`)).toBeVisible();
  edicion = await editar();
  await expect(edicion.getByLabel(CASILLA_PLAN)).toBeChecked();

  // La prueba que sigue parte sin número conectado.
  await comoMigrador(async (cliente) => {
    await cliente.query(
      `UPDATE cuentas_whatsapp
          SET encendida = false, problema = NULL, desconectada_en = now()
        WHERE waba_id = $1`,
      [wabaId],
    );
  });
});

test('con el servicio apagado nadie ve la tarjeta, y el staff tampoco', async ({
  browser,
  page,
}) => {
  await entrar(page, correoAdmin, CLAVE_ADMIN);
  await expect(page.getByRole('heading', { name: 'Por cobrar' })).toBeVisible();
  const staff = await usuarioConSesion(page, browser, 'staff', 'Recepción de Prueba');
  await staff.goto(`${URL_PANEL}/configuracion`);
  await expect(staff.getByLabel('Días de gracia')).toBeVisible();
  await expect(staff.getByRole('heading', { name: 'WhatsApp del gimnasio' })).toHaveCount(0);
  await staff.context().close();

  await page.route(`${URL_API}/v1/whatsapp/estado`, async (ruta) => {
    const respuesta = await ruta.fetch();
    if (ruta.request().method() !== 'GET') return ruta.fulfill({ response: respuesta });
    const estado = (await respuesta.json()) as object;
    return ruta.fulfill({ response: respuesta, json: { ...estado, disponible: false } });
  });
  await page.goto('/configuracion');
  const estado = page.waitForResponse(`${URL_API}/v1/whatsapp/estado`);
  await page.reload();
  await estado;
  await expect(page.getByLabel('Días de gracia')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'WhatsApp del gimnasio' })).toHaveCount(0);

  // Panel nuevo con la API anterior: la dirección no existe y la tarjeta no aparece.
  await page.unroute(`${URL_API}/v1/whatsapp/estado`);
  await page.route(`${URL_API}/v1/whatsapp/estado`, async (ruta) => {
    const respuesta = await ruta.fetch();
    if (ruta.request().method() !== 'GET') return ruta.fulfill({ response: respuesta });
    return ruta.fulfill({ response: respuesta, status: 404, json: {} });
  });
  const antigua = page.waitForResponse(
    (r) => r.url() === `${URL_API}/v1/whatsapp/estado` && r.status() === 404,
  );
  await page.reload();
  await antigua;
  await expect(page.getByLabel('Días de gracia')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'WhatsApp del gimnasio' })).toHaveCount(0);
});
