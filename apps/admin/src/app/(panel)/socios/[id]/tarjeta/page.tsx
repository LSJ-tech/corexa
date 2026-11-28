'use client';

import { esquemaCodigoSocio } from '@corexa/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { ImagenQr } from '@/components/socios/qr';
import { Boton } from '@/components/ui/boton';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** Tarjeta del tamaño de una de crédito con el QR del socio, lista para imprimir. */
export default function TarjetaDelSocio() {
  const { id } = useParams<{ id: string }>();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/socios/${id}/codigo`, { esquema: esquemaCodigoSocio }),
    `tarjeta-${id}`,
  );

  useEffect(() => {
    document.title = 'Tarjeta de acceso · COREXA Gym';
  }, []);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Link href={`/socios/${id}`} className="text-sm font-medium text-brand-primary">
          ← Volver al socio
        </Link>
        <Boton
          onClick={() => {
            window.print();
          }}
        >
          Imprimir
        </Boton>
      </div>
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && (
        <div className="flex h-[54mm] w-[85.6mm] items-center gap-3 rounded-tarjeta border border-borde bg-white p-3">
          <ImagenQr contenido={datos.contenido} className="h-full" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-brand-primary">{datos.gimnasio}</p>
            <p className="font-display text-sm font-bold break-words text-text-titulo">
              {datos.nombre} {datos.apellido}
            </p>
            <p className="mt-2 text-[10px] text-text-strong">Muestra este código en la entrada.</p>
          </div>
        </div>
      )}
    </>
  );
}
