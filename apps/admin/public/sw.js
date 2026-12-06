/*
 * Service worker de COREXA Gym: solo recibe avisos al celular (Web Push). No intercepta pedidos
 * (sin `fetch`), no guarda nada en caché ni datos de nadie (CLAUDE.md §14): así nunca muestra
 * información privada sin conexión. Es JavaScript plano, sin paso de compilación.
 *
 * iPhone exige que cada push muestre una notificación: por eso `push` SIEMPRE llama a
 * `showNotification`, aunque la carga venga vacía o dañada.
 */

const TITULO = 'COREXA Gym';
const CUERPO = 'Hay una solicitud por aprobar';
const RUTA = '/solicitudes';
const ETIQUETA = 'solicitudes';
const ICONO = '/brand/icono-192.png';

/** Solo se acepta un texto corto; cualquier otra cosa se descarta. */
function textoCorto(valor, respaldo) {
  return typeof valor === 'string' && valor.length > 0 && valor.length <= 80 ? valor : respaldo;
}

/** La carga trae el mismo texto fijo que el servidor; si no se puede leer, se usa el de aquí. */
function leerCarga(evento) {
  try {
    return evento.data ? evento.data.json() : {};
  } catch {
    return {};
  }
}

self.addEventListener('push', (evento) => {
  const carga = leerCarga(evento);
  evento.waitUntil(
    self.registration.showNotification(textoCorto(carga.titulo, TITULO), {
      body: textoCorto(carga.cuerpo, CUERPO),
      icon: ICONO,
      badge: ICONO,
      tag: ETIQUETA,
      renotify: true,
      // La ruta siempre es la bandeja: el aviso nunca manda a otro lugar.
      data: { ruta: RUTA },
    }),
  );
});

self.addEventListener('notificationclick', (evento) => {
  evento.notification.close();
  evento.waitUntil(abrirBandeja());
});

async function abrirBandeja() {
  const destino = new URL(RUTA, self.location.origin).href;
  const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const abierta = ventanas.find((ventana) => new URL(ventana.url).origin === self.location.origin);
  if (abierta) {
    await abierta.focus();
    if ('navigate' in abierta) await abierta.navigate(destino);
    return;
  }
  await self.clients.openWindow(destino);
}
