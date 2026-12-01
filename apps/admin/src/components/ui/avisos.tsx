'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type TipoAviso = 'exito' | 'error';

interface Aviso {
  id: number;
  tipo: TipoAviso;
  texto: string;
}

interface ValorAvisos {
  avisar: (texto: string, tipo?: TipoAviso) => void;
}

const ContextoAvisos = createContext<ValorAvisos | null>(null);

/** Avisos breves (toasts) que se anuncian a lectores de pantalla y se cierran solos. */
export function ProveedorAvisos({ children }: Readonly<{ children: ReactNode }>) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);

  const avisar = useCallback((texto: string, tipo: TipoAviso = 'exito') => {
    const id = Date.now() + Math.random();
    setAvisos((actuales) => [...actuales, { id, tipo, texto }]);
    setTimeout(() => {
      setAvisos((actuales) => actuales.filter((a) => a.id !== id));
    }, 5000);
  }, []);

  const valor = useMemo(() => ({ avisar }), [avisar]);

  return (
    <ContextoAvisos.Provider value={valor}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6 lg:bottom-4"
      >
        {avisos.map((aviso) => (
          <output
            key={aviso.id}
            className={`pointer-events-auto max-w-sm rounded-control px-4 py-3 text-sm font-medium text-white shadow-flotante ${aviso.tipo === 'exito' ? 'bg-brand-deep' : 'bg-estado-moroso'}`}
          >
            {aviso.texto}
          </output>
        ))}
      </div>
    </ContextoAvisos.Provider>
  );
}

export function useAvisos(): ValorAvisos {
  const valor = useContext(ContextoAvisos);
  if (valor === null) throw new Error('useAvisos debe usarse dentro de ProveedorAvisos.');
  return valor;
}
