import type { ReactNode } from 'react';

export function Tarjeta({
  children,
  className = '',
}: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <section className={`rounded-tarjeta bg-white p-4 shadow-tarjeta sm:p-6 ${className}`}>
      {children}
    </section>
  );
}

/** Encabezado de página: título, descripción opcional y acciones. */
export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
}: Readonly<{ titulo: string; descripcion?: string; acciones?: ReactNode }>) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold">{titulo}</h1>
        {descripcion !== undefined && <p className="mt-1 text-text-strong">{descripcion}</p>}
      </div>
      {acciones !== undefined && <div className="flex flex-wrap gap-2">{acciones}</div>}
    </div>
  );
}
