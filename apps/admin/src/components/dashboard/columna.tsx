import type { ReactNode } from 'react';

/**
 * Lo que comparten las columnas de los gráficos de barras. La columna (botón o enlace) mide el
 * alto completo, para tocarla, y lleva `CLASE_COLUMNA`: el globo aparece al apuntarla o enfocarla.
 */
export const CLASE_COLUMNA =
  'group relative flex size-full items-end justify-center focus-visible:-outline-offset-2';

/** El globo de los extremos se alinea hacia adentro para no salirse del panel. */
export function alineacion(indice: number, total: number): string {
  if (indice === 0) return 'left-0';
  if (indice === total - 1) return 'right-0';
  return 'left-1/2 -translate-x-1/2';
}

/** La barra, el valor a la vista (si lo lleva) y el globo con el detalle. */
export function DibujoColumna({
  alto,
  barra,
  etiqueta,
  claseEtiqueta,
  globo,
  children,
}: Readonly<{
  /** Alto de la barra respecto de la columna: "40%". */
  alto: string;
  /** Color y ancho máximo de la barra. */
  barra: string;
  etiqueta: string | null;
  claseEtiqueta: string;
  /** Posición del globo. */
  globo: string;
  /** Contenido del globo. */
  children: ReactNode;
}>) {
  return (
    <>
      {etiqueta !== null && (
        <span
          aria-hidden="true"
          className={`cifras absolute text-xs font-semibold group-hover:invisible group-focus:invisible ${claseEtiqueta}`}
          style={{ bottom: `calc(${alto} + 0.25rem)` }}
        >
          {etiqueta}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute z-10 hidden rounded-control bg-brand-deep px-2.5 py-1.5 text-left text-xs whitespace-nowrap text-white shadow-flotante group-hover:block group-focus:block ${globo}`}
        style={{ bottom: `calc(${alto} + 0.5rem)` }}
      >
        {children}
      </span>
      <span
        aria-hidden="true"
        className={`block w-full rounded-t ${barra}`}
        style={{ height: alto }}
      />
    </>
  );
}
