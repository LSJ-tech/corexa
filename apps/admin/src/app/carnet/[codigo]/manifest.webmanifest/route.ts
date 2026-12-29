import type { MetadataRoute } from 'next';
import manifestDelPanel from '@/app/manifest';
import { urlIconoCarnet } from '@/lib/icono-carnet';

/** La forma de un código de carnet. No se consulta la API: no se dice si el código existe. */
const CODIGO_VALIDO = /^[A-Za-z0-9_-]{22}$/;

/** Lleva el código en la dirección: no se guarda ni aparece en buscadores. */
const CABECERAS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };

/** El manifest de un carnet: el ícono de la pantalla de inicio abre esa misma página. */
export async function GET(
  _pedido: Request,
  { params }: Readonly<{ params: Promise<{ codigo: string }> }>,
): Promise<Response> {
  const { codigo } = await params;
  if (!CODIGO_VALIDO.test(codigo)) return new Response(null, { status: 404, headers: CABECERAS });
  const ruta = `/carnet/${codigo}`;
  const { background_color, theme_color, lang } = manifestDelPanel();
  const icono = (lado: 192 | 512) => ({
    src: urlIconoCarnet(codigo, lado),
    sizes: `${String(lado)}x${String(lado)}`,
    type: 'image/png',
  });
  const manifest: MetadataRoute.Manifest = {
    name: 'Mi carnet',
    short_name: 'Mi carnet',
    id: ruta,
    start_url: ruta,
    scope: ruta,
    display: 'standalone',
    background_color,
    theme_color,
    lang,
    // Android toma el ícono de aquí: el de 192 es el normal y el de 512, el que le deja
    // llenar el círculo (su dibujo ya viene con el margen que Android puede recortar).
    icons: [icono(192), { ...icono(512), purpose: 'maskable' }],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { ...CABECERAS, 'content-type': 'application/manifest+json' },
  });
}
