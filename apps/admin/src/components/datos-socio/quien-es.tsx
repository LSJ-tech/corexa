'use client';

import type { PropuestaDeSocio, SocioDetalle } from '@corexa/shared';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Boton } from '@/components/ui/boton';

const MOTIVO: Record<PropuestaDeSocio['por'], string> = {
  rut: 'coincide el RUT',
  telefono: 'coinciden nombre y teléfono',
  nombre: 'coincide el nombre',
};

/** La ficha con la que se compara: la propuesta, con su motivo, o la que eligió recepción. */
export function QuienEs({
  ficha,
  propuesta,
  enfocar,
  alCambiar,
  alVolver,
}: Readonly<{
  ficha: SocioDetalle;
  propuesta: PropuestaDeSocio | null;
  /** Se acaba de elegir a mano: el foco vuelve aquí. */
  enfocar: boolean;
  alCambiar: () => void;
  alVolver: (() => void) | null;
}>) {
  const texto = useRef<HTMLParagraphElement>(null);
  const nombre = `${ficha.nombre} ${ficha.apellido}`.trim();
  const esLaPropuesta = propuesta?.socioId === ficha.id;

  useEffect(() => {
    if (enfocar) texto.current?.focus();
  }, [enfocar]);

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p ref={texto} tabIndex={-1} className="font-semibold text-text-titulo">
        {esLaPropuesta
          ? `Parece ser: ${nombre} (${MOTIVO[propuesta.por]})`
          : `Ficha elegida: ${nombre}`}
        {!ficha.activo && (
          <span className="block text-sm font-normal text-text-strong">
            Está inactivo y seguirá inactivo al aprobar.
          </span>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/socios/${ficha.id}`}
          target="_blank"
          className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brand-primary hover:underline"
        >
          <span>Ver ficha</span>
          <span className="sr-only"> de {nombre} (se abre en una pestaña nueva)</span>
        </Link>
        {alVolver !== null && (
          <Boton variante="secundario" onClick={alVolver}>
            Volver a la propuesta
          </Boton>
        )}
        <Boton variante="secundario" onClick={alCambiar}>
          Es otra persona
        </Boton>
      </div>
    </div>
  );
}
