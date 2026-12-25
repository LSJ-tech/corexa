'use client';

import { useAvisos } from '@/components/ui/avisos';

/** El enlace a la vista y seleccionable de un toque, por si hay que copiarlo a mano. */
export function TextoEnlace({ url }: Readonly<{ url: string }>) {
  return <p className="cifras w-full text-sm break-all text-text-strong select-all">{url}</p>;
}

/** Copia un enlace al portapapeles y avisa cómo resultó. */
export function useCopiarEnlace() {
  const { avisar } = useAvisos();
  return async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      avisar('Enlace copiado.');
    } catch {
      avisar('No pudimos copiar el enlace. Selecciónalo y cópialo a mano.', 'error');
    }
  };
}
