'use client';

import { esquemaEstadoMisDatos } from '@corexa/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { FormularioMisDatos } from '@/components/datos-socio/formulario';
import { Boton } from '@/components/ui/boton';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** Lo que abre el celular del socio desde el QR o el enlace para actualizar sus datos. */
export default function PaginaMisDatos() {
  const { codigo } = useParams<{ codigo: string }>();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/mis-datos/${encodeURIComponent(codigo)}`, { esquema: esquemaEstadoMisDatos }),
    codigo,
  );

  useEffect(() => {
    document.title = 'Actualiza tus datos · Corexa Gym';
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-deep px-4 py-8">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-tarjeta bg-white p-6 text-center">
        {cargando && <p aria-busy="true">Cargando…</p>}
        {error !== null && (
          <>
            <p className="text-lg font-semibold text-text-titulo">{error.message}</p>
            {/* Con el código inactivo (404) no hay nada que reintentar. */}
            {error.estado !== 404 && (
              <Boton variante="secundario" onClick={recargar}>
                Reintentar
              </Boton>
            )}
          </>
        )}
        {datos !== null && (
          <>
            <div>
              <p className="text-base font-semibold text-text-strong">{datos.gimnasio}</p>
              <h1 className="text-2xl font-bold">Actualiza tus datos</h1>
              <p className="mt-1 text-sm text-text-muted">
                ¿Todavía no eres socio? Llénalo igual: recepción terminará tu inscripción.
              </p>
            </div>
            <FormularioMisDatos codigo={codigo} gimnasio={datos.gimnasio} />
            {/* En otra pestaña: lo que ya se escribió no se pierde. */}
            <Link
              href={`/mis-datos/${encodeURIComponent(codigo)}/privacidad`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-brand-primary underline"
            >
              <span>Cómo usamos tus datos</span>
              <span className="sr-only"> (se abre en una pestaña nueva)</span>
            </Link>
          </>
        )}
        <p className="text-xs text-text-muted">Corexa Gym</p>
      </div>
    </main>
  );
}
