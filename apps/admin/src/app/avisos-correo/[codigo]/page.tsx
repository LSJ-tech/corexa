import type { Metadata } from 'next';
import { BajaCorreo } from '@/components/avisos-correo/baja';

/** El título no lleva el código del enlace ni nada del socio. */
export const metadata: Metadata = {
  title: { absolute: 'Avisos por correo' },
  robots: { index: false, follow: false },
};

/** Lo que abre el enlace "No quiero recibir estos avisos" de los correos. */
export default async function PaginaAvisosCorreo({
  params,
}: Readonly<{ params: Promise<{ codigo: string }> }>) {
  const { codigo } = await params;
  return <BajaCorreo codigo={codigo} />;
}
