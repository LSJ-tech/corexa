'use client';

import { esquemaEstadoMisDatos } from '@corexa/shared';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { DocumentoLegalVista } from '@/components/legal/documento';
import { MarcaCorexa } from '@/components/marca';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { avisoDePrivacidad } from '@/legal/aviso-privacidad';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** El aviso de privacidad, abierto desde "Actualiza tus datos": el gimnasio sale de su código. */
export default function PaginaPrivacidadMisDatos() {
  const { codigo } = useParams<{ codigo: string }>();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/mis-datos/${encodeURIComponent(codigo)}`, { esquema: esquemaEstadoMisDatos }),
    codigo,
  );

  useEffect(() => {
    document.title = 'Aviso de privacidad · Corexa Gym';
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-10">
      <p className="text-center text-3xl">
        <MarcaCorexa producto />
      </p>
      <div className="rounded-tarjeta border border-borde bg-white p-6">
        {cargando && <Esqueleto filas={6} />}
        {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
        {datos !== null && <DocumentoLegalVista documento={avisoDePrivacidad(datos.gimnasio)} />}
      </div>
    </main>
  );
}
