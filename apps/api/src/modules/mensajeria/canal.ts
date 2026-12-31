import type { NombrePlantilla } from '@corexa/shared';

/**
 * Mensajería (CLAUDE.md §13). La lógica de negocio usa `CanalMensajeria` y no sabe nada
 * de Resend. WhatsApp va aparte, con la cuenta de cada gimnasio (`modules/whatsapp`).
 */
export type NombreCanal = 'whatsapp' | 'correo';

/** Cómo deja el socio de recibir correos. Lleva su código: no se anota en registros ni en la base. */
export interface BajaCorreo {
  gimnasio: string;
  /** La página con el botón "No recibir más avisos". */
  pagina: string;
  /** Para el botón de baja de Gmail y otros programas. Solo con la API en https. */
  unClic?: string;
}

export interface MensajeSaliente {
  /** Dirección de correo. */
  destino: string;
  plantilla: NombrePlantilla;
  variables: string[];
  /** Para el encabezado del correo. */
  gimnasio?: string;
  /** Enlace de pago del socio, para el botón del correo. No se anota en registros ni en la base. */
  urlPago?: string;
  baja?: BajaCorreo;
  claveIdempotencia: string;
}

export interface EnvioFallido {
  ok: false;
  error: string;
  reintentable: boolean;
  /** El mensaje pudo haber llegado (sin respuesta, 5xx). Ausente: es seguro que no salió. */
  incierto?: boolean;
  /** Se agotó el cupo del proveedor: no tiene sentido seguir intentando hoy. */
  sinCupo?: boolean;
}

export type ResultadoEnvio = { ok: true; proveedorId: string } | EnvioFallido;

/** Por qué no salió, para el registro: nunca el texto del proveedor. */
export function codigoDeEnvio({ sinCupo, incierto }: EnvioFallido): string {
  if (sinCupo === true) return 'sin_cupo';
  if (incierto === true) return 'incierto';
  return 'rechazado';
}

export interface CanalMensajeria {
  readonly canal: NombreCanal;
  /** No lanza por fallas del proveedor: las devuelve en el resultado. */
  enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio>;
}

export interface Adjunto {
  nombre: string;
  tipo: string;
  contenidoBase64: string;
  /** Para mostrarlo dentro del HTML con `cid:<idContenido>`. */
  idContenido?: string;
}

/** Correo del sistema (por ejemplo, la recuperación de contraseña), sin plantilla. */
export interface CorreoSimple {
  destino: string;
  asunto: string;
  texto: string;
  html?: string;
  adjuntos?: Adjunto[];
  /** Solo en los correos al socio que dependen de su permiso. El HTML ya trae el enlace. */
  baja?: BajaCorreo;
  claveIdempotencia: string;
}

export interface CanalCorreo extends CanalMensajeria {
  /** Como `enviar`: las fallas del proveedor vuelven en el resultado. */
  enviarCorreo(correo: CorreoSimple): Promise<ResultadoEnvio>;
}

export const ESPERA_MAXIMA_MS = 10_000;

export type RespuestaProveedor =
  { estado: number; datos: unknown } | { fallo: 'sin_tiempo' | 'sin_conexion' };

/**
 * POST con JSON a un proveedor, con plazo máximo. No devuelve el error original: podría
 * llevar la clave o datos del destinatario a los registros.
 */
export async function publicarJson(peticion: {
  fetch: typeof fetch;
  url: string;
  token: string;
  cabeceras?: Record<string, string>;
  cuerpo: unknown;
  esperaMs?: number;
}): Promise<RespuestaProveedor> {
  const senal = AbortSignal.timeout(peticion.esperaMs ?? ESPERA_MAXIMA_MS);
  try {
    const respuesta = await peticion.fetch(peticion.url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${peticion.token}`,
        'content-type': 'application/json',
        ...peticion.cabeceras,
      },
      body: JSON.stringify(peticion.cuerpo),
      signal: senal,
    });
    const datos: unknown = await respuesta.json().catch(() => null);
    return { estado: respuesta.status, datos };
  } catch {
    return { fallo: senal.aborted ? 'sin_tiempo' : 'sin_conexion' };
  }
}

/** Lee una propiedad de una respuesta cuyo formato no está garantizado. */
export function propiedad(valor: unknown, nombre: string): unknown {
  return typeof valor === 'object' && valor !== null
    ? (valor as Record<string, unknown>)[nombre]
    : undefined;
}

export function esExito(estado: number): boolean {
  return estado >= 200 && estado < 300;
}

/**
 * Límite de envíos o caída del proveedor. Repetir solo es seguro si el proveedor admite
 * clave de idempotencia (Resend).
 */
export function esEstadoTransitorio(estado: number): boolean {
  return estado === 429 || estado >= 500;
}
