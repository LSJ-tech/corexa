'use client';

import { useSyncExternalStore } from 'react';
import { Boton } from '@/components/ui/boton';
import { instalar, sugerenciaSinDescarte, suscribirse, type Sugerencia } from '@/lib/instalacion';

const enServidor = (): Sugerencia => 'ninguna';
const TITULO = 'Agregar a tu pantalla de inicio';

/** Para dejar el carnet como un ícono más del celular. Ya instalado, no ofrece nada. */
export function InstalarCarnet() {
  const sugerencia = useSyncExternalStore(suscribirse, sugerenciaSinDescarte, enServidor);
  if (sugerencia === 'ninguna') return null;
  if (sugerencia === 'boton')
    return (
      <Boton variante="fantasma" onClick={() => void instalar()}>
        {TITULO}
      </Boton>
    );
  return (
    <div className="rounded-control bg-surface px-3 py-2 text-sm">
      <p className="font-semibold text-text-titulo">{TITULO}</p>
      <p className="text-text-muted">
        Toca Compartir y luego &quot;Agregar a inicio&quot;. Si no aparece, abre esta página en
        Safari.
      </p>
    </div>
  );
}
