import type { AlertaAsistencia } from '@corexa/shared';
import { TEXTO_ALERTA } from '@/lib/formato-asistencia';

export function EtiquetaAlerta({ alerta }: Readonly<{ alerta: AlertaAsistencia | null }>) {
  if (alerta === null) return null;
  const color =
    alerta === 'con_deuda'
      ? 'bg-estado-vencido-fondo text-estado-vencido'
      : 'bg-estado-neutro-fondo text-estado-neutro';
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${color}`}>
      {TEXTO_ALERTA[alerta]}
    </span>
  );
}
