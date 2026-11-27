import type { MetadataRoute } from 'next';

/**
 * Manifest de la PWA. Faltan los íconos: deben generarse rasterizando
 * brand/corexa-isotipo.svg (archivo oficial que aún no está en el repositorio).
 * Sin íconos el navegador no ofrece instalarla.
 */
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
  };
}
