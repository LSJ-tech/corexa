/**
 * Lo que la página entiende de Meta y cuándo vuelve al panel (diseño 2026-12-25, §6). Sin DOM, para
 * poder probarlo. Nada se guarda ni se escribe en la consola: el permiso, el código y los
 * identificadores viven en memoria hasta salir.
 */

/** Fija: nunca se vuelve a una dirección recibida. */
export const URL_VUELTA = 'https://app.corexa.cl/configuracion/whatsapp/conectado';

const STATE = /^[\w.-]{1,1024}$/;
/** Los identificadores de Meta son números. */
const ID_META = /^\d{1,30}$/;
const LARGO_MAXIMO_CODIGO = 1024;

export function leerState(fragmento: string): string | null {
  const state = fragmento.slice(1);
  return STATE.test(state) ? state : null;
}

/** `https` de facebook.com o de un subdominio suyo, sin conformarse con que termine parecido. */
export function esOrigenDeFacebook(origen: string): boolean {
  if (!URL.canParse(origen)) return false;
  const { protocol, hostname } = new URL(origen);
  return (
    protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'))
  );
}

export type MensajeMeta =
  | { tipo: 'numero'; wabaId: string; phoneNumberId: string }
  | { tipo: 'sin_numero' }
  | { tipo: 'cancelado' }
  | { tipo: 'falla' };

function campo(objeto: unknown, nombre: string): unknown {
  return typeof objeto === 'object' && objeto !== null
    ? (objeto as Record<string, unknown>)[nombre]
    : undefined;
}

function id(valor: unknown): string | null {
  return typeof valor === 'string' && ID_META.test(valor) ? valor : null;
}

function leerJson(texto: unknown): unknown {
  if (typeof texto !== 'string') return null;
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    // El programa de Facebook manda otros mensajes que no son JSON.
    return null;
  }
}

function numeroElegido(datos: unknown): MensajeMeta {
  const wabaId = id(campo(datos, 'waba_id'));
  const phoneNumberId = id(campo(datos, 'phone_number_id'));
  if (wabaId === null || phoneNumberId === null) return { tipo: 'sin_numero' };
  return { tipo: 'numero', wabaId, phoneNumberId };
}

/** El mensaje `WA_EMBEDDED_SIGNUP`; `null` si es otra cosa. */
export function leerMensaje(crudo: unknown): MensajeMeta | null {
  const mensaje = leerJson(crudo);
  if (campo(mensaje, 'type') !== 'WA_EMBEDDED_SIGNUP') return null;
  const evento = campo(mensaje, 'event');
  const datos = campo(mensaje, 'data');
  if (evento === 'ERROR') return { tipo: 'falla' };
  if (evento === 'CANCEL') {
    return { tipo: campo(datos, 'error_message') === undefined ? 'cancelado' : 'falla' };
  }
  return typeof evento === 'string' && evento.startsWith('FINISH') ? numeroElegido(datos) : null;
}

/** El código de la respuesta de `FB.login`. */
function leerCodigo(respuesta: unknown): string | null {
  const codigo = campo(campo(respuesta, 'authResponse'), 'code');
  const valido =
    typeof codigo === 'string' && codigo !== '' && codigo.length <= LARGO_MAXIMO_CODIGO;
  return valido ? codigo : null;
}

export type Aviso = 'reintentar' | 'falla' | 'sin_numero';

interface Salidas {
  salir: (url: string) => void;
  avisar: (aviso: Aviso) => void;
}

/** Junta el código y el número, que llegan en cualquier orden, y sale una sola vez. */
export function crearConexion(state: string, { salir, avisar }: Salidas) {
  let codigo: string | null = null;
  let numero: { wabaId: string; phoneNumberId: string } | null = null;
  let terminada = false;

  function volver(datos: Record<string, string>): void {
    if (terminada) return;
    terminada = true;
    // En el fragmento: no viaja a ningún servidor.
    salir(`${URL_VUELTA}#${new URLSearchParams(datos).toString()}`);
  }

  const cancelar = () => {
    volver({ cancelado: '1' });
  };

  function completar(): void {
    if (codigo === null || numero === null) return;
    volver({ state, code: codigo, ...numero });
  }

  return {
    /** Antes de abrir la ventana: lo que dejó un intento anterior no se mezcla con el nuevo. */
    nuevoIntento(): void {
      codigo = null;
      numero = null;
    },
    /** Un mensaje cuyo origen ya se comprobó que es de Facebook. */
    mensaje(crudo: unknown): void {
      const mensaje = leerMensaje(crudo);
      if (mensaje === null || terminada) return;
      if (mensaje.tipo === 'numero') {
        const { wabaId, phoneNumberId } = mensaje;
        numero = { wabaId, phoneNumberId };
        completar();
      } else if (mensaje.tipo === 'cancelado') {
        cancelar();
      } else {
        avisar(mensaje.tipo);
      }
    },
    /**
     * La respuesta de `FB.login`. `directo`: la ventana se pidió en el mismo clic, así que el
     * navegador no la bloqueó y volver sin código es haberla cerrado.
     */
    respuesta(respuesta: unknown, directo: boolean): void {
      codigo = leerCodigo(respuesta);
      if (codigo !== null) completar();
      else if (directo) cancelar();
      else if (!terminada) avisar('reintentar');
    },
    /** Llegó el código y el número nunca apareció. */
    esperaVencida(): void {
      if (!terminada && codigo !== null) avisar('sin_numero');
    },
    cancelar,
  };
}
