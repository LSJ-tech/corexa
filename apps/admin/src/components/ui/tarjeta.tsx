import type { ReactNode } from 'react';

export function Tarjeta({
  children,
  className = '',
}: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <section className={`rounded-tarjeta border border-borde bg-white p-4 sm:p-5 ${className}`}>
      {children}
    </section>
  );
}

/** Título de un panel, con un dato o un enlace a la derecha. */
export function TituloPanel({
  titulo,
  children,
}: Readonly<{ titulo: string; children?: ReactNode }>) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-bold">{titulo}</h2>
      {children}
    </div>
  );
}

/** Enlace discreto de un panel: lleva a la lista completa. */
export const CLASE_ENLACE_PANEL = 'text-sm font-semibold text-brand-primary hover:underline';

/** Encabezado de página: título, descripción opcional y acciones. */
export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
}: Readonly<{ titulo: string; descripcion?: string; acciones?: ReactNode }>) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight">{titulo}</h1>
        {descripcion !== undefined && (
          <p className="mt-1 max-w-2xl text-sm text-text-muted">{descripcion}</p>
        )}
      </div>
      {acciones !== undefined && <div className="flex flex-wrap gap-2">{acciones}</div>}
    </div>
  );
}
