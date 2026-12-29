import { URL_API } from '@/lib/api';

/**
 * El ícono de un carnet: el logo de su gimnasio o, sin logo, el de COREXA; lo decide la API. Se
 * arma solo con el código: el panel no la consulta.
 */
export function urlIconoCarnet(codigo: string, lado: 192 | 512): string {
  return `${URL_API}/v1/carnet/${encodeURIComponent(codigo)}/icono/${String(lado)}`;
}
