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

// El access token vive solo en memoria (nunca en localStorage). El refresh token está en
// una cookie HttpOnly que JavaScript no puede leer.
let tokenAcceso: string | null = null;
let alPerderSesion: (() => void) | null = null;
let renovacionEnCurso: Promise<RespuestaSesion | null> | null = null;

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

/**
 * Renueva la sesión con la cookie. Se serializa entre pestañas (Web Locks): si dos
 * pestañas renuevan a la vez, la segunda espera y usa la cookie ya rotada, así el
 * servidor no lo toma como una reutilización del token.
 */
export function renovarSesion(): Promise<RespuestaSesion | null> {
  renovacionEnCurso ??= (async () => {
    const ejecutar = async () => {
      const respuesta = await solicitar('/v1/auth/refresh', { method: 'POST' });
      if (!respuesta.ok) {
        tokenAcceso = null;
        return null;
      }
      const sesion = esquemaRespuestaSesion.parse(await respuesta.json());
      tokenAcceso = sesion.accessToken;
      return sesion;
    };
    try {
      if (typeof navigator !== 'undefined' && 'locks' in navigator) {
        return await navigator.locks.request('corexa-renovar-sesion', ejecutar);
      }
      return await ejecutar();
    } catch {
      return null;
    } finally {
      renovacionEnCurso = null;
    }
  })();
  return renovacionEnCurso;
}

interface OpcionesPedido<T> {
  metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  cuerpo?: unknown;
  /** Esquema de packages/shared para validar la respuesta. */
  esquema?: z.ZodType<T>;
}

/** Llama a la API con el access token; si expiró, renueva la sesión una vez y reintenta. */
export async function pedir<T>(ruta: string, opciones: OpcionesPedido<T> = {}): Promise<T> {
  const hacer = () =>
    solicitar(ruta, {
      method: opciones.metodo ?? 'GET',
      headers: {
        ...(opciones.cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
        ...(tokenAcceso === null ? {} : { authorization: `Bearer ${tokenAcceso}` }),
      },
      ...(opciones.cuerpo === undefined ? {} : { body: JSON.stringify(opciones.cuerpo) }),
    });

  let respuesta = await hacer();
  if (respuesta.status === 401 && tokenAcceso !== null) {
    if ((await renovarSesion()) === null) {
      alPerderSesion?.();
      throw await errorDeRespuesta(respuesta);
    }
    respuesta = await hacer();
  }
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (respuesta.status === 204) return undefined as T;
  const datos: unknown = await respuesta.json();
  return opciones.esquema ? opciones.esquema.parse(datos) : (datos as T);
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
  tokenAcceso = sesion.accessToken;
  return sesion;
}

export async function cerrarSesionEnApi(): Promise<void> {
  try {
    await solicitar('/v1/auth/logout', { method: 'POST' });
  } finally {
    tokenAcceso = null;
  }
}
