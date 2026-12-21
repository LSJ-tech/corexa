/**
 * Prueba manual de las suscripciones de Mercado Pago (`preapproval`) para el cobro automático.
 * Confirma los puntos de la §8 de docs/superpowers/specs/2026-12-15-cobro-automatico-design.md.
 *
 * SEGURIDAD
 * - Usar SOLO con el access token de una cuenta VENDEDORA DE PRUEBA y un comprador de prueba.
 *   Nunca el token de producción ni el de un gimnasio real: este script crea, modifica, pausa y
 *   cancela suscripciones de verdad.
 * - El token se lee únicamente de la variable de entorno MP_PRUEBA_TOKEN. No se imprime ni se
 *   escribe en ningún archivo. Tampoco se guarda nada en disco: la salida es solo la consola.
 * - Solo se imprimen ids, estados, montos, fechas y nombres de campos. El correo del pagador sale
 *   enmascarado (a***@dominio). No pegues la salida en ningún lado sin revisarla.
 *
 * USO (desde la raíz del repositorio; ejemplo en PowerShell: `$env:MP_PRUEBA_TOKEN='...'`)
 *   MP_PRUEBA_TOKEN=... pnpm --filter @corexa/api exec tsx scripts/mp/probar-suscripcion.ts <comando>
 *
 * COMANDOS
 *   crear --monto 500 --correo <correo del comprador de prueba> [--en-dias 2]
 *       Crea la suscripción pendiente (sin plan, CLP, mensual) e imprime el id y el init_point.
 *       Abre el init_point con el comprador de prueba e inscribe la tarjeta de prueba.
 *   ver <id>                      Consulta la suscripción.
 *   buscar <external_reference>   Busca suscripciones por external_reference.
 *   monto <id> <nuevo>            PUT del monto (auto_recurring.transaction_amount).
 *   pausar <id>                   PUT status=paused.
 *   reanudar <id>                 PUT status=authorized.
 *   cancelar <id>                 PUT status=cancelled (no se puede deshacer).
 *   fecha <id> <AAAA-MM-DD> [--campo start_date|next_payment_date]
 *       Intenta mover la fecha del próximo cargo (por defecto con auto_recurring.start_date).
 *   cargos <id>                   Lista los pagos autorizados (cargos) de la suscripción y
 *                                 consulta cada pago asociado en /v1/payments.
 *   pago <paymentId>              Consulta un pago puntual.
 *   Cada comando que modifica (monto, pausar, reanudar, cancelar, fecha) vuelve a consultar la
 *   suscripción después, para ver el efecto real.
 *
 * QUÉ ENVIARME DE VUELTA (para completar la §8 del diseño)
 * - La salida completa de `crear`, y de `ver` justo antes y después de inscribir la tarjeta.
 * - La salida de cada `monto`, `pausar`, `reanudar` y `fecha` (incluidos los errores).
 * - La salida de `cargos` cuando haya pasado el primer cargo (y de los siguientes, si hay).
 * - Si MP le muestra algo al comprador al cambiar el monto, o le pide aceptar, o si pide cuenta
 *   propia de Mercado Pago o un correo concreto para inscribir la tarjeta.
 * - Qué medios aceptó el formulario (crédito, débito), la comisión descontada por cada cargo (en
 *   el panel del vendedor de prueba) y qué pasó si un cargo fue rechazado y cuántos reintentos hubo.
 * - Los nombres de los temas de aviso (webhooks) que lleguen, si configuras una notification_url.
 */
import { parseArgs } from 'node:util';

const API = 'https://api.mercadopago.com';
const ESPERA_MS = 20_000;
/** Mercado Pago exige una back_url https. Se puede cambiar con MP_PRUEBA_BACK_URL. */
const BACK_URL_POR_DEFECTO = 'https://app.corexa.cl';
const DIA_MS = 86_400_000;
/** Ids de suscripción y de pago, y referencias: solo letras, números, guion y guion bajo. */
const FORMATO_ID = /^[A-Za-z0-9_-]{1,64}$/;

type Metodo = 'GET' | 'POST' | 'PUT';
type Respuesta = { estado: number; datos: unknown } | { fallo: 'sin_tiempo' | 'sin_conexion' };

function salida(texto: string): void {
  process.stdout.write(`${texto}\n`);
}

function fallar(mensaje: string): never {
  process.stderr.write(`${mensaje}\n`);
  process.exit(1);
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

type Escalar = string | number | boolean | null;

function esEscalar(valor: unknown): valor is Escalar {
  return (
    valor === null ||
    typeof valor === 'string' ||
    typeof valor === 'number' ||
    typeof valor === 'boolean'
  );
}

function enmascarar(correo: string): string {
  const arroba = correo.indexOf('@');
  if (arroba < 1) return '***';
  return `${correo.slice(0, 1)}***${correo.slice(arroba)}`;
}

function obtenerToken(): string {
  const token = process.env['MP_PRUEBA_TOKEN'];
  if (token === undefined || token.trim() === '') {
    return fallar(
      'Falta la variable de entorno MP_PRUEBA_TOKEN (access token de una cuenta vendedora de PRUEBA).\n' +
        'Ejemplo: MP_PRUEBA_TOKEN=... pnpm --filter @corexa/api exec tsx scripts/mp/probar-suscripcion.ts ver <id>',
    );
  }
  return token.trim();
}

async function llamar(
  token: string,
  metodo: Metodo,
  ruta: string,
  cuerpo?: unknown,
): Promise<Respuesta> {
  const senal = AbortSignal.timeout(ESPERA_MS);
  try {
    // La ruta se resuelve siempre contra el host fijo de Mercado Pago.
    const respuesta = await fetch(new URL(ruta, API), {
      method: metodo,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
      signal: senal,
    });
    const datos: unknown = await respuesta.json().catch(() => null);
    return { estado: respuesta.status, datos };
  } catch {
    // No se muestra el error original: no hay por qué arriesgar que arrastre el token.
    return { fallo: senal.aborted ? 'sin_tiempo' : 'sin_conexion' };
  }
}

// --- Qué se imprime: lista blanca de campos ---------------------------------------------------

/** Rutas exactas (con punto para lo anidado) que se imprimen. */
const CAMPOS = new Set([
  'id',
  'status',
  'status_detail',
  'external_reference',
  'payer_email',
  'next_payment_date',
  'init_point',
  'date_created',
  'last_modified',
  'reason',
  'transaction_amount',
  'currency_id',
  'collector_id',
  'preapproval_id',
  'payment_id',
  'debit_date',
  'retry_attempt',
  'rejection_code',
  'point_of_interaction.type',
  'payment.id',
  'payment.status',
  'payment.status_detail',
]);
/** Todo lo que cuelga de estos prefijos (auto_recurring.*, summarized.*). */
const PREFIJOS = ['auto_recurring.', 'summarized.'];
/** Cualquier campo cuyo nombre aluda a la suscripción. */
const PATRON_SUSCRIPCION = /preapproval|subscription/i;
const LARGO_MAXIMO = 200;
const PROFUNDIDAD_MAXIMA = 4;

function aplanar(
  valor: Record<string, unknown>,
  prefijo = '',
  profundidad = 0,
): Array<[string, Escalar]> {
  const filas: Array<[string, Escalar]> = [];
  for (const [clave, hijo] of Object.entries(valor)) {
    const ruta = `${prefijo}${clave}`;
    if (esEscalar(hijo)) filas.push([ruta, hijo]);
    else if (esObjeto(hijo) && profundidad < PROFUNDIDAD_MAXIMA) {
      filas.push(...aplanar(hijo, `${ruta}.`, profundidad + 1));
    }
  }
  return filas;
}

function formatear(ruta: string, valor: Escalar): string {
  if (ruta === 'payer_email' && typeof valor === 'string') return enmascarar(valor);
  const texto = String(valor);
  // El enlace para inscribir la tarjeta se imprime entero: cortado no sirve.
  if (ruta === 'init_point') return texto;
  return texto.length > LARGO_MAXIMO ? `${texto.slice(0, LARGO_MAXIMO)}…` : texto;
}

function permitido(ruta: string): boolean {
  return (
    CAMPOS.has(ruta) || PREFIJOS.some((p) => ruta.startsWith(p)) || PATRON_SUSCRIPCION.test(ruta)
  );
}

function imprimirObjeto(objeto: Record<string, unknown>, sangria: string): void {
  salida(`${sangria}claves de primer nivel: ${Object.keys(objeto).join(', ') || '(ninguna)'}`);
  for (const [ruta, valor] of aplanar(objeto)) {
    if (permitido(ruta)) salida(`${sangria}${ruta}: ${formatear(ruta, valor)}`);
  }
  const metadata = objeto['metadata'];
  if (esObjeto(metadata)) {
    salida(`${sangria}metadata (solo nombres): ${Object.keys(metadata).join(', ') || '(vacía)'}`);
  }
}

function imprimirError(datos: unknown): void {
  if (!esObjeto(datos)) {
    salida('  (sin cuerpo legible)');
    return;
  }
  for (const campo of ['message', 'error', 'status', 'cause']) {
    const valor = datos[campo];
    if (valor === undefined) continue;
    const texto = typeof valor === 'string' ? valor : JSON.stringify(valor);
    salida(`  ${campo}: ${texto.slice(0, 500)}`);
  }
}

function esLista(valor: unknown): valor is unknown[] {
  return Array.isArray(valor);
}

/** La lista de una respuesta: la respuesta misma o su `results`; `undefined` si no hay lista. */
function listaDe(datos: unknown): unknown[] | undefined {
  const lista = esObjeto(datos) ? datos['results'] : datos;
  return esLista(lista) ? lista : undefined;
}

function imprimirDatos(datos: unknown): void {
  const lista = listaDe(datos);
  if (lista !== undefined) {
    if (esObjeto(datos)) {
      salida(`  claves de primer nivel: ${Object.keys(datos).join(', ')}`);
      const paginacion = datos['paging'];
      if (esObjeto(paginacion)) {
        for (const [ruta, valor] of aplanar(paginacion)) salida(`  paging.${ruta}: ${valor}`);
      }
    } else {
      salida('  (la respuesta es una lista, sin claves de primer nivel)');
    }
    salida(`  resultados: ${lista.length}`);
    lista.forEach((elemento, indice) => {
      salida(`  --- resultado ${indice + 1} ---`);
      if (esObjeto(elemento)) imprimirObjeto(elemento, '    ');
      else salida('    (no es un objeto)');
    });
    return;
  }
  if (esObjeto(datos)) imprimirObjeto(datos, '  ');
  else salida('  (sin cuerpo legible)');
}

interface Resultado {
  ok: boolean;
  datos: unknown;
}

async function ejecutar(
  token: string,
  titulo: string,
  metodo: Metodo,
  ruta: string,
  cuerpo?: unknown,
): Promise<Resultado> {
  salida(`\n=== ${titulo} (${metodo} ${ruta.split('?')[0]}) ===`);
  const respuesta = await llamar(token, metodo, ruta, cuerpo);
  if ('fallo' in respuesta) {
    salida(`  Sin respuesta de Mercado Pago: ${respuesta.fallo}`);
    process.exitCode = 1;
    return { ok: false, datos: null };
  }
  salida(`  HTTP ${respuesta.estado}`);
  const ok = respuesta.estado >= 200 && respuesta.estado < 300;
  if (ok) imprimirDatos(respuesta.datos);
  else {
    imprimirError(respuesta.datos);
    process.exitCode = 1;
  }
  return { ok, datos: respuesta.datos };
}

// --- Comandos ---------------------------------------------------------------------------------

function ruta(id: string): string {
  return `/preapproval/${encodeURIComponent(id)}`;
}

function textoDe(datos: unknown, campo: string): string | undefined {
  if (!esObjeto(datos)) return undefined;
  const valor = datos[campo];
  if (typeof valor === 'string' && valor !== '') return valor;
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  return undefined;
}

function requerir(valor: string | undefined, nombre: string): string {
  if (valor === undefined || valor === '')
    return fallar(`Falta ${nombre}. Mira el uso al inicio del archivo.`);
  return valor;
}

/** Un valor de la línea de comandos que va a una dirección: se rechaza si no tiene el formato. */
function identificador(valor: string | undefined, nombre: string): string {
  const texto = requerir(valor, nombre);
  if (!FORMATO_ID.test(texto)) return fallar(`${nombre} tiene un formato inválido.`);
  return texto;
}

function entero(valor: string | undefined, nombre: string): number {
  const numero = Number(requerir(valor, nombre));
  if (!Number.isInteger(numero) || numero <= 0) {
    return fallar(`${nombre} debe ser un entero positivo (pesos chilenos).`);
  }
  return numero;
}

async function crear(
  token: string,
  opciones: { monto?: string; correo?: string; 'en-dias'?: string },
): Promise<void> {
  const monto = entero(opciones.monto, '--monto');
  const correo = requerir(opciones.correo, '--correo');
  if (!correo.includes('@')) fallar('--correo no parece un correo.');
  const dias = opciones['en-dias'] === undefined ? 2 : Number(opciones['en-dias']);
  if (!Number.isFinite(dias) || dias < 0) fallar('--en-dias debe ser un número de días >= 0.');
  const referencia = `corexa-prueba-${Date.now()}`;
  const inicio = new Date(Date.now() + dias * DIA_MS).toISOString();
  salida(
    `Creando suscripción de prueba por ${monto} CLP con ${enmascarar(correo)}, inicio ${inicio}`,
  );
  salida(`external_reference: ${referencia}`);
  const creada = await ejecutar(token, 'Crear suscripción', 'POST', '/preapproval', {
    reason: 'Prueba Corexa',
    external_reference: referencia,
    payer_email: correo,
    back_url: process.env['MP_PRUEBA_BACK_URL'] ?? BACK_URL_POR_DEFECTO,
    status: 'pending',
    auto_recurring: {
      frequency: 1,
      frequency_type: 'months',
      transaction_amount: monto,
      currency_id: 'CLP',
      start_date: inicio,
    },
  });
  const id = textoDe(creada.datos, 'id');
  if (!creada.ok || id === undefined) return;
  salida(`\nID DE LA SUSCRIPCIÓN: ${id}`);
  const enlace = textoDe(creada.datos, 'init_point');
  salida(`INIT_POINT: ${enlace ?? '(no vino init_point)'}`);
  await ejecutar(token, 'Consultar la suscripción recién creada', 'GET', ruta(id));
}

async function modificar(
  token: string,
  titulo: string,
  id: string,
  cuerpo: unknown,
): Promise<void> {
  await ejecutar(token, titulo, 'PUT', ruta(id), cuerpo);
  await ejecutar(token, 'Estado después del cambio', 'GET', ruta(id));
}

/** Ids de pago que cuelgan de cada pago autorizado (`payment.id` o `payment_id`). */
function idsDePagos(datos: unknown): string[] {
  const lista = listaDe(datos);
  if (lista === undefined) return [];
  const ids = new Set<string>();
  for (const elemento of lista) {
    if (!esObjeto(elemento)) continue;
    const pago = elemento['payment'];
    const id =
      (esObjeto(pago) ? textoDe(pago, 'id') : undefined) ?? textoDe(elemento, 'payment_id');
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
}

async function cargos(token: string, id: string): Promise<void> {
  const parametros = new URLSearchParams({ preapproval_id: id });
  let lista = await ejecutar(
    token,
    'Pagos autorizados (búsqueda)',
    'GET',
    `/authorized_payments/search?${parametros.toString()}`,
  );
  if (!lista.ok) {
    salida('\nLa búsqueda falló; se prueba la ruta anidada de la suscripción.');
    process.exitCode = 0;
    lista = await ejecutar(
      token,
      'Pagos autorizados (ruta anidada)',
      'GET',
      `${ruta(id)}/authorized_payments`,
    );
  }
  const pagos = idsDePagos(lista.datos);
  if (pagos.length === 0) salida('\nNo hay ids de pago asociados (todavía) a los cargos.');
  for (const pagoId of pagos) {
    await ejecutar(token, `Pago ${pagoId}`, 'GET', `/v1/payments/${encodeURIComponent(pagoId)}`);
  }
}

function fechaDe(valor: string | undefined): string {
  const texto = requerir(valor, 'la fecha AAAA-MM-DD');
  const iso = `${texto}T12:00:00.000Z`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || Number.isNaN(Date.parse(iso))) {
    return fallar('La fecha debe ser AAAA-MM-DD.');
  }
  return iso;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      monto: { type: 'string' },
      correo: { type: 'string' },
      'en-dias': { type: 'string' },
      campo: { type: 'string' },
    },
  });
  const [comando, primero, segundo] = positionals;
  if (comando === undefined) {
    return fallar(
      'Falta el comando: crear | ver | buscar | monto | pausar | reanudar | cancelar | fecha | cargos | pago.\n' +
        'Mira el uso al inicio de scripts/mp/probar-suscripcion.ts.',
    );
  }
  const token = obtenerToken();

  switch (comando) {
    case 'crear':
      return crear(token, values);
    case 'ver':
      await ejecutar(token, 'Suscripción', 'GET', ruta(identificador(primero, 'el id')));
      return;
    case 'buscar': {
      const parametros = new URLSearchParams({
        external_reference: identificador(primero, 'el external_reference'),
      });
      await ejecutar(token, 'Búsqueda', 'GET', `/preapproval/search?${parametros.toString()}`);
      return;
    }
    case 'monto':
      return modificar(token, 'Cambiar monto', identificador(primero, 'el id'), {
        auto_recurring: { transaction_amount: entero(segundo, 'el nuevo monto') },
      });
    case 'pausar':
      return modificar(token, 'Pausar', identificador(primero, 'el id'), { status: 'paused' });
    case 'reanudar':
      return modificar(token, 'Reanudar', identificador(primero, 'el id'), {
        status: 'authorized',
      });
    case 'cancelar':
      return modificar(token, 'Cancelar', identificador(primero, 'el id'), { status: 'cancelled' });
    case 'fecha': {
      const campo = values.campo ?? 'start_date';
      if (campo !== 'start_date' && campo !== 'next_payment_date') {
        return fallar('--campo debe ser start_date o next_payment_date.');
      }
      const iso = fechaDe(segundo);
      const cuerpo =
        campo === 'start_date'
          ? { auto_recurring: { start_date: iso } }
          : { next_payment_date: iso };
      return modificar(
        token,
        `Mover fecha del próximo cargo (${campo})`,
        identificador(primero, 'el id'),
        cuerpo,
      );
    }
    case 'cargos':
      return cargos(token, identificador(primero, 'el id'));
    case 'pago':
      await ejecutar(
        token,
        'Pago',
        'GET',
        `/v1/payments/${encodeURIComponent(identificador(primero, 'el paymentId'))}`,
      );
      return;
    default:
      return fallar(`Comando desconocido: ${comando}`);
  }
}

await main();
