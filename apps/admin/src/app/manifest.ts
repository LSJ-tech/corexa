import type { MetadataRoute } from 'next';

/** Manifest de la PWA. Los íconos son brand/corexa-isotipo.svg rasterizado. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'COREXA Gym',
    short_name: 'COREXA Gym',
    description: 'Gestión de socios, membresías y cobranza para gimnasios.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F1F5F9',
    theme_color: '#101828',
    lang: 'es-CL',
    icons: [192, 512].map((lado) => ({
      src: `/brand/icono-${lado}.png`,
      sizes: `${lado}x${lado}`,
      type: 'image/png',
    })),
  };
}
