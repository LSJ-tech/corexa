import type { MetadataRoute } from 'next';
import manifestDelPanel from '@/app/manifest';

/** El manifest de la tablet de entrada: su ícono abre la cámara, sin las barras del navegador. */
export function GET(): Response {
  const { background_color, theme_color, lang, icons } = manifestDelPanel();
  const manifest: MetadataRoute.Manifest = {
    name: 'Ingreso',
    short_name: 'Ingreso',
    id: '/tablet',
    start_url: '/tablet',
    scope: '/tablet',
    display: 'fullscreen',
    background_color,
    theme_color,
    lang,
    icons,
  };
  return new Response(JSON.stringify(manifest), {
    headers: {
      'content-type': 'application/manifest+json',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}
