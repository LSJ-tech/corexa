'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CartelInactivo, gimnasioDelCartel } from '@/components/cartel/api';
import { MarcarIngreso, TEXTO_INACTIVO, TEXTO_SIN_CONEXION } from '@/components/cartel/marcar';
import { Boton } from '@/components/ui/boton';

type Estado =
  { tipo: 'cargando' } | { tipo: 'listo'; gimnasio: string } | { tipo: 'error'; texto: string };

/** Lo que abre el celular del socio al escanear el cartel de la entrada. */
export default function PaginaMarcar() {
  const { codigo } = useParams<{ codigo: string }>();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    document.title = 'Marcar ingreso · Corexa Gym';
    let vigente = true;
    gimnasioDelCartel(codigo)
      .then((gimnasio) => {
        if (vigente) setEstado({ tipo: 'listo', gimnasio });
      })
      .catch((error: unknown) => {
        const texto = error instanceof CartelInactivo ? TEXTO_INACTIVO : TEXTO_SIN_CONEXION;
        if (vigente) setEstado({ tipo: 'error', texto });
      });
    return () => {
      vigente = false;
    };
  }, [codigo, intento]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-deep px-4 py-8">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-tarjeta bg-white p-6 text-center">
        {estado.tipo === 'cargando' && <p aria-busy="true">Cargando…</p>}
        {estado.tipo === 'listo' && (
          <>
            <h1 className="text-2xl font-bold">{estado.gimnasio}</h1>
            <MarcarIngreso codigo={codigo} />
          </>
        )}
        {estado.tipo === 'error' && (
          <>
            <p className="text-lg font-semibold text-text-titulo">{estado.texto}</p>
            {estado.texto === TEXTO_SIN_CONEXION && (
              <Boton
                variante="secundario"
                onClick={() => {
                  setEstado({ tipo: 'cargando' });
                  setIntento((n) => n + 1);
                }}
              >
                Reintentar
              </Boton>
            )}
          </>
        )}
        <p className="text-xs text-text-muted">
          Corexa Gym ·{' '}
          <Link className="underline" href={`/privacidad/${encodeURIComponent(codigo)}`}>
            Aviso de privacidad
          </Link>
        </p>
      </div>
    </main>
  );
}
