'use client';

import { useEffect } from 'react';
import { DocumentoLegalVista } from '@/components/legal/documento';
import { MarcaCorexa } from '@/components/marca';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { avisoDePrivacidad } from '@/legal/aviso-privacidad';
import type { ErrorApi } from '@/lib/api';

/** El aviso de privacidad abierto desde un enlace sin sesión: el gimnasio sale de su código. */
export function AvisoDeEnlace({
  gimnasio,
  error,
  cargando,
  recargar,
}: Readonly<{
  gimnasio: string | null;
  error: ErrorApi | null;
  cargando: boolean;
  recargar: () => void;
}>) {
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
        {gimnasio !== null && <DocumentoLegalVista documento={avisoDePrivacidad(gimnasio)} />}
      </div>
    </main>
  );
}
