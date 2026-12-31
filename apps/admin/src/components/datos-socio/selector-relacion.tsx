import { RELACIONES, TEXTO_RELACION } from '@corexa/shared';
import { Selector } from '@/components/ui/campo';

/** Qué es el adulto de la persona menor de edad. Parte sin elegir. */
export function SelectorRelacion({
  etiqueta,
  valor,
  error,
  alCambiar,
}: Readonly<{
  etiqueta: string;
  valor: string;
  error?: string;
  alCambiar: (valor: string) => void;
}>) {
  return (
    <Selector
      etiqueta={etiqueta}
      value={valor}
      error={error}
      onChange={(e) => {
        alCambiar(e.target.value);
      }}
    >
      <option value="">Elige…</option>
      {RELACIONES.map((relacion) => (
        <option key={relacion} value={relacion}>
          {TEXTO_RELACION[relacion]}
        </option>
      ))}
    </Selector>
  );
}
