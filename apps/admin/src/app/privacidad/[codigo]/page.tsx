'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CartelInactivo, gimnasioDelCartel } from '@/components/cartel/api';
import { DocumentoLegalVista } from '@/components/legal/documento';
import { MarcaCorexa } from '@/components/marca';
import { Esqueleto } from '@/components/ui/estados';
import { avisoDePrivacidad } from '@/legal/aviso-privacidad';

type Estado =
  { tipo: 'cargando' } | { tipo: 'listo'; gimnasio: string } | { tipo: 'error'; texto: string };

/** Aviso de privacidad de los socios. No hay sesión: el gimnasio sale del código del cartel. */
export default function PaginaPrivacidad() {
  const { codigo } = useParams<{ codigo: string }>();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });

  useEffect(() => {
    document.title = 'Aviso de privacidad · Corexa Gym';
    let vigente = true;
    gimnasioDelCartel(codigo)
      .then((gimnasio) => {
        if (vigente) setEstado({ tipo: 'listo', gimnasio });
      })
      .catch((error: unknown) => {
        const texto =
          error instanceof CartelInactivo
            ? 'Este cartel ya no está activo. Pide el aviso de privacidad en recepción.'
            : 'No pudimos cargar el aviso. Revisa tu conexión e inténtalo de nuevo.';
        if (vigente) setEstado({ tipo: 'error', texto });
      });
    return () => {
      vigente = false;
    };
  }, [codigo]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-10">
      <p className="text-center text-3xl">
        <MarcaCorexa producto />
      </p>
      <div className="rounded-tarjeta border border-borde bg-white p-6">
        {estado.tipo === 'cargando' && <Esqueleto filas={6} />}
        {estado.tipo === 'listo' && (
          <DocumentoLegalVista documento={avisoDePrivacidad(estado.gimnasio)} />
        )}
        {estado.tipo === 'error' && <p className="text-sm font-medium">{estado.texto}</p>}
      </div>
    </main>
  );
}
