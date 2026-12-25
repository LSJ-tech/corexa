import { esquemaRespuestaSesion, type DetalleCampo, type RespuestaSesion } from '@corexa/shared';
import type { z } from 'zod';

/** URL de la API. En desarrollo, mismo sitio que el panel (localhost) para que viaje la cookie. */
export const URL_API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class ErrorApi extends Error {
  override name = 'ErrorApi';

  constructor(
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
    readonly detalles: DetalleCampo[] = [],
  ) {
    super(mensaje);
  }

  /** Mensaje del error para un campo del formulario, si la API lo indicó. */
  deCampo(campo: string): string | undefined {
    return this.detalles.find((d) => d.campo === campo)?.mensaje;
  }
}

/**
 * La API pudo haber guardado el cambio aunque aquí se vea un error: sin conexión, error
 * del servidor o una respuesta que no se pudo leer.
 */
export function resultadoIncierto(causa: unknown): boolean {
  return !(causa instanceof ErrorApi) || causa.estado === 0 || causa.estado >= 500;
}

// El access token vive solo en memoria (nunca en localStorage). El refresh token está en
// una cookie HttpOnly que JavaScript no puede leer.
let tokenAcceso: string | null = null;
let alPerderSesion: (() => void) | null = null;
let renovacionEnCurso: Promise<RespuestaSesion | null> | null = null;
/** Cambia al iniciar o cerrar sesión: una renovación pedida antes ya no puede pisar lo nuevo. */
let turno = 0;

export function turnoDeSesion(): number {
  return turno;
}

export function fijarTokenAcceso(token: string | null): void {
  tokenAcceso = token;
}

export function alExpirarSesion(manejador: (() => void) | null): void {
  alPerderSesion = manejador;
}

async function errorDeRespuesta(respuesta: Response): Promise<ErrorApi> {
  try {
    const cuerpo = (await respuesta.json()) as {
      error?: { codigo?: string; mensaje?: string; detalles?: DetalleCampo[] };
    };
    if (cuerpo.error?.mensaje !== undefined) {
      return new ErrorApi(
        respuesta.status,
        cuerpo.error.codigo ?? 'ERROR',
        cuerpo.error.mensaje,
        cuerpo.error.detalles ?? [],
      );
    }
  } catch {
    // La respuesta no era JSON: se usa el mensaje genérico.
  }
  return new ErrorApi(
    respuesta.status,
    'ERROR',
    'Ocurrió un error inesperado. Intenta nuevamente.',
  );
}

async function solicitar(ruta: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${URL_API}${ruta}`, { ...init, credentials: 'include' });
  } catch {
    throw new ErrorApi(
      0,
      'SIN_CONEXION',
      'No pudimos conectar con el servidor. Revisa tu conexión.',
    );
  }
}

async function leerSesion(respuesta: Response): Promise<RespuestaSesion> {
  try {
    return esquemaRespuestaSesion.parse(await respuesta.json());
  } catch {
    throw new ErrorApi(0, 'ERROR', 'Ocurrió un error inesperado. Intenta nuevamente.');
  }
}

/**
 * Renueva la sesión con la cookie. Se serializa entre pestañas (Web Locks): si dos
 * pestañas renuevan a la vez, la segunda espera y usa la cookie ya rotada, así el
 * servidor no lo toma como una reutilización del token.
 *
 * `null` solo si la API dice que no hay sesión (401 o 403). Cualquier otra falla (sin conexión,
 * límite de uso, error del servidor, respuesta ilegible) se lanza y conserva el access token.
 */
export function renovarSesion(): Promise<RespuestaSesion | null> {
  renovacionEnCurso ??= (async () => {
    const ejecutar = async () => {
      const turnoAlPedir = turno;
      const respuesta = await solicitar('/v1/auth/refresh', { method: 'POST' });
      if (respuesta.status === 401 || respuesta.status === 403) {
        if (turnoAlPedir === turno) tokenAcceso = null;
        return null;
      }
      if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
      const sesion = await leerSesion(respuesta);
      if (turnoAlPedir === turno) tokenAcceso = sesion.accessToken;
      return sesion;
    };
    try {
      if (typeof navigator !== 'undefined' && 'locks' in navigator) {
        return await navigator.locks.request('corexa-renovar-sesion', ejecutar);
      }
      return await ejecutar();
    } finally {
      renovacionEnCurso = null;
    }
  })();
  return renovacionEnCurso;
}

interface OpcionesPedido<T> {
  metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Se envía como JSON; un FormData (archivos) va tal cual. */
  cuerpo?: unknown;
  /** Esquema de packages/shared para validar la respuesta. */
  esquema?: z.ZodType<T>;
}

/** Pedido con el access token; si expiró, renueva la sesión una vez y reintenta. */
async function conSesion(ruta: string, metodo: string, cuerpo?: unknown): Promise<Response> {
  const hacer = () => {
    const headers: Record<string, string> = {};
    let body: BodyInit | null = null;
    if (cuerpo instanceof FormData) {
      // Sin content-type: el navegador pone el multipart con su separador.
      body = cuerpo;
    } else if (cuerpo !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(cuerpo);
    }
    if (tokenAcceso !== null) headers.authorization = `Bearer ${tokenAcceso}`;
    return solicitar(ruta, { method: metodo, headers, body });
  };

  let respuesta = await hacer();
  if (respuesta.status === 401 && tokenAcceso !== null) {
    if ((await renovarSesion()) === null) {
      alPerderSesion?.();
      throw await errorDeRespuesta(respuesta);
    }
    respuesta = await hacer();
  }
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  return respuesta;
}

/** Como `pedir`, y además dice con qué estado respondió la API (200 o 201, por ejemplo). */
export async function pedirConEstado<T>(
  ruta: string,
  opciones: OpcionesPedido<T> = {},
): Promise<{ estado: number; datos: T }> {
  const respuesta = await conSesion(ruta, opciones.metodo ?? 'GET', opciones.cuerpo);
  const estado = respuesta.status;
  if (estado === 204) return { estado, datos: undefined as T };
  const datos: unknown = await respuesta.json();
  return { estado, datos: opciones.esquema ? opciones.esquema.parse(datos) : (datos as T) };
}

/** Llama a la API y devuelve su respuesta JSON. */
export async function pedir<T>(ruta: string, opciones: OpcionesPedido<T> = {}): Promise<T> {
  return (await pedirConEstado(ruta, opciones)).datos;
}

/** Descarga un archivo protegido: un enlace simple no lleva el access token. */
export async function descargar(ruta: string): Promise<Blob> {
  const respuesta = await conSesion(ruta, 'GET');
  return respuesta.blob();
}

export async function iniciarSesionEnApi(
  email: string,
  password: string,
): Promise<RespuestaSesion> {
  const respuesta = await solicitar('/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  const sesion = esquemaRespuestaSesion.parse(await respuesta.json());
  turno += 1;
  tokenAcceso = sesion.accessToken;
  return sesion;
}

export async function cerrarSesionEnApi(): Promise<void> {
  turno += 1;
  try {
    await solicitar('/v1/auth/logout', { method: 'POST' });
  } finally {
    // También lo que se haya pedido mientras se cerraba.
    turno += 1;
    tokenAcceso = null;
  }
}

/**
 * Sale del soporte: cierra solo la sesión de soporte. La del superadmin sigue en su propia
 * cookie, así que al recargar el panel se recupera sin volver a ingresar.
 */
export async function salirDelSoporteEnApi(): Promise<void> {
  turno += 1;
  try {
    const respuesta = await solicitar('/v1/auth/soporte/salir', { method: 'POST' });
    if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  } finally {
    turno += 1;
    tokenAcceso = null;
  }
}
