'use client';

import { tienePermiso } from '@corexa/shared';
import { useEffect } from 'react';
import { AvisosDelCelular } from '@/components/solicitudes/avisos-del-celular';
import { Bandeja } from '@/components/solicitudes/bandeja';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { useSesion } from '@/lib/sesion';

export default function PaginaSolicitudes() {
  const { usuario } = useSesion();
  const puedeResolver = usuario !== null && tienePermiso(usuario.rol, 'solicitudes.resolver');

  useEffect(() => {
    document.title = 'Solicitudes · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo={puedeResolver ? 'Solicitudes' : 'Mis solicitudes'}
        descripcion={
          puedeResolver
            ? 'Lo que el equipo pide y necesita tu aprobación.'
            : 'Lo que pediste al administrador y cómo va.'
        }
      />
      {puedeResolver && <AvisosDelCelular />}
      <Bandeja puedeResolver={puedeResolver} />
    </>
  );
}
