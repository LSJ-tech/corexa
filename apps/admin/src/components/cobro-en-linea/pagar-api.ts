import {
  esquemaCobroCancelado,
  esquemaEstadoInscripcion,
  esquemaEstadoPagina,
  esquemaEstadoRevision,
  esquemaUrlInscripcion,
  esquemaUrlPago,
  type EstadoInscripcion,
  type EstadoPagina,
  type EstadoRevision,
} from '@corexa/shared';
import { URL_API } from '@/lib/api';

/** La página de pago del socio no tiene sesión: solo el código de su enlace. */
export class PagoRechazado extends Error {
  override name = 'PagoRechazado';

  constructor(
    readonly estado: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

/** Un dato de la dirección de vuelta: Mercado Pago escribe "null" cuando no lo tiene. */
export const datoDeMercadoPago = (valor: string | null) =>
  valor === 'null' || valor === '' ? null : valor;

export const TEXTO_SIN_CONEXION = 'Sin conexión, intenta en un momento.';
const TEXTO_DEMASIADOS = 'Demasiados intentos. Espera un momento y vuelve a intentarlo.';
const TEXTO_NO_PUDO = 'No pudimos preparar tu pago. Intenta de nuevo en unos minutos.';

async function textoDelError(respuesta: Response): Promise<string> {
  if (respuesta.status === 429) return TEXTO_DEMASIADOS;
  try {
    const cuerpo = (await respuesta.json()) as { error?: { mensaje?: unknown } };
    const mensaje = cuerpo.error?.mensaje;
    if (typeof mensaje === 'string' && mensaje !== '') return mensaje;
  } catch {
    // Sin cuerpo legible: se usa el texto general.
  }
  return TEXTO_NO_PUDO;
}

async function llamar(ruta: string, cuerpo?: unknown): Promise<unknown> {
  let respuesta: Response;
  try {
    respuesta = await fetch(
      `${URL_API}/v1/pagar/${ruta}`,
      cuerpo === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(cuerpo),
          },
    );
  } catch {
    throw new PagoRechazado(0, TEXTO_SIN_CONEXION);
  }
  if (!respuesta.ok) throw new PagoRechazado(respuesta.status, await textoDelError(respuesta));
  return respuesta.json();
}

export async function leerEstadoPagina(codigo: string): Promise<EstadoPagina> {
  return esquemaEstadoPagina.parse(await llamar(encodeURIComponent(codigo)));
}

/** Crea el cobro y devuelve a dónde mandar al socio a pagar. */
export async function crearCobroDePago(codigo: string, periodos: number): Promise<string> {
  const respuesta = await llamar(`${encodeURIComponent(codigo)}/cobros`, { periodos });
  return esquemaUrlPago.parse(respuesta).urlPago;
}

/** A la vuelta de Mercado Pago: cómo va el pago de ese cobro (`pagoId`: el de la dirección). */
export async function revisarPago(
  codigo: string,
  cobroId: string,
  pagoId: string | null,
): Promise<EstadoRevision['estado']> {
  const ruta = `${encodeURIComponent(codigo)}/cobros/${encodeURIComponent(cobroId)}/revisar`;
  const cuerpo = pagoId === null ? {} : { pagoProveedorId: pagoId };
  return esquemaEstadoRevision.parse(await llamar(ruta, cuerpo)).estado;
}

/** El socio inscribe su tarjeta: devuelve a dónde mandarlo en Mercado Pago. El correo solo va allá. */
export async function inscribirAutomatico(codigo: string, correo: string): Promise<string> {
  const respuesta = await llamar(`${encodeURIComponent(codigo)}/automatico`, { correo });
  return esquemaUrlInscripcion.parse(respuesta).urlInscripcion;
}

/** El socio cancela su cobro automático (también si ya no tenía uno). */
export async function cancelarAutomatico(codigo: string): Promise<void> {
  esquemaCobroCancelado.parse(
    await llamar(`${encodeURIComponent(codigo)}/automatico/cancelar`, {}),
  );
}

/** A la vuelta de Mercado Pago: cómo va la inscripción (la API la consulta, no la da por hecha). */
export async function revisarInscripcion(codigo: string): Promise<EstadoInscripcion['estado']> {
  const respuesta = await llamar(`${encodeURIComponent(codigo)}/automatico/revisar`, {});
  return esquemaEstadoInscripcion.parse(respuesta).estado;
}
