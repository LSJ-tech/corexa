'use client';

import {
  esquemaPlan,
  formatearPesos,
  hoyEnChile,
  parsearFechaISO,
  textoDeudaAlAprobar,
  textoDuracion,
} from '@corexa/shared';
import { z } from 'zod';
import { Entrada, Selector } from '@/components/ui/campo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import type { ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const planes = z.object({ planes: z.array(esquemaPlan) });

export interface PlanElegido {
  planId: string;
  vencimiento: string;
}

/** Plan y vencimiento, opcionales, para quien no tiene: no registran ningún pago. */
export function PlanAlAprobar({
  elegido,
  errores,
  alCambiar,
}: Readonly<{
  elegido: PlanElegido;
  errores: ErroresCampos;
  alCambiar: (elegido: PlanElegido) => void;
}>) {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/planes', { esquema: planes }),
    'planes-aprobar',
  );
  if (cargando) return <Esqueleto filas={1} />;
  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;

  const activos = datos?.planes.filter((p) => p.activo) ?? [];
  const plan = activos.find((p) => p.id === elegido.planId);
  const vencimiento = parsearFechaISO(elegido.vencimiento);

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-bold text-text-titulo">Plan (opcional)</h3>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Selector
          etiqueta="Plan"
          value={elegido.planId}
          error={errores['membresia.planId']}
          onChange={(e) => {
            alCambiar({ ...elegido, planId: e.target.value });
          }}
        >
          <option value="">Sin plan por ahora</option>
          {activos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {formatearPesos(p.precio)} · {textoDuracion(p)}
            </option>
          ))}
        </Selector>
        <Entrada
          etiqueta="Vence el"
          type="date"
          value={elegido.vencimiento}
          error={errores['membresia.vencimiento']}
          onChange={(e) => {
            alCambiar({ ...elegido, vencimiento: e.target.value });
          }}
        />
      </div>
      {plan !== undefined && vencimiento !== null && (
        <output className="cifras block text-sm font-semibold text-text-titulo">
          {textoDeudaAlAprobar({ vencimiento, hoy: hoyEnChile(), plan })}
        </output>
      )}
      <p className="text-sm text-text-muted">No se registra ningún pago.</p>
    </div>
  );
}
