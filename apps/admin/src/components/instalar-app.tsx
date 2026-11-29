'use client';

import { useSyncExternalStore } from 'react';
import { Boton } from '@/components/ui/boton';
import {
  descartarSugerencia,
  instalar,
  sugerenciaActual,
  suscribirse,
  type Sugerencia,
} from '@/lib/instalacion';

const enServidor = (): Sugerencia => 'ninguna';

/** Franja delgada que sugiere instalar COREXA Gym sin competir con la pantalla. */
export function InstalarApp() {
  const sugerencia = useSyncExternalStore(suscribirse, sugerenciaActual, enServidor);
  if (sugerencia === 'ninguna') return null;
  return (
    <section
      aria-label="Instalar la aplicación"
      className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 border-b border-borde bg-white px-4 py-1.5 text-sm lg:px-8 print:hidden"
    >
      <p className="min-w-0 flex-1">
        <span className="font-semibold text-text-titulo">Instala COREXA Gym</span>{' '}
        {sugerencia === 'boton' ? (
          // En celular basta el título y los botones: la franja queda en una línea.
          <span className="hidden text-text-muted md:inline">
            en este aparato y ábrela con un toque, como una app.
          </span>
        ) : (
          <span className="text-text-muted">
            En Safari, toca Compartir y luego «Agregar a inicio».
          </span>
        )}
      </p>
      <div className="flex gap-1">
        <Boton variante="fantasma" onClick={descartarSugerencia}>
          Ahora no
        </Boton>
        {sugerencia === 'boton' && (
          <Boton variante="secundario" onClick={() => void instalar()}>
            Instalar
          </Boton>
        )}
      </div>
    </section>
  );
}
