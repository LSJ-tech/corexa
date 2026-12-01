import type { EstadoCobranza } from '@corexa/shared';
import { Icono, TRAZOS } from './icono';

const ESTADOS: Record<
  EstadoCobranza | 'sin_membresia' | 'inactivo',
  { texto: string; clases: string; icono: string }
> = {
  al_dia: {
    texto: 'Al día',
    clases: 'bg-solido-al-dia text-white',
    icono: TRAZOS.check,
  },
  por_vencer: {
    texto: 'Por vencer',
    clases: 'bg-solido-por-vencer text-brand-deep',
    icono: TRAZOS.reloj,
  },
  vencido: {
    texto: 'Vencido',
    clases: 'bg-solido-vencido text-brand-deep',
    icono: TRAZOS.alerta,
  },
  moroso: {
    texto: 'Moroso',
    clases: 'bg-solido-moroso text-white',
    icono: TRAZOS.triangulo,
  },
  congelado: {
    texto: 'Congelado',
    clases: 'bg-solido-neutro text-brand-deep',
    icono: TRAZOS.congelado,
  },
  sin_membresia: {
    texto: 'Sin plan',
    clases: 'bg-solido-neutro text-brand-deep',
    icono: TRAZOS.guion,
  },
  inactivo: {
    texto: 'Inactivo',
    clases: 'bg-solido-neutro text-brand-deep',
    icono: TRAZOS.guion,
  },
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
      className={`inline-flex items-center gap-1 rounded-md py-0.5 pr-2.5 pl-2 text-xs font-semibold whitespace-nowrap ${datos.clases}`}
    >
      <Icono trazo={datos.icono} className="size-3.5" />
      {datos.texto}
    </span>
  );
}
