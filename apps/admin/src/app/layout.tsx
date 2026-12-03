import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { ProveedorAvisos } from '@/components/ui/avisos';
import { ProveedorSesion } from '@/lib/sesion';
import './globals.css';

// Fuentes autohospedadas por next/font: no dependen de servicios externos al usarse.
const plex = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--fuente-plex',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Corexa Gym', template: '%s · Corexa Gym' },
  description: 'Gestión de socios, membresías y cobranza para gimnasios.',
  applicationName: 'Corexa Gym',
};

export const viewport: Viewport = {
  themeColor: '#101828',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es-CL" className={plex.variable}>
      <body className="min-h-dvh antialiased">
        <ProveedorAvisos>
          <ProveedorSesion>{children}</ProveedorSesion>
        </ProveedorAvisos>
      </body>
    </html>
  );
}
