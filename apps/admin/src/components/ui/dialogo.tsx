'use client';

import { useEffect, useRef, type ReactNode } from 'react';

interface PropsDialogo {
  abierto: boolean;
  titulo: string;
  alCerrar: () => void;
  children: ReactNode;
}

/** Diálogo modal nativo (<dialog>): atrapa el foco y se cierra con Escape. */
export function Dialogo({ abierto, titulo, alCerrar, children }: Readonly<PropsDialogo>) {
  const referencia = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialogo = referencia.current;
    if (dialogo === null) return;
    if (abierto && !dialogo.open) dialogo.showModal();
    if (!abierto && dialogo.open) dialogo.close();
  }, [abierto]);

  return (
    <dialog
      ref={referencia}
      onClose={alCerrar}
      aria-labelledby="titulo-dialogo"
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-tarjeta bg-white p-0 shadow-flotante backdrop:bg-brand-deep/50"
    >
      {abierto && (
        <div className="p-6">
          <h2 id="titulo-dialogo" className="mb-4 text-lg font-bold">
            {titulo}
          </h2>
          {children}
        </div>
      )}
    </dialog>
  );
}
