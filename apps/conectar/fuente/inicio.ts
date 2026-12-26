/**
 * La página `conectar.corexa.cl`: abre la ventana de Meta y devuelve al panel. No tiene sesión ni
 * datos de nadie. El programa de Facebook se carga solo al apretar el botón. Forma del Embedded
 * Signup según la documentación de Meta (`embedded-signup/implementation`, leída el 2026-12-25).
 */
import { crearConexion, esOrigenDeFacebook, leerState, type Aviso } from './conexion.ts';

/** Identificadores públicos de la aplicación de Meta: los pone `construir.js`. */
declare const META: Readonly<{ appId: string; configId: string; version: string }>;

interface Facebook {
  init: (opciones: object) => void;
  login: (responder: (respuesta: unknown) => void, opciones: object) => void;
}

declare global {
  var FB: Facebook | undefined;
  var fbAsyncInit: (() => void) | undefined;
}

const PROGRAMA_FACEBOOK = 'https://connect.facebook.net/es_LA/sdk.js';
/** El código de Meta dura 5 minutos: no se espera el número mucho más que esto. */
const ESPERA_NUMERO_MS = 30_000;

const TEXTOS: Readonly<Record<Aviso | 'cargando' | 'abierta' | 'sin_programa', string>> = {
  cargando: 'Cargando la ventana de Facebook…',
  abierta: 'Sigue los pasos en la ventana de Facebook.',
  reintentar:
    'No se completó la conexión. Si no se abrió la ventana de Facebook, aprieta «Conectar con Facebook» otra vez.',
  falla: 'Meta no pudo completar la conexión. Vuelve a intentarlo.',
  sin_numero: 'No recibimos el número de WhatsApp. Vuelve a intentarlo y elige o agrega un número.',
  sin_programa:
    'No pudimos cargar la ventana de Facebook. Revisa tu conexión o desactiva el bloqueador de anuncios y vuelve a intentarlo.',
};

function elemento(id: string): HTMLElement {
  const encontrado = document.getElementById(id);
  if (encontrado === null) throw new Error(`Falta el elemento ${id}.`);
  return encontrado;
}

/** Se resuelve cuando el programa de Facebook quedó listo para abrir su ventana. */
function cargarFacebook(): Promise<Facebook> {
  return new Promise((listo, fallar) => {
    const programa = document.createElement('script');
    const abandonar = () => {
      programa.remove();
      fallar(new Error('No se cargó el programa de Facebook.'));
    };
    globalThis.fbAsyncInit = () => {
      const { FB } = globalThis;
      if (FB === undefined) {
        abandonar();
        return;
      }
      FB.init({ appId: META.appId, version: META.version, autoLogAppEvents: false, xfbml: false });
      listo(FB);
    };
    programa.src = PROGRAMA_FACEBOOK;
    programa.async = true;
    programa.crossOrigin = 'anonymous';
    programa.addEventListener('error', abandonar);
    document.head.append(programa);
  });
}

function preparar(state: string): void {
  const boton = elemento('conectar') as HTMLButtonElement;
  const estado = elemento('estado');
  const decir = (clave: keyof typeof TEXTOS) => {
    estado.textContent = TEXTOS[clave];
  };
  const conexion = crearConexion(state, {
    salir: (url) => {
      boton.disabled = true;
      // Sin dejar esta página en el historial.
      globalThis.location.replace(url);
    },
    avisar: decir,
  });
  let facebook: Facebook | null = null;
  let espera: ReturnType<typeof setTimeout> | undefined;

  function abrirVentana(FB: Facebook, directo: boolean): void {
    conexion.nuevoIntento();
    clearTimeout(espera);
    decir('abierta');
    FB.login(
      (respuesta) => {
        conexion.respuesta(respuesta, directo);
        espera = setTimeout(() => {
          conexion.esperaVencida();
        }, ESPERA_NUMERO_MS);
      },
      {
        config_id: META.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      },
    );
  }

  async function conectar(): Promise<void> {
    if (facebook !== null) {
      abrirVentana(facebook, true);
      return;
    }
    boton.disabled = true;
    decir('cargando');
    try {
      facebook = await cargarFacebook();
    } catch {
      decir('sin_programa');
      boton.disabled = false;
      return;
    }
    // Queda activo: si el navegador bloqueó la ventana, el segundo clic la abre.
    boton.disabled = false;
    abrirVentana(facebook, false);
  }

  globalThis.addEventListener('message', (evento) => {
    if (esOrigenDeFacebook(evento.origin)) conexion.mensaje(evento.data);
  });
  boton.addEventListener('click', () => {
    void conectar();
  });
  elemento('volver').addEventListener('click', () => {
    conexion.cancelar();
  });
  elemento('listo').hidden = false;
}

const state = leerState(globalThis.location.hash);
// El permiso no queda a la vista ni en el historial.
globalThis.history.replaceState(null, '', globalThis.location.pathname);
if (state === null || Object.values(META).includes('')) elemento('sin-permiso').hidden = false;
else preparar(state);
