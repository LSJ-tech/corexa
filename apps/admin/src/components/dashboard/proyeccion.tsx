import { formatearPesos, type ResumenDashboard } from '@corexa/shared';
import { nombreDeMes, plural } from './formato';

type Proyeccion = NonNullable<NonNullable<ResumenDashboard['finanzas']>['proyeccion']>;

/**
 * Lo que debería entrar en el mes. Es una estimación y se dice: lo atrasado va aparte,
 * porque puede que no se pague.
 */
export function ProyeccionDelMes({
  proyeccion,
  cobrado,
  atrasado,
  hoy,
}: Readonly<{
  proyeccion: Proyeccion;
  cobrado: number;
  atrasado: ResumenDashboard['renovacionesPendientes'];
  hoy: string;
}>) {
  const { esperado, porVencer, porPlan } = proyeccion;
  const avance = esperado === 0 ? 0 : Math.round((cobrado / esperado) * 100);
  return (
    <div className="mt-4 border-t border-white/20 pt-4">
      <h2 className="text-sm font-semibold text-white">Esperado en {nombreDeMes(hoy)}</h2>
      <p className="cifras text-2xl font-bold">{formatearPesos(esperado)}</p>
      <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-white/20">
        <div className="h-full bg-solido-por-vencer" style={{ width: `${avance}%` }} />
      </div>
      <p className="mt-1 text-sm text-intenso-suave">{avance}% ya cobrado</p>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-intenso-suave">
            Falta por vencer ({plural(porVencer.socios, 'socio', 'socios')})
          </dt>
          <dd className="cifras font-semibold">{formatearPesos(porVencer.monto)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-intenso-suave">
            Atrasado, aparte ({plural(atrasado.socios, 'socio', 'socios')})
          </dt>
          <dd className="cifras font-semibold">{formatearPesos(atrasado.monto)}</dd>
        </div>
      </dl>
      {porPlan.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="min-h-8 cursor-pointer font-semibold">Por plan</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {porPlan.map((fila) => (
              <li key={fila.plan} className="flex justify-between gap-3">
                <span className="text-intenso-suave">
                  {fila.plan} ({fila.socios})
                </span>
                <span className="cifras">{formatearPesos(fila.monto)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-3 text-xs text-intenso-suave">
        Estimación: supone que quienes vencen este mes renuevan. No cuenta pases diarios.
      </p>
    </div>
  );
}
