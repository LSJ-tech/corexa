'use client';

import { tienePermiso } from '@corexa/shared';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { QrDeDatos } from '@/components/datos-socio/codigo';
import { RevisarDatos } from '@/components/datos-socio/revisar';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { useSesion } from '@/lib/sesion';

/** "Actualiza tus datos" en el panel. */
export default function PaginaDatosPorAprobar() {
  const { usuario } = useSesion();
  const router = useRouter();
  const disponible =
    usuario?.gimnasio?.actualizarDatos === true && tienePermiso(usuario.rol, 'datos_socio.revisar');

  useEffect(() => {
    document.title = 'Datos por aprobar · Corexa Gym';
  }, []);

  // Apagada o sin permiso: se muestra Socios, como la pestaña Rescate muestra "Hoy".
  useEffect(() => {
    if (!disponible) router.replace('/socios');
  }, [disponible, router]);

  if (!disponible) return null;

  return (
    <>
      <EncabezadoPagina titulo="Datos por aprobar" />
      <div className="flex flex-col gap-6">
        <RevisarDatos />
        {tienePermiso(usuario.rol, 'datos_socio.codigo') && <QrDeDatos />}
      </div>
    </>
  );
}
