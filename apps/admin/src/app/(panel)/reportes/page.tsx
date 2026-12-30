'use client';

import { mesesDeInforme, tienePermiso } from '@corexa/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { Controles } from '@/components/reportes/controles';
import { mesElegido } from '@/components/reportes/mes';
import { Tablero } from '@/components/reportes/tablero';
import { EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { useSesion } from '@/lib/sesion';
import { useHoy } from '@/lib/usar-hoy';

function Reportes() {
  const { usuario } = useSesion();
  const parametros = useSearchParams();
  const meses = mesesDeInforme(useHoy());
  const mes = mesElegido(parametros.get('mes'), meses);
  const permitido = usuario !== null && tienePermiso(usuario.rol, 'reportes.ver');
  const conRescate =
    usuario?.gimnasio?.listaRescate === true && tienePermiso(usuario.rol, 'rescate.gestionar');

  useEffect(() => {
    document.title = 'Reportes · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Reportes"
        descripcion="Cómo le fue a tu gimnasio, mes a mes."
        acciones={permitido ? <Controles mes={mes} meses={meses} /> : undefined}
      />
      {permitido ? (
        <Tablero mes={mes} meses={meses} conRescate={conRescate} />
      ) : (
        <EstadoVacio titulo="Solo el administrador y el staff pueden ver los reportes." />
      )}
    </>
  );
}

export default function PaginaReportes() {
  return (
    <Suspense fallback={<Esqueleto filas={5} />}>
      <Reportes />
    </Suspense>
  );
}
