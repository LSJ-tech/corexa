import type { EstadoCobranza } from '@corexa/shared';
import { Icono, TRAZOS } from './icono';

const ESTADOS: Record<
  EstadoCobranza | 'sin_membresia' | 'inactivo',
  { texto: string; clases: string; icono: string }
> = {
  al_dia: {
    texto: 'Al día',
    clases: 'border border-solido-al-dia bg-estado-al-dia-fondo text-estado-al-dia',
    icono: TRAZOS.check,
  },
  por_vencer: {
    texto: 'Por vencer',
    clases: 'border border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
    icono: TRAZOS.reloj,
  },
  vencido: {
    texto: 'Vencido',
    clases: 'border border-solido-vencido bg-estado-vencido-fondo text-estado-vencido',
    icono: TRAZOS.alerta,
  },
  moroso: {
    texto: 'Moroso',
    clases: 'border border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
    icono: TRAZOS.triangulo,
  },
  congelado: {
    texto: 'Congelado',
    clases: 'border border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
    icono: TRAZOS.congelado,
  },
  sin_membresia: {
    texto: 'Sin plan',
    clases: 'border border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
    icono: TRAZOS.guion,
  },
  inactivo: {
    texto: 'Inactivo',
    clases: 'border border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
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
      className={`inline-flex items-center gap-1 rounded-full py-0.5 pr-2.5 pl-2 text-xs font-semibold whitespace-nowrap ${datos.clases}`}
    >
      <Icono trazo={datos.icono} className="size-3.5" />
      {datos.texto}
    </span>
  );
}
