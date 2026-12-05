import { esquemaClavePush } from '@corexa/shared';
import { pedir } from './api';

/**
 * Avisos al celular (Web Push, diseño 2026-12-05, etapa 2). Todo esto corre solo en el navegador.
 * El service worker (`/sw.js`) muestra el aviso; aquí se activa y se desactiva en este aparato.
 */
export type EstadoAvisos =
  'cargando' | 'no-soportado' | 'instalar' | 'no-disponible' | 'bloqueado' | 'inactivo' | 'activo';

/** Cerrar sesión nunca debe depender de la red: la baja del aparato espera lo justo. */
const ESPERA_MAXIMA_BAJA_MS = 2000;

function esIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

/** En iPhone solo hay avisos si el panel se abre como app, desde la pantalla de inicio. */
function esAppInstalada(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function haySoporte(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Nombre corto del aparato, solo para que el administrador sepa cuál es. */
function nombreDelAparato(): string {
  if (esIos()) return 'iPhone';
  if (/Android/.test(navigator.userAgent)) return 'Android';
  return 'Computador';
}

/** La clave pública VAPID viaja en base64url; `subscribe` la pide en bytes. */
function aBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const relleno = '='.repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + relleno).replaceAll('-', '+').replaceAll('_', '/');
  const texto = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(texto.length));
  for (let i = 0; i < texto.length; i += 1) bytes[i] = texto.charCodeAt(i);
  return bytes;
}

async function suscripcionActual(): Promise<PushSubscription | null> {
  const registro = await navigator.serviceWorker.getRegistration('/sw.js');
  return registro ? registro.pushManager.getSubscription() : null;
}

/** La API entrega la clave: así no hay dos lugares que puedan quedar desalineados. */
async function pedirClave(): Promise<string | null> {
  const { disponible, clave } = await pedir('/v1/avisos/clave', { esquema: esquemaClavePush });
  return disponible ? clave : null;
}

export async function leerEstadoAvisos(): Promise<EstadoAvisos> {
  if (esIos() && !esAppInstalada()) return 'instalar';
  if (!haySoporte()) return 'no-soportado';
  if (Notification.permission === 'denied') return 'bloqueado';
  try {
    if ((await pedirClave()) === null) return 'no-disponible';
    const suscripcion = await suscripcionActual();
    return suscripcion !== null && Notification.permission === 'granted' ? 'activo' : 'inactivo';
  } catch {
    // Sin red o sin respuesta: se ofrece activar y el error aparece al intentarlo.
    return 'inactivo';
  }
}

/**
 * Se llama desde un toque (el permiso solo se puede pedir así). Registra el service worker, pide
 * el permiso, suscribe este aparato y lo envía a la API. Si la API falla, deshace la suscripción
 * del navegador para no dejar un aparato que la API no conoce.
 */
export async function activarAvisos(): Promise<EstadoAvisos> {
  if (!haySoporte()) return 'no-soportado';
  const permiso = await Notification.requestPermission();
  if (permiso === 'denied') return 'bloqueado';
  if (permiso !== 'granted') return 'inactivo';

  const clave = await pedirClave();
  if (clave === null) return 'no-disponible';
  await navigator.serviceWorker.register('/sw.js');
  const registro = await navigator.serviceWorker.ready;

  const suscripcion =
    (await registro.pushManager.getSubscription()) ??
    (await registro.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: aBytes(clave),
    }));
  const datos = suscripcion.toJSON();
  try {
    await pedir('/v1/avisos/suscripcion', {
      metodo: 'POST',
      cuerpo: {
        endpoint: suscripcion.endpoint,
        claves: { p256dh: datos.keys?.p256dh, auth: datos.keys?.auth },
        aparato: nombreDelAparato(),
      },
    });
  } catch (error) {
    await suscripcion.unsubscribe().catch(() => false);
    throw error;
  }
  return 'activo';
}

async function darDeBaja(endpoint: string): Promise<void> {
  await pedir('/v1/avisos/suscripcion/baja', { metodo: 'POST', cuerpo: { endpoint } });
}

/** Desactiva los avisos de este aparato: la API deja de enviarle y el navegador la cancela. */
export async function desactivarAvisos(): Promise<EstadoAvisos> {
  const suscripcion = await suscripcionActual();
  if (suscripcion !== null) {
    await darDeBaja(suscripcion.endpoint);
    await suscripcion.unsubscribe();
  }
  return 'inactivo';
}

/**
 * Al cerrar sesión: da de baja este aparato para que el próximo en usarlo no reciba los avisos de
 * otra persona. Atrapa todo error y no espera más de 2 segundos: salir nunca depende de la red.
 */
export async function darDeBajaAlSalir(): Promise<void> {
  if (typeof navigator === 'undefined' || !haySoporte()) return;
  const baja = (async () => {
    const suscripcion = await suscripcionActual();
    if (suscripcion === null) return;
    // La baja necesita la sesión que todavía está abierta; el navegador se desuscribe igual.
    await darDeBaja(suscripcion.endpoint).catch(() => undefined);
    await suscripcion.unsubscribe();
  })().catch(() => undefined);
  const limite = new Promise<void>((resolver) => {
    setTimeout(resolver, ESPERA_MAXIMA_BAJA_MS);
  });
  await Promise.race([baja, limite]);
}
