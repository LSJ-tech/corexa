import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variante = 'primario' | 'secundario' | 'peligro' | 'fantasma';

const ESTILOS: Record<Variante, string> = {
  primario: 'bg-brand-primary text-white hover:bg-brand-primary-hover',
  secundario: 'bg-white text-text-titulo ring-1 ring-borde hover:bg-surface',
  peligro: 'bg-estado-moroso text-white hover:opacity-90',
  fantasma: 'text-brand-primary hover:bg-surface',
};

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
  return (
    <button
      type={type}
      disabled={disabled === true || cargando}
      aria-busy={cargando}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${ESTILOS[variante]} ${anchoCompleto ? 'w-full' : ''} ${className}`}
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
