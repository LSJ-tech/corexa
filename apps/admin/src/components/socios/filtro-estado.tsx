import type { ResumenDashboard } from '@corexa/shared';

type Valor = '' | 'al_dia' | 'por_vencer' | 'vencido' | 'moroso' | 'congelado' | 'sin_membresia';

/** Tarjeta de cada opción: fondo suave con borde y texto del estado; el nombre va escrito. */
const TARJETAS: Record<Valor, string> = {
  '': 'border-borde bg-white text-text-titulo',
  al_dia: 'border-solido-al-dia bg-estado-al-dia-fondo text-estado-al-dia',
  por_vencer: 'border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
  vencido: 'border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
  moroso: 'border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
  congelado: 'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
  sin_membresia: 'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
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
              className={`flex min-h-14 flex-col items-start justify-center rounded-tarjeta border-2 px-2 py-2 text-left transition-shadow sm:px-3 ${TARJETAS[valor]} ${
                valor === elegido ? 'ring-2 ring-brand-deep ring-offset-2 ring-offset-surface' : ''
              }`}
            >
              {cantidad !== null && (
                <span className="cifras text-2xl leading-tight font-bold">{cantidad}</span>
              )}
              <span className="text-sm font-semibold">{texto}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
