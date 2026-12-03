import { esquemaEstadoCartel, esquemaRespuestaCartel, type RespuestaCartel } from '@corexa/shared';
import { URL_API } from '@/lib/api';

/** La página del cartel no tiene sesión: solo el código impreso. */
export class CartelInactivo extends Error {
  override name = 'CartelInactivo';
}
export class DemasiadosIntentos extends Error {
  override name = 'DemasiadosIntentos';
}

async function pedirCartel(ruta: string, rut?: string): Promise<unknown> {
  const respuesta = await fetch(
    `${URL_API}/v1/asistencia/cartel/${ruta}`,
    rut === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rut }),
        },
  );
  if (respuesta.status === 404) throw new CartelInactivo();
  if (respuesta.status === 429) throw new DemasiadosIntentos();
  if (!respuesta.ok) throw new Error(`La API respondió ${String(respuesta.status)}`);
  return respuesta.json();
}

export async function gimnasioDelCartel(codigo: string): Promise<string> {
  return esquemaEstadoCartel.parse(await pedirCartel(encodeURIComponent(codigo))).gimnasio;
}

export async function marcarConCartel(codigo: string, rut: string): Promise<RespuestaCartel> {
  const respuesta = await pedirCartel(`${encodeURIComponent(codigo)}/ingresos`, rut);
  return esquemaRespuestaCartel.parse(respuesta);
}
