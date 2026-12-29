import { esquemaEstadoTablet, esquemaRespuestaTablet, type RespuestaTablet } from '@corexa/shared';
import { URL_API } from '@/lib/api';

/** La tablet no tiene sesión del panel: solo la cookie de su dispositivo. */
export class TabletDesactivada extends Error {
  override name = 'TabletDesactivada';
}

/** El código de activación no sirve o hubo demasiados intentos: el mensaje lo manda la API. */
export class CodigoRechazado extends Error {
  override name = 'CodigoRechazado';
}

const ESTADOS_DE_RECHAZO: ReadonlySet<number> = new Set([400, 429]);

async function pedirTablet(ruta: string, codigo?: string): Promise<unknown> {
  const respuesta = await fetch(`${URL_API}/v1/asistencia/tablet/${ruta}`, {
    credentials: 'include',
    ...(codigo === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ codigo }),
        }),
  });
  if (respuesta.status === 401) throw new TabletDesactivada();
  if (ruta === 'activar' && ESTADOS_DE_RECHAZO.has(respuesta.status)) {
    const cuerpo = (await respuesta.json()) as { error: { mensaje: string } };
    throw new CodigoRechazado(cuerpo.error.mensaje);
  }
  if (!respuesta.ok) throw new Error(`La API respondió ${String(respuesta.status)}`);
  return respuesta.json();
}

export async function gimnasioDeLaTablet(): Promise<string> {
  return esquemaEstadoTablet.parse(await pedirTablet('estado')).gimnasio;
}

/** Deja este equipo como tablet de entrada (la cookie la pone la API) y dice de qué gimnasio. */
export async function activarTablet(codigo: string): Promise<string> {
  return esquemaEstadoTablet.parse(await pedirTablet('activar', codigo)).gimnasio;
}

export async function registrarLectura(codigo: string): Promise<RespuestaTablet> {
  return esquemaRespuestaTablet.parse(await pedirTablet('ingresos', codigo));
}
