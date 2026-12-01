'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Icono, TRAZOS } from '@/components/ui/icono';
import { pedirBusqueda } from '@/lib/busqueda';

/** Donde la barra "/" se escribe: no debe robar el foco. */
const ESCRIBIENDO = 'input, textarea, select, dialog, [contenteditable="true"]';

/** Buscador del encabezado (computador): lleva a la lista de socios. Se enfoca con "/". */
export function BuscadorSocios() {
  const router = useRouter();
  const ruta = usePathname();
  const [texto, setTexto] = useState('');
  const campo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key !== '/' || evento.ctrlKey || evento.metaKey || evento.altKey) return;
      if (evento.target instanceof Element && evento.target.closest(ESCRIBIENDO) !== null) return;
      evento.preventDefault();
      campo.current?.focus();
    };
    document.addEventListener('keydown', alTeclear);
    return () => {
      document.removeEventListener('keydown', alTeclear);
    };
  }, []);

  function buscar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    pedirBusqueda(texto.trim());
    setTexto('');
    if (ruta !== '/socios') router.push('/socios');
  }

  return (
    <form role="search" onSubmit={buscar} className="hidden min-w-0 flex-1 lg:block">
      <div className="flex h-10 max-w-md items-center gap-2.5 rounded-control border border-borde bg-surface px-3 focus-within:outline-2 focus-within:outline-brand-primary">
        <Icono trazo={TRAZOS.lupa} className="size-4 text-text-muted" />
        <input
          ref={campo}
          type="search"
          aria-label="Encontrar un socio"
          placeholder="Buscar socio por nombre, RUT o teléfono"
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-sm text-text-titulo outline-none placeholder:text-text-muted"
        />
        <kbd
          aria-hidden="true"
          className="rounded border border-borde bg-white px-1.5 font-sans text-[0.6875rem] text-text-muted"
        >
          /
        </kbd>
      </div>
    </form>
  );
}
