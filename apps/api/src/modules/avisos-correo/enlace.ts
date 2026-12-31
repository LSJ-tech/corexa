import type { Config } from '../../config/env.js';
import type { BajaCorreo } from '../mensajeria/canal.js';

/**
 * Los enlaces para dejar de recibir correos de un socio (diseño 2026-12-28, §2). El código es
 * secreto: lo que se arma aquí va al correo y a ninguna otra parte.
 */
export function bajaDeCorreo(
  config: Pick<Config, 'APP_URL' | 'API_URL'>,
  p: { gimnasio: string; codigoAvisos: string },
): BajaCorreo {
  const ruta = `/avisos-correo/${p.codigoAvisos}`;
  const pagina = `${config.APP_URL}${ruta}`;
  // El clic de los programas de correo (RFC 8058) exige https.
  if (!config.API_URL.startsWith('https://')) return { gimnasio: p.gimnasio, pagina };
  return { gimnasio: p.gimnasio, pagina, unClic: `${config.API_URL}/v1${ruta}/baja` };
}
