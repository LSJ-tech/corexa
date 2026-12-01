import type { ResumenDashboard } from '@corexa/shared';

type Valor = '' | 'al_dia' | 'por_vencer' | 'vencido' | 'moroso' | 'congelado' | 'sin_membresia';

const NEUTRO = [
  'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
  'border-estado-neutro bg-estado-neutro text-white',
] as const;

/** Clases sin elegir y elegida; el nombre del estado va siempre escrito. */
const TONOS: Record<Valor, readonly [suave: string, llena: string]> = {
  '': ['border-borde bg-white text-text-titulo', 'border-brand-deep bg-brand-deep text-white'],
  al_dia: [
    'border-solido-al-dia bg-estado-al-dia-fondo text-estado-al-dia',
    'border-solido-al-dia bg-solido-al-dia text-white',
  ],
  por_vencer: [
    'border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
    'border-solido-por-vencer bg-solido-por-vencer text-brand-deep',
  ],
  vencido: [
    'border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
    'border-solido-vencido bg-solido-vencido text-brand-deep',
  ],
  moroso: [
    'border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
    'border-solido-moroso bg-solido-moroso text-white',
  ],
  congelado: NEUTRO,
  sin_membresia: NEUTRO,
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
          const [suave, llena] = TONOS[valor];
          return (
            <button
              key={texto}
              type="button"
              aria-pressed={valor === elegido}
              onClick={() => {
                alElegir(valor);
              }}
              className={`flex min-h-14 flex-col items-start justify-center rounded-tarjeta border-2 px-3 py-2 text-left ${valor === elegido ? llena : suave}`}
            >
              {cantidad !== null && (
                <span className="cifras text-2xl leading-tight font-bold">{cantidad}</span>
              )}
              <span className="text-sm font-medium">{texto}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
