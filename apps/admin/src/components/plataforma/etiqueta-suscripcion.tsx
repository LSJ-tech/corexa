import type { EstadoSuscripcion } from '@corexa/shared';
import { Icono, TRAZOS } from '@/components/ui/icono';

const ESTADOS: Record<
  EstadoSuscripcion | 'sin_plan',
  { texto: string; clases: string; icono: string }
> = {
  activa: { texto: 'Al día', clases: 'bg-solido-al-dia text-white', icono: TRAZOS.check },
  por_vencer: {
    texto: 'Por vencer',
    clases: 'bg-solido-por-vencer text-brand-deep',
    icono: TRAZOS.reloj,
  },
  vencida: {
    texto: 'Vencida',
    clases: 'bg-solido-vencido text-brand-deep',
    icono: TRAZOS.alerta,
  },
  en_prueba: { texto: 'En prueba', clases: 'bg-brand-primary text-white', icono: TRAZOS.reloj },
  sin_pago: {
    texto: 'Sin pago',
    clases: 'bg-solido-neutro text-brand-deep',
    icono: TRAZOS.guion,
  },
  suspendida: {
    texto: 'Suspendida',
    clases: 'bg-solido-moroso text-white',
    icono: TRAZOS.triangulo,
  },
  cancelada: {
    texto: 'Cancelada',
    clases: 'bg-solido-neutro text-brand-deep',
    icono: TRAZOS.guion,
  },
  sin_plan: { texto: 'Sin plan', clases: 'bg-solido-neutro text-brand-deep', icono: TRAZOS.guion },
};

/** Estado de la suscripción de un gimnasio, con color, ícono y texto (nunca solo color). */
export function EtiquetaSuscripcion({ estado }: Readonly<{ estado: EstadoSuscripcion | null }>) {
  const datos = ESTADOS[estado ?? 'sin_plan'];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md py-0.5 pr-2.5 pl-2 text-xs font-semibold whitespace-nowrap ${datos.clases}`}
    >
      <Icono trazo={datos.icono} className="size-3.5" />
      {datos.texto}
    </span>
  );
}
