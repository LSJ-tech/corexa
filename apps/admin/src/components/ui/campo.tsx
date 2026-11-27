import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

const CONTROL =
  'min-h-11 w-full rounded-control border bg-white px-3 text-base text-text-titulo placeholder:text-text-muted disabled:bg-surface';

interface PropsCampo {
  etiqueta: string;
  error?: string | undefined;
  ayuda?: string;
  children: (props: {
    id: string;
    'aria-invalid': boolean;
    'aria-describedby'?: string;
  }) => ReactNode;
}

/** Etiqueta, control, ayuda y error asociados de forma accesible. */
export function Campo({ etiqueta, error, ayuda, children }: Readonly<PropsCampo>) {
  const id = useId();
  const idDescripcion = `${id}-descripcion`;
  const descripcion = error ?? ayuda;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-titulo">
        {etiqueta}
      </label>
      {children({
        id,
        'aria-invalid': error !== undefined,
        ...(descripcion === undefined ? {} : { 'aria-describedby': idDescripcion }),
      })}
      {descripcion !== undefined && (
        <span
          id={idDescripcion}
          className={`text-sm ${error === undefined ? 'text-text-muted' : 'font-medium text-error'}`}
        >
          {descripcion}
        </span>
      )}
    </div>
  );
}

interface PropsEntrada extends InputHTMLAttributes<HTMLInputElement> {
  etiqueta: string;
  error?: string | undefined;
  ayuda?: string;
}

export function Entrada({
  etiqueta,
  error,
  ayuda,
  className = '',
  ...resto
}: Readonly<PropsEntrada>) {
  return (
    <Campo etiqueta={etiqueta} error={error} {...(ayuda === undefined ? {} : { ayuda })}>
      {(props) => (
        <input
          {...props}
          {...resto}
          className={`${CONTROL} ${error === undefined ? 'border-borde' : 'border-error'} ${className}`}
        />
      )}
    </Campo>
  );
}

interface PropsSelector extends SelectHTMLAttributes<HTMLSelectElement> {
  etiqueta: string;
  error?: string | undefined;
  children: ReactNode;
}

export function Selector({ etiqueta, error, children, ...resto }: Readonly<PropsSelector>) {
  return (
    <Campo etiqueta={etiqueta} error={error}>
      {(props) => (
        <select
          {...props}
          {...resto}
          className={`${CONTROL} ${error === undefined ? 'border-borde' : 'border-error'}`}
        >
          {children}
        </select>
      )}
    </Campo>
  );
}

interface PropsCasilla extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  etiqueta: string;
  descripcion?: string;
  error?: string | undefined;
}

export function Casilla({ etiqueta, descripcion, error, ...resto }: Readonly<PropsCasilla>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
        <input id={id} type="checkbox" className="mt-0.5 size-5 accent-brand-primary" {...resto} />
        <span className="flex flex-col">
          <span className="text-sm font-medium text-text-titulo">{etiqueta}</span>
          {descripcion !== undefined && (
            <span className="text-sm text-text-muted">{descripcion}</span>
          )}
        </span>
      </label>
      {error !== undefined && <span className="text-sm font-medium text-error">{error}</span>}
    </div>
  );
}
