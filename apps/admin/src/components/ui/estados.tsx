import type { ReactNode } from 'react';
import { Boton } from './boton';

/** Bloques grises mientras cargan los datos. */
export function Esqueleto({ filas = 4 }: Readonly<{ filas?: number }>) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <span className="sr-only">Cargando…</span>
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="h-14 animate-pulse rounded-control bg-borde" />
      ))}
    </div>
  );
}

export function EstadoVacio({
  titulo,
  descripcion,
  accion,
}: Readonly<{ titulo: string; descripcion?: string; accion?: ReactNode }>) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-tarjeta border border-dashed border-borde bg-white px-6 py-10 text-center">
      <p className="font-semibold text-text-titulo">{titulo}</p>
      {descripcion !== undefined && <p className="text-sm text-text-muted">{descripcion}</p>}
      {accion !== undefined && <div className="mt-2">{accion}</div>}
    </div>
  );
}

export function ErrorCarga({
  mensaje,
  reintentar,
}: Readonly<{ mensaje: string; reintentar: () => void }>) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-tarjeta bg-estado-moroso-fondo p-4"
    >
      <p className="font-medium text-estado-moroso">{mensaje}</p>
      <Boton variante="secundario" onClick={reintentar}>
        Reintentar
      </Boton>
    </div>
  );
}

/** Mensaje de error de un formulario completo (no de un campo). */
export function AlertaFormulario({ mensaje }: Readonly<{ mensaje: string | null }>) {
  if (mensaje === null) return null;
  return (
    <p
      role="alert"
      className="rounded-control bg-estado-moroso-fondo px-3 py-2 text-sm font-medium text-estado-moroso"
    >
      {mensaje}
    </p>
  );
}
