import type { Metadata, Viewport } from 'next';
import { Inter, Manrope } from 'next/font/google';
import type { ReactNode } from 'react';
import { ProveedorAvisos } from '@/components/ui/avisos';
import { ProveedorSesion } from '@/lib/sesion';
import './globals.css';

// Fuentes autohospedadas por next/font: no dependen de servicios externos al usarse.
const inter = Inter({ subsets: ['latin'], variable: '--fuente-inter', display: 'swap' });
const manrope = Manrope({ subsets: ['latin'], variable: '--fuente-manrope', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'COREXA Gym', template: '%s · COREXA Gym' },
  description: 'Gestión de socios, membresías y cobranza para gimnasios.',
  applicationName: 'COREXA Gym',
};

export const viewport: Viewport = {
  themeColor: '#101828',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es-CL" className={`${inter.variable} ${manrope.variable}`}>
      <body className="min-h-dvh antialiased">
        <ProveedorAvisos>
          <ProveedorSesion>{children}</ProveedorSesion>
        </ProveedorAvisos>
      </body>
    </html>
  );
}
