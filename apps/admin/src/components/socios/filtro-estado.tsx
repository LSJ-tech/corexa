import type { ResumenDashboard } from '@corexa/shared';

type Valor = '' | 'al_dia' | 'por_vencer' | 'vencido' | 'moroso' | 'congelado' | 'sin_membresia';

interface Opcion {
  valor: Valor;
  texto: string;
  /** Clases sin elegir y elegida: siempre con el nombre escrito. */
  suave: string;
  llena: string;
}

const OPCIONES: readonly Opcion[] = [
  {
    valor: '',
    texto: 'Todos',
    suave: 'border-borde bg-white text-text-titulo',
    llena: 'border-brand-deep bg-brand-deep text-white',
  },
  {
    valor: 'al_dia',
    texto: 'Al día',
    suave: 'border-solido-al-dia bg-estado-al-dia-fondo text-estado-al-dia',
    llena: 'border-solido-al-dia bg-solido-al-dia text-white',
  },
  {
    valor: 'por_vencer',
    texto: 'Por vencer',
    suave: 'border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
    llena: 'border-solido-por-vencer bg-solido-por-vencer text-brand-deep',
  },
  {
    valor: 'vencido',
    texto: 'Vencidos',
    suave: 'border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
    llena: 'border-solido-vencido bg-solido-vencido text-brand-deep',
  },
  {
    valor: 'moroso',
    texto: 'Morosos',
    suave: 'border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
    llena: 'border-solido-moroso bg-solido-moroso text-white',
  },
  {
    valor: 'congelado',
    texto: 'Congelados',
    suave: 'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
    llena: 'border-estado-neutro bg-estado-neutro text-white',
  },
  {
    valor: 'sin_membresia',
    texto: 'Sin plan',
    suave: 'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
    llena: 'border-estado-neutro bg-estado-neutro text-white',
  },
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
    ({ valor }) =>
      (valor !== 'congelado' && valor !== 'sin_membresia') ||
      valor === elegido ||
      cantidadDe(valor, conteos) !== 0,
  );
  return (
    <div
      role="group"
      aria-label="Estado de cobranza"
      className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))]"
    >
      {visibles.map(({ valor, texto, suave, llena }) => {
        const cantidad = cantidadDe(valor, conteos);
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
  );
}
