'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Icono, TRAZOS } from '@/components/ui/icono';

/** "Administración Cosmos" → "AC". */
function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter((palabra) => palabra !== '')
    .slice(0, 2)
    .map((palabra) => palabra.charAt(0).toUpperCase())
    .join('');
}

/** Cuenta de quien está usando el panel: nombre, rol y salida. */
export function MenuUsuario({
  nombre,
  rol,
  alCerrarSesion,
}: Readonly<{ nombre: string; rol: string; alCerrarSesion: () => void }>) {
  const [abierto, setAbierto] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const idPanel = useId();

  // Abierto: se cierra con Escape, o al tocar o enfocar algo de afuera.
  useEffect(() => {
    if (!abierto) return;
    const alSalir = (evento: Event) => {
      const destino = evento.target;
      if (destino instanceof Node && contenedor.current?.contains(destino) !== true) {
        setAbierto(false);
      }
    };
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key !== 'Escape') return;
      setAbierto(false);
      boton.current?.focus();
    };
    document.addEventListener('pointerdown', alSalir);
    document.addEventListener('focusin', alSalir);
    document.addEventListener('keydown', alTeclear);
    return () => {
      document.removeEventListener('pointerdown', alSalir);
      document.removeEventListener('focusin', alSalir);
      document.removeEventListener('keydown', alTeclear);
    };
  }, [abierto]);

  return (
    <div ref={contenedor} className="relative shrink-0">
      <button
        ref={boton}
        type="button"
        aria-label={`Cuenta de ${nombre}`}
        aria-expanded={abierto}
        aria-controls={idPanel}
        className="flex min-h-11 items-center gap-2.5 rounded-control px-1.5 hover:bg-surface"
        onClick={() => {
          setAbierto((valor) => !valor);
        }}
      >
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-brand-tinte text-xs font-bold text-brand-primary-hover"
        >
          {iniciales(nombre)}
        </span>
        <span className="hidden max-w-48 flex-col text-left leading-tight md:flex">
          <span className="truncate text-sm font-semibold text-text-titulo">{nombre}</span>
          <span className="text-xs text-text-muted">{rol}</span>
        </span>
        <Icono trazo={TRAZOS.abajo} className="size-4 text-text-muted" />
      </button>
      {abierto && (
        <div
          id={idPanel}
          className="absolute top-full right-0 z-40 mt-2 w-64 rounded-tarjeta border border-borde bg-white p-1.5 shadow-flotante"
        >
          <div className="border-b border-borde px-3 pt-1.5 pb-2.5">
            <p className="truncate text-sm font-semibold text-text-titulo">{nombre}</p>
            <p className="text-xs text-text-muted">{rol}</p>
          </div>
          <button
            type="button"
            className="mt-1.5 flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm font-medium text-text-titulo hover:bg-surface"
            onClick={alCerrarSesion}
          >
            <Icono trazo={TRAZOS.salir} className="size-4 text-text-muted" />
            Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}
