'use client';

import { tienePermiso } from '@corexa/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { IngresosDeHoy } from '@/components/asistencia/hoy';
import { Reportes } from '@/components/asistencia/reportes';
import { Rescate } from '@/components/asistencia/rescate';
import { Tablets } from '@/components/asistencia/tablets';
import { Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { useSesion } from '@/lib/sesion';

function Asistencia() {
  const { usuario } = useSesion();
  const parametros = useSearchParams();
  const conRescate =
    usuario?.gimnasio?.listaRescate === true && tienePermiso(usuario.rol, 'rescate.gestionar');
  const vistas = [
    { clave: 'hoy', texto: 'Hoy', visible: true },
    { clave: 'rescate', texto: 'Rescate', visible: conRescate },
    {
      clave: 'reportes',
      texto: 'Reportes',
      visible: usuario !== null && tienePermiso(usuario.rol, 'reportes.ver'),
    },
    {
      clave: 'tablets',
      texto: 'Tablets y códigos',
      visible: usuario !== null && tienePermiso(usuario.rol, 'asistencia.dispositivos'),
    },
  ].filter((v) => v.visible);
  const pedida = parametros.get('vista') ?? 'hoy';
  const activa = vistas.some((v) => v.clave === pedida) ? pedida : 'hoy';

  useEffect(() => {
    document.title = 'Asistencia · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Asistencia"
        descripcion="Quién viene, cuándo y con qué frecuencia."
      />
      {vistas.length > 1 && (
        <nav aria-label="Vistas de asistencia" className="mb-4 flex gap-1 border-b border-borde">
          {vistas.map((v) => (
            <Link
              key={v.clave}
              href={v.clave === 'hoy' ? '/asistencia' : `/asistencia?vista=${v.clave}`}
              aria-current={activa === v.clave ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-2 text-sm font-semibold sm:px-3 ${
                activa === v.clave
                  ? 'border-brand-primary text-brand-primary'
                  : 'border-transparent text-text-strong'
              }`}
            >
              {v.texto}
            </Link>
          ))}
        </nav>
      )}
      {activa === 'hoy' && <IngresosDeHoy soloConAlerta={parametros.get('alerta') === 'si'} />}
      {activa === 'rescate' && <Rescate gimnasio={usuario?.gimnasio?.nombre ?? ''} />}
      {activa === 'reportes' && <Reportes conRescate={conRescate} />}
      {activa === 'tablets' && <Tablets />}
    </>
  );
}

export default function PaginaAsistencia() {
  return (
    <Suspense fallback={<Esqueleto filas={5} />}>
      <Asistencia />
    </Suspense>
  );
}
