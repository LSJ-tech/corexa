import type { ResumenDashboard } from '@corexa/shared';

type Valor = '' | 'al_dia' | 'por_vencer' | 'vencido' | 'moroso' | 'congelado' | 'sin_membresia';

/** Punto de color de cada opción; el nombre del estado va siempre escrito al lado. */
const PUNTOS: Record<Valor, string> = {
  '': 'bg-brand-deep',
  al_dia: 'bg-solido-al-dia',
  por_vencer: 'bg-solido-por-vencer',
  vencido: 'bg-solido-vencido',
  moroso: 'bg-solido-moroso',
  congelado: 'bg-solido-neutro',
  sin_membresia: 'bg-solido-neutro',
};

const OPCIONES: readonly (readonly [valor: Valor, texto: string])[] = [
  ['', 'Todos'],
  ['al_dia', 'Al día'],
  ['por_vencer', 'Por vencer'],
  ['vencido', 'Vencidos'],
  ['moroso', 'Morosos'],
  ['congelado', 'Congelados'],
  ['sin_membresia', 'Sin plan'],
];

/** Cuántos hay en cada opción, o null si no se sabe. */
function cantidadDe(valor: Valor, conteos: ResumenDashboard | null): number | null {
  if (conteos === null) return null;
  return valor === '' ? conteos.sociosActivos : conteos.porEstado[valor];
}

/** Filtro de la lista por estado de cobranza, con color y cantidad. */
export function FiltroEstado({
  elegido,
  conteos,
  alElegir,
}: Readonly<{
  elegido: string;
  /** Cantidades de los socios activos; null si no corresponde mostrarlas. */
  conteos: ResumenDashboard | null;
  alElegir: (valor: string) => void;
}>) {
  // Congelados y sin plan solo se ofrecen si hay alguno.
  const visibles = OPCIONES.filter(
    ([valor]) =>
      (valor !== 'congelado' && valor !== 'sin_membresia') ||
      valor === elegido ||
      cantidadDe(valor, conteos) !== 0,
  );
  return (
    <fieldset className="mb-4 min-w-0">
      <legend className="sr-only">Estado de cobranza</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))]">
        {visibles.map(([valor, texto]) => {
          const cantidad = cantidadDe(valor, conteos);
          return (
            <button
              key={texto}
              type="button"
              aria-pressed={valor === elegido}
              onClick={() => {
                alElegir(valor);
              }}
              className={`flex min-h-14 flex-col items-start justify-center rounded-tarjeta border bg-white px-3 py-2 text-left transition-colors ${
                valor === elegido
                  ? 'border-brand-deep ring-1 ring-brand-deep'
                  : 'border-borde hover:border-text-muted'
              }`}
            >
              {cantidad !== null && (
                <span className="cifras text-2xl leading-tight font-semibold text-text-titulo">
                  {cantidad}
                </span>
              )}
              <span className="flex items-center gap-2 text-sm font-medium text-text-strong">
                <span aria-hidden="true" className={`size-2.5 rounded-full ${PUNTOS[valor]}`} />
                {texto}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
