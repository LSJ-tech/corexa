import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

const CONTROL =
  'min-h-11 w-full rounded-control border bg-white px-3 text-base text-text-titulo placeholder:text-text-muted disabled:bg-surface';

interface PropsCampo {
  etiqueta: string;
  error?: string;
  ayuda?: string;
  /** La etiqueta queda solo para lectores de pantalla. */
  etiquetaOculta?: boolean;
  children: (props: {
    id: string;
    'aria-invalid': boolean;
    'aria-describedby'?: string;
  }) => ReactNode;
}

/** Etiqueta, control, ayuda y error asociados de forma accesible. */
export function Campo({
  etiqueta,
  error,
  ayuda,
  etiquetaOculta = false,
  children,
}: Readonly<PropsCampo>) {
  const id = useId();
  const idDescripcion = `${id}-descripcion`;
  const descripcion = error ?? ayuda;
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className={etiquetaOculta ? 'sr-only' : 'text-sm font-medium text-text-titulo'}
      >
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
  error?: string;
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

interface PropsAreaTexto extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  etiqueta: string;
  error?: string;
  ayuda?: string;
}

/** Texto de varias líneas, con su etiqueta, ayuda y error asociados. */
export function AreaTexto({
  etiqueta,
  error,
  ayuda,
  className = '',
  ...resto
}: Readonly<PropsAreaTexto>) {
  return (
    <Campo etiqueta={etiqueta} error={error} {...(ayuda === undefined ? {} : { ayuda })}>
      {(props) => (
        <textarea
          {...props}
          {...resto}
          className={`min-h-28 w-full rounded-control border bg-white px-3 py-2 text-base text-text-titulo placeholder:text-text-muted ${error === undefined ? 'border-borde' : 'border-error'} ${className}`}
        />
      )}
    </Campo>
  );
}

interface PropsSelector extends SelectHTMLAttributes<HTMLSelectElement> {
  etiqueta: string;
  error?: string;
  etiquetaOculta?: boolean;
  children: ReactNode;
}

export function Selector({
  etiqueta,
  error,
  etiquetaOculta = false,
  children,
  ...resto
}: Readonly<PropsSelector>) {
  return (
    <Campo etiqueta={etiqueta} error={error} etiquetaOculta={etiquetaOculta}>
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
  error?: string;
}

export function Casilla({ etiqueta, descripcion, error, ...resto }: Readonly<PropsCasilla>) {
  const id = useId();
  const idError = `${id}-error`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-brand-primary"
          {...(error === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': idError })}
          {...resto}
        />
        <span className="flex flex-col">
          <span className="text-sm font-medium text-text-titulo">{etiqueta}</span>
          {descripcion !== undefined && (
            <span className="text-sm text-text-muted">{descripcion}</span>
          )}
        </span>
      </label>
      {error !== undefined && (
        <span id={idError} className="text-sm font-medium text-error">
          {error}
        </span>
      )}
    </div>
  );
}
