'use client';

import { tienePermiso } from '@corexa/shared';
import { useEffect } from 'react';
import { InformeDelMes } from '@/components/reportes/informe-del-mes';
import { EstadoVacio } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { useSesion } from '@/lib/sesion';

export default function PaginaReportes() {
  const { usuario } = useSesion();
  useEffect(() => {
    document.title = 'Reportes · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina titulo="Reportes" descripcion="Cómo le fue a tu gimnasio, mes a mes." />
      {usuario !== null && tienePermiso(usuario.rol, 'reportes.ver') ? (
        <InformeDelMes />
      ) : (
        <EstadoVacio titulo="Solo el administrador y el staff pueden ver los reportes." />
      )}
    </>
  );
}
