import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variante = 'primario' | 'suave' | 'secundario' | 'peligro' | 'fantasma';

const BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-4 text-sm font-semibold transition-colors';

const ESTILOS: Record<Variante, string> = {
  primario: 'bg-brand-primary text-white hover:bg-brand-primary-hover',
  /** Acción repetida en cada fila de una lista: discreta hasta que se apunta a ella. */
  suave:
    'border border-borde bg-white text-brand-primary hover:border-brand-primary hover:bg-brand-primary hover:text-white',
  secundario: 'border border-borde bg-white text-text-titulo hover:bg-surface',
  peligro: 'bg-estado-moroso text-white hover:opacity-90',
  fantasma: 'text-brand-primary hover:bg-surface',
};

/** El aspecto de botón, también para los enlaces que se ven como botón. */
export function clasesBoton(variante: Variante = 'primario', extra = ''): string {
  return `${BASE} ${ESTILOS[variante]} ${extra}`.trim();
}

interface PropsBoton extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: Variante;
  cargando?: boolean;
  anchoCompleto?: boolean;
  children: ReactNode;
}

/** Botón con área táctil de al menos 44 px. */
export function Boton({
  variante = 'primario',
  cargando = false,
  anchoCompleto = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...resto
}: Readonly<PropsBoton>) {
  const ancho = anchoCompleto ? 'w-full' : '';
  return (
    <button
      type={type}
      disabled={disabled === true || cargando}
      aria-busy={cargando}
      className={clasesBoton(
        variante,
        `disabled:cursor-not-allowed disabled:opacity-60 ${ancho} ${className}`,
      )}
      {...resto}
    >
      {cargando && (
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
}
