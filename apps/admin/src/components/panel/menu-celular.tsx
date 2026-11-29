'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { MarcaCorexa } from '@/components/marca';

/** El menú en pantallas chicas: panel lateral que se cierra tocando fuera o con Escape. */
export function MenuCelular({
  children,
  alCerrar,
}: Readonly<{ children: ReactNode; alCerrar: () => void }>) {
  const panel = useRef<HTMLElement>(null);
  const cerrar = useRef(alCerrar);

  useEffect(() => {
    cerrar.current = alCerrar;
  }, [alCerrar]);

  // Al abrir, el foco entra al menú; al cerrarse vuelve donde estaba.
  useEffect(() => {
    const anterior = document.activeElement;
    panel.current?.querySelector('a')?.focus();
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') cerrar.current();
    };
    document.addEventListener('keydown', alTeclear);
    return () => {
      document.removeEventListener('keydown', alTeclear);
      if (anterior instanceof HTMLElement) anterior.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <button
        type="button"
        aria-label="Cerrar menú"
        className="absolute inset-0 bg-brand-deep/50"
        onClick={alCerrar}
      />
      <aside
        ref={panel}
        className="sobre-oscuro absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col gap-4 overflow-y-auto bg-brand-deep px-3 py-5 shadow-flotante"
      >
        <span className="px-2">
          <MarcaCorexa producto oscuro />
        </span>
        {children}
      </aside>
    </div>
  );
}
