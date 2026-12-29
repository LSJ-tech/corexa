import type { Metadata } from 'next';
import { PantallaIngreso } from '@/components/tablet/pantalla-ingreso';

/**
 * La tablet de entrada se agrega a la pantalla de inicio: lleva su propio manifest (en vez del
 * manifest del panel) para que el ícono «Ingreso» abra la cámara.
 */
export const metadata: Metadata = {
  title: 'Ingreso',
  manifest: '/tablet/manifest.webmanifest',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Ingreso' },
};

export default function PaginaTablet() {
  return <PantallaIngreso />;
}
