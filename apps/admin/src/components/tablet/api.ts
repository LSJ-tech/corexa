import { esquemaEstadoTablet, esquemaRespuestaTablet, type RespuestaTablet } from '@corexa/shared';
import { URL_API } from '@/lib/api';

/** La tablet no tiene sesión del panel: solo la cookie de su dispositivo. */
export class TabletDesactivada extends Error {
  override name = 'TabletDesactivada';
}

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
  if (!respuesta.ok) throw new Error(`La API respondió ${String(respuesta.status)}`);
  return respuesta.json();
}

export async function gimnasioDeLaTablet(): Promise<string> {
  return esquemaEstadoTablet.parse(await pedirTablet('estado')).gimnasio;
}

export async function registrarLectura(codigo: string): Promise<RespuestaTablet> {
  return esquemaRespuestaTablet.parse(await pedirTablet('ingresos', codigo));
}
