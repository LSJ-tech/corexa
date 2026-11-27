import type { EstadoCobranza } from '@corexa/shared';

const ESTADOS: Record<
  EstadoCobranza | 'sin_membresia' | 'inactivo',
  { texto: string; clases: string; icono: string }
> = {
  al_dia: { texto: 'Al día', clases: 'bg-estado-al-dia-fondo text-estado-al-dia', icono: '✓' },
  por_vencer: {
    texto: 'Por vencer',
    clases: 'bg-estado-por-vencer-fondo text-estado-por-vencer',
    icono: '◷',
  },
  vencido: { texto: 'Vencido', clases: 'bg-estado-vencido-fondo text-estado-vencido', icono: '!' },
  moroso: { texto: 'Moroso', clases: 'bg-estado-moroso-fondo text-estado-moroso', icono: '!!' },
  congelado: {
    texto: 'Congelado',
    clases: 'bg-estado-neutro-fondo text-estado-neutro',
    icono: '❄',
  },
  sin_membresia: {
    texto: 'Sin plan',
    clases: 'bg-estado-neutro-fondo text-estado-neutro',
    icono: '–',
  },
  inactivo: { texto: 'Inactivo', clases: 'bg-estado-neutro-fondo text-estado-neutro', icono: '–' },
};

export const TEXTO_ESTADO = Object.fromEntries(
  Object.entries(ESTADOS).map(([clave, valor]) => [clave, valor.texto]),
) as Record<keyof typeof ESTADOS, string>;

/** Estado de cobranza con color, ícono y texto (nunca solo color). */
export function EtiquetaEstado({
  estado,
}: Readonly<{ estado: EstadoCobranza | 'sin_membresia' | 'inactivo' | null }>) {
  const datos = ESTADOS[estado ?? 'sin_membresia'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${datos.clases}`}
    >
      <span aria-hidden="true">{datos.icono}</span>
      {datos.texto}
    </span>
  );
}
