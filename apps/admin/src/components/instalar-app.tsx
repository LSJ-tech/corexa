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

/** Franja que sugiere instalar COREXA Gym en este aparato. */
export function InstalarApp() {
  const sugerencia = useSyncExternalStore(suscribirse, sugerenciaActual, enServidor);
  if (sugerencia === 'ninguna') return null;
  return (
    <section
      aria-label="Instalar la aplicación"
      className="mx-4 mt-4 flex flex-col gap-3 rounded-tarjeta border border-borde bg-white p-4 shadow-tarjeta sm:flex-row sm:items-center sm:justify-between lg:mx-8 print:hidden"
    >
      <div>
        <p className="font-semibold text-text-titulo">Instala COREXA Gym en este aparato</p>
        <p className="text-sm text-text-strong">
          {sugerencia === 'boton'
            ? 'Ábrela con un toque, como una app.'
            : 'En Safari, toca Compartir y luego "Agregar a inicio".'}
        </p>
      </div>
      <div className="flex gap-2">
        <Boton variante="secundario" onClick={descartarSugerencia}>
          Ahora no
        </Boton>
        {sugerencia === 'boton' && <Boton onClick={() => void instalar()}>Instalar</Boton>}
      </div>
    </section>
  );
}
