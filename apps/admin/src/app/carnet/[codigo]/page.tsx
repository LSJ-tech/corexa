import type { Metadata } from 'next';
import { CarnetSocio } from '@/components/carnet/carnet';
import { urlIconoCarnet } from '@/lib/icono-carnet';

interface Props {
  params: Promise<{ codigo: string }>;
}

/**
 * La página de Mi carnet se agrega a la pantalla de inicio: lleva su propio manifest (en vez del
 * manifest del panel) para que el ícono abra el carnet. Nada aquí menciona al socio.
 */
export async function generateMetadata({ params }: Readonly<Props>): Promise<Metadata> {
  const { codigo } = await params;
  return {
    title: { absolute: 'Mi carnet' },
    manifest: `/carnet/${encodeURIComponent(codigo)}/manifest.webmanifest`,
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, title: 'Mi carnet' },
    // El iPhone toma el ícono de aquí. Al declararlos, Next ya no agrega los de la raíz.
    icons: { icon: '/icon.svg', apple: urlIconoCarnet(codigo, 192) },
  };
}

/** Lo que abre el socio desde su enlace personal. El carnet se pide desde su navegador. */
export default async function PaginaCarnet({ params }: Readonly<Props>) {
  const { codigo } = await params;
  return <CarnetSocio codigo={codigo} />;
}
