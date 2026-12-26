/**
 * WhatsApp automático. La lógica de negocio usa `ProveedorWhatsapp` y no sabe nada de Meta:
 * solo `meta.ts` conoce sus nombres de campos y rutas. Cada llamada usa la clave del gimnasio.
 */
import { mensajeWhatsapp, type MensajeWhatsapp } from '@corexa/shared';
import { ErrorProveedorWhatsapp, type TipoErrorMeta } from './errores.js';

export interface NumeroWhatsapp {
  /** El `phone_number_id` de Meta. */
  id: string;
  numeroVisible: string;
  nombreVerificado: string;
}

/** Los mismos estados que guarda `mensajes_whatsapp`. */
export type EstadoMensajeWhatsapp =
  'pendiente' | 'aprobado' | 'rechazado' | 'pausado' | 'deshabilitado';

export interface MensajeEnCuenta {
  metaId: string;
  nombre: string;
  estado: EstadoMensajeWhatsapp;
  /** La que le puso Meta (`UTILITY`, `MARKETING`…). */
  categoria: string | null;
  /** Código de Meta del rechazo. */
  motivo: string | null;
}

export interface DatosEnvio {
  /** Teléfono en E.164 ("+569..."). */
  destino: string;
  /** Nombre de uno de los `MENSAJES_WHATSAPP`. */
  mensaje: string;
  variables: string[];
  /** Completa la dirección del botón "Pagar"; obligatorio si el mensaje lo lleva. */
  codigoPago?: string;
  /** Meta la devuelve en sus avisos de entrega. */
  referencia: string;
}

export type ResultadoEnvioWhatsapp =
  | { ok: true; proveedorId: string }
  | { ok: false; tipo: TipoErrorMeta; codigo: number | null; error: string };

export function envioFallido(tipo: TipoErrorMeta, codigo: number | null): ResultadoEnvioWhatsapp {
  return { ok: false, tipo, codigo, error: new ErrorProveedorWhatsapp(tipo, codigo).message };
}

/** La definición del mensaje, o `undefined` si al envío le falta algo y no debe salir. */
export function mensajeDelEnvio(datos: DatosEnvio): MensajeWhatsapp | undefined {
  const mensaje = mensajeWhatsapp(datos.mensaje);
  if (!mensaje) return undefined;
  const completas =
    datos.variables.length === mensaje.ejemplo.length && !datos.variables.includes('');
  const conCodigo = !mensaje.conPago || Boolean(datos.codigoPago);
  return completas && conCodigo ? mensaje : undefined;
}

/** Salvo `enviar`, que devuelve el resultado, las fallas lanzan `ErrorProveedorWhatsapp`. */
export interface ProveedorWhatsapp {
  /** Cambia el código de la ventana de Meta (dura poco) por la clave del gimnasio. */
  canjearCodigo(code: string): Promise<string>;
  numerosDeLaCuenta(token: string, wabaId: string): Promise<NumeroWhatsapp[]>;
  /** Si ya se usa en WhatsApp Business del celular: entonces no se debe registrar. */
  estaEnAppDelCelular(token: string, phoneNumberId: string): Promise<boolean>;
  registrarNumero(token: string, phoneNumberId: string, pin: string): Promise<void>;
  /** Para recibir los avisos de entrega de esa cuenta. */
  suscribir(token: string, wabaId: string): Promise<void>;
  desuscribir(token: string, wabaId: string): Promise<void>;
  /** Los mensajes en español de la cuenta. */
  mensajes(token: string, wabaId: string): Promise<MensajeEnCuenta[]>;
  crearMensaje(token: string, wabaId: string, mensaje: MensajeWhatsapp): Promise<MensajeEnCuenta>;
  enviar(token: string, phoneNumberId: string, datos: DatosEnvio): Promise<ResultadoEnvioWhatsapp>;
}
