'use client';

import { useSyncExternalStore } from 'react';

/** El mismo ancho que `lg` en las clases. */
const CONSULTA = '(min-width: 64rem)';

function suscribir(avisar: () => void): () => void {
  const medio = globalThis.matchMedia(CONSULTA);
  medio.addEventListener('change', avisar);
  return () => {
    medio.removeEventListener('change', avisar);
  };
}

/** Verdadero en pantallas de computador. En el servidor se asume que no. */
export function useEsEscritorio(): boolean {
  return useSyncExternalStore(
    suscribir,
    () => globalThis.matchMedia(CONSULTA).matches,
    () => false,
  );
}
