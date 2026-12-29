import type { ReactNode } from 'react';
import { ImagenEncabezado } from './imagen-encabezado';
import { MarcaCorexa } from './marca';
import { PieDevQuad } from './pie-devquad';

export const CLASE_ENLACE =
  'inline-flex min-h-11 items-center justify-center text-sm font-medium text-brand-primary hover:underline';

/** Marco de las páginas sin sesión (contraseña, pago y carnet): marca y tarjeta. */
export function PaginaPublica({
  titulo,
  centrado = false,
  imagen,
  children,
}: Readonly<{ titulo: string; centrado?: boolean; imagen?: string; children: ReactNode }>) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-8 text-center text-3xl">
          <MarcaCorexa producto />
        </p>
        <div
          className={`flex flex-col gap-4 rounded-tarjeta border border-borde bg-white p-6 ${centrado ? 'text-center' : ''}`}
        >
          {imagen !== undefined && <ImagenEncabezado src={imagen} />}
          <h1 className="text-xl font-bold">{titulo}</h1>
          {children}
        </div>
        <PieDevQuad />
      </div>
    </main>
  );
}
